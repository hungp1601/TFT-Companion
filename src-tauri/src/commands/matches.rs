use tauri::State;

use crate::api::RiotApiClient;
use crate::{db, hlog, AppState};
use super::profile::{fetch_metatft_lp_deltas, fetch_metatft_profile, read_riot_rank};
use super::{
    current_platform, platform_to_region, DetailedMatch, MatchCompanion,
    MatchParticipantDetail, MatchScoreboard, MatchSummary, MatchTrait, MatchUnit, RefreshResult,
};

/// Fetch recent match history for the active player from local DB.
#[tauri::command]
pub fn get_match_history(
    state: State<'_, AppState>,
    limit: i64,
) -> Result<Vec<MatchSummary>, String> {
    let puuid = state.active_puuid.lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("No player linked — search for a player first")?;

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(
        "SELECT match_id, game_datetime, placement, game_version
         FROM matches WHERE puuid = ?1 ORDER BY game_datetime DESC LIMIT ?2",
    ).map_err(|e| e.to_string())?;

    let rows = stmt.query_map(rusqlite::params![puuid, limit], |row| {
        Ok(MatchSummary {
            match_id: row.get(0)?,
            game_datetime: row.get(1)?,
            placement: row.get(2)?,
            game_version: row.get(3)?,
        })
    }).map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Refresh match history from live Riot API — fetches IDs, filters cached,
/// fetches details, stores in DB. Returns counts of what happened.
#[tauri::command]
pub async fn refresh_matches(
    state: State<'_, AppState>,
    count: i64,
) -> Result<RefreshResult, String> {
    let (puuid, platform, region, api_mode, active_info) = {
        let puuid = state.active_puuid.lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("No player linked")?;
        let platform = current_platform(&state);
        let region = platform_to_region(&platform).to_string();
        let active_info = state.active_player_info.lock().ok().and_then(|g| g.clone());
        (puuid, platform, region, state.api_mode.clone(), active_info)
    };

    if api_mode == crate::api::ApiMode::Mock {
        if let Some(info) = active_info {
            let (_, cnt) =
                fetch_metatft_profile(&state, &info.game_name, &info.tag_line, &platform).await?;
            return Ok(RefreshResult {
                fetched: cnt,
                new_matches: cnt,
                errors: 0,
            });
        }
    }

    let client = RiotApiClient::new(api_mode);

    // Step 1: Fetch match IDs from API (fallback to MetaTFT if Riot dev key expired/403)
    let match_ids_res = client
        .get_match_ids(&puuid, &region, count)
        .await
        .map_err(|e| e.to_string());
    let match_ids = match match_ids_res {
        Ok(ids) => ids,
        Err(riot_err) => {
            if let Some(info) = active_info {
                if !info.game_name.is_empty() && !info.tag_line.is_empty() {
                    let (_, cnt) =
                        fetch_metatft_profile(&state, &info.game_name, &info.tag_line, &platform).await?;
                    return Ok(RefreshResult {
                        fetched: cnt,
                        new_matches: cnt,
                        errors: 0,
                    });
                }
            }
            return Err(format!("Failed to fetch match IDs: {}", riot_err));
        }
    };

    let total = match_ids.len();
    let mut new = 0;
    let mut errs = 0;
    let mut to_fetch = Vec::new();

    // Step 2: Identify matches not yet in memory cache (`cached_matches`) so UI always has full unit/item details
    {
        let cached_ids: std::collections::HashSet<String> = state
            .cached_matches
            .lock()
            .map(|g| g.iter().map(|m| m.match_id.clone()).collect())
            .unwrap_or_default();
        for match_id in &match_ids {
            if !cached_ids.contains(match_id) {
                to_fetch.push(match_id.clone());
            }
        }
    }

    // Step 3–6: Fetch matches concurrently (bounded to 4 in-flight), store into SQLite (if new), and populate `state.cached_matches`
    let mut fetched_detailed: Vec<DetailedMatch> = Vec::new();
    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut join_set = tokio::task::JoinSet::new();
    for match_id in to_fetch {
        let permit_sem = sem.clone();
        let c = client.clone();
        let reg = region.clone();
        join_set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            let res = c.get_match_detail(&match_id, &reg).await.map_err(|e| e.to_string());
            (match_id, res)
        });
    }

    let mut fetched_dtos = Vec::new();
    while let Some(joined) = join_set.join_next().await {
        match joined {
            Ok((match_id, Ok(dto))) => fetched_dtos.push((match_id, dto)),
            Ok((_, Err(_))) | Err(_) => {
                errs += 1;
            }
        }
    }

    let mut pending_db_rows: Vec<(
        String,
        String,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        f64,
        String,
        String,
        i64,
    )> = Vec::new();

    for (match_id, dto) in fetched_dtos {
        let participants = RiotApiClient::parse_participants(&dto, &puuid);
        if participants.is_empty() {
            errs += 1;
            continue;
        }
        let p = &participants[0];

        let game_datetime = dto.info.as_ref()
            .and_then(|i| i.get("game_datetime")?.as_i64())
            .unwrap_or(0);
        let game_length = dto.info.as_ref()
            .and_then(|i| i.get("game_length")?.as_f64())
            .unwrap_or(0.0);
        let game_version = dto.info.as_ref()
            .and_then(|i| i.get("game_version")?.as_str())
            .unwrap_or("")
            .to_string();
        let tft_set = dto.info.as_ref()
            .and_then(|i| {
                i.get("tft_set_core_name")
                    .or_else(|| i.get("tft_set_canonical"))
                    .and_then(|v| v.as_str())
            })
            .unwrap_or("")
            .to_string();
        let queue_id = dto.info.as_ref()
            .and_then(|i| i.get("queue_id")?.as_i64())
            .unwrap_or(1100);

        if let Some(dm) = detailed_from_dto(&match_id, &dto, &puuid) {
            fetched_detailed.push(dm);
        }

        pending_db_rows.push((
            match_id,
            p.puuid.clone(),
            p.placement,
            p.gold_left,
            p.last_round,
            p.level,
            p.total_damage,
            game_datetime,
            game_length,
            game_version,
            tft_set,
            queue_id,
        ));
    }

    if !pending_db_rows.is_empty() {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        for (
            match_id,
            p_puuid,
            placement,
            gold_left,
            last_round,
            level,
            total_damage,
            game_datetime,
            game_length,
            game_version,
            tft_set,
            queue_id,
        ) in pending_db_rows
        {
            if !db::match_exists(&tx, &match_id, &p_puuid).map_err(|e| e.to_string())? {
                db::upsert_match_participant(
                    &tx,
                    &match_id,
                    &p_puuid,
                    placement,
                    gold_left,
                    last_round,
                    level,
                    total_damage,
                    game_datetime,
                    game_length,
                    &game_version,
                    &tft_set,
                    queue_id,
                )
                .map_err(|e| e.to_string())?;
                new += 1;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
    }

    let same_active_player = state
        .active_puuid
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .as_deref()
        == Some(puuid.as_str());

    if same_active_player {
        // Invalidate cached rank so post-match refresh picks up new LP
        if let Ok(mut rank_guard) = state.cached_rank.lock() {
            *rank_guard = None;
        }
        // Rating after the games just fetched: the "after" side of their LP change.
        if let Err(e) = read_riot_rank(&state).await {
            hlog!("Rank lookup after refresh failed: {}", e);
        }
        if !fetched_detailed.is_empty() {
            if let Ok(mut guard) = state.cached_matches.lock() {
                let mut existing_ids: std::collections::HashSet<String> =
                    guard.iter().map(|m| m.match_id.clone()).collect();
                for dm in fetched_detailed {
                    if existing_ids.insert(dm.match_id.clone()) {
                        guard.push(dm);
                    }
                }
                guard.sort_by(|a, b| b.game_datetime.cmp(&a.game_datetime));
            }
        }
    }

    if same_active_player {
        if let Some(info) = active_info {
            fill_lp_from_metatft(&state, &info.game_name, &info.tag_line, &platform).await;
        }
    }

    Ok(RefreshResult {
        fetched: total,
        new_matches: new,
        errors: errs,
    })
}

/// Riot's match data has no LP. For ranked matches the ledger cannot cover (played before this
/// app recorded ratings), take MetaTFT's per-match LP change. Best effort: failures are logged.
async fn fill_lp_from_metatft(state: &State<'_, AppState>, game_name: &str, tag_line: &str, platform: &str) {
    let missing = state
        .cached_matches
        .lock()
        .map(|g| g.iter().any(|m| m.queue_id == 1100 && m.lp_delta.is_none()))
        .unwrap_or(false);
    if !missing || game_name.is_empty() || tag_line.is_empty() {
        return;
    }
    let deltas = match fetch_metatft_lp_deltas(game_name, tag_line, platform).await {
        Ok(d) => d,
        Err(e) => {
            hlog!("MetaTFT LP lookup failed: {}", e);
            return;
        }
    };
    if let Ok(mut guard) = state.cached_matches.lock() {
        for m in guard.iter_mut().filter(|m| m.lp_delta.is_none()) {
            if let Some(&d) = deltas.get(&m.match_id) {
                m.lp_delta = Some(d);
            }
        }
    }
}

/// ── TFT-LEAGUE-V1 ────────────────────────────────────────


/// Return detailed cached matches (with champion units, star tiers, items, and LP delta).
#[tauri::command]
pub fn get_detailed_matches(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<DetailedMatch>, String> {
    let max_n = limit.unwrap_or(20);
    let mut list: Vec<DetailedMatch> = {
        let guard = state.cached_matches.lock().map_err(|e| e.to_string())?;
        guard.iter().take(max_n).cloned().collect()
    };
    apply_rank_ledger(&state, &mut list);
    Ok(list)
}

/// Fill each ranked match's LP change from the ratings this app recorded around it
/// (`rank_snapshots`). These are read from Riot directly, so they win over MetaTFT's estimate.
fn apply_rank_ledger(state: &State<'_, AppState>, list: &mut [DetailedMatch]) {
    let games: Vec<db::LedgerGame> = list
        .iter()
        .map(|m| db::LedgerGame {
            match_id: &m.match_id,
            ended_at: m.game_datetime,
            length_secs: m.game_duration,
            queue_id: m.queue_id,
        })
        .collect();
    let deltas = ledger_deltas(state, &games);
    for m in list.iter_mut() {
        if let Some(&d) = deltas.get(&m.match_id) {
            m.lp_delta = Some(d);
        }
    }
}

fn ledger_deltas(state: &State<'_, AppState>, games: &[db::LedgerGame]) -> std::collections::HashMap<String, i64> {
    let Some(puuid) = state.active_puuid.lock().ok().and_then(|g| g.clone()) else {
        return Default::default();
    };
    let snaps = match state.db.lock() {
        Ok(conn) => db::load_rank_snapshots(&conn, &puuid).unwrap_or_default(),
        Err(_) => return Default::default(),
    };
    db::lp_deltas_from_snapshots(games, &snaps)
}

/// One game on the rank graph.
#[derive(Clone, serde::Serialize)]
pub struct RankHistoryGame {
    pub match_id: String,
    pub game_datetime: i64,
    pub placement: i64,
    pub queue_id: i64,
    pub lp_delta: Option<i64>,
}

/// The linked player's last `count` games (at most 100) for the rank graph. Games missing from
/// the local DB are fetched from Riot first (placement and queue only); without Riot access the
/// graph gets whatever the DB already holds.
#[tauri::command]
pub async fn get_rank_history(
    state: State<'_, AppState>,
    count: i64,
) -> Result<Vec<RankHistoryGame>, String> {
    let count = count.clamp(1, 100);
    let (puuid, region, api_mode) = {
        let puuid = state.active_puuid.lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("No player linked")?;
        let region = platform_to_region(&current_platform(&state)).to_string();
        (puuid, region, state.api_mode.clone())
    };

    if api_mode != crate::api::ApiMode::Mock {
        if let Err(e) = backfill_match_rows(&state, &puuid, &region, api_mode, count).await {
            hlog!("Rank history backfill failed: {}", e);
        }
    }

    let rows: Vec<(String, i64, f64, i64, i64)> = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT match_id, game_datetime, COALESCE(game_length, 0), COALESCE(placement, 0), COALESCE(queue_id, 1100)
                 FROM matches WHERE puuid = ?1 ORDER BY game_datetime DESC LIMIT ?2",
            )
            .map_err(|e| e.to_string())?;
        let mapped = stmt
            .query_map(rusqlite::params![puuid, count], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .map_err(|e| e.to_string())?;
        mapped.filter_map(Result::ok).collect()
    };

    // LP known from the match cache (MetaTFT), then the ledger's exact readings on top.
    let known: std::collections::HashMap<String, i64> = state
        .cached_matches
        .lock()
        .map(|g| g.iter().filter_map(|m| m.lp_delta.map(|d| (m.match_id.clone(), d))).collect())
        .unwrap_or_default();
    let games: Vec<db::LedgerGame> = rows
        .iter()
        .map(|(id, ended, len, _, q)| db::LedgerGame {
            match_id: id,
            ended_at: *ended,
            length_secs: len.round() as i64,
            queue_id: *q,
        })
        .collect();
    let ledger = ledger_deltas(&state, &games);

    Ok(rows
        .iter()
        .map(|(id, ended, _, placement, q)| RankHistoryGame {
            match_id: id.clone(),
            game_datetime: *ended,
            placement: *placement,
            queue_id: *q,
            lp_delta: ledger.get(id).or_else(|| known.get(id)).copied(),
        })
        .collect())
}

/// Store the placement row of each of the last `count` games that the DB does not have yet.
async fn backfill_match_rows(
    state: &State<'_, AppState>,
    puuid: &str,
    region: &str,
    api_mode: crate::api::ApiMode,
    count: i64,
) -> Result<(), String> {
    let client = RiotApiClient::new(api_mode);
    let ids = client
        .get_match_ids(puuid, region, count)
        .await
        .map_err(|e| e.to_string())?;
    let missing: Vec<String> = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        ids.into_iter()
            .filter(|id| !db::match_exists(&conn, id, puuid).unwrap_or(true))
            .collect()
    };
    if missing.is_empty() {
        return Ok(());
    }

    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut join_set = tokio::task::JoinSet::new();
    for match_id in missing {
        let permit_sem = sem.clone();
        let c = client.clone();
        let reg = region.to_string();
        join_set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            let res = c.get_match_detail(&match_id, &reg).await.map_err(|e| e.to_string());
            (match_id, res)
        });
    }
    let mut fetched = Vec::new();
    let mut failed = 0usize;
    while let Some(joined) = join_set.join_next().await {
        match joined {
            Ok((id, Ok(dto))) => fetched.push((id, dto)),
            _ => failed += 1,
        }
    }

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    for (match_id, dto) in &fetched {
        store_match_row(&conn, match_id, dto, puuid);
    }
    if failed > 0 {
        hlog!("Rank history: {} of {} older games could not be fetched", failed, failed + fetched.len());
    }
    Ok(())
}

fn parse_participant_traits(p: &serde_json::Value) -> Vec<MatchTrait> {
    let mut traits: Vec<MatchTrait> = p
        .get("traits")
        .and_then(|v| v.as_array())
        .map(|t_arr| {
            t_arr
                .iter()
                .filter_map(|tr| {
                    let style = tr.get("style").and_then(|v| v.as_i64()).unwrap_or(0);
                    if style <= 0 {
                        return None;
                    }
                    let name = tr.get("name")?.as_str()?.to_string();
                    let num_units = tr.get("num_units").and_then(|v| v.as_i64()).unwrap_or(0);
                    Some(MatchTrait { name, num_units, style })
                })
                .collect()
        })
        .unwrap_or_default();
    traits.sort_by(|a, b| b.style.cmp(&a.style).then(b.num_units.cmp(&a.num_units)));
    traits
}

fn parse_participant_units(p: &serde_json::Value) -> Vec<MatchUnit> {
    p.get("units")
        .and_then(|v| v.as_array())
        .map(|u_arr| {
            u_arr
                .iter()
                .filter_map(|u| {
                    let character_id = u.get("character_id")?.as_str()?.to_string();
                    let tier = u.get("tier").and_then(|v| v.as_i64()).unwrap_or(1);
                    let items = u
                        .get("itemNames")
                        .and_then(|v| v.as_array())
                        .map(|ia| {
                            ia.iter()
                                .filter_map(|it| it.as_str().map(String::from))
                                .collect::<Vec<String>>()
                        })
                        .unwrap_or_default();
                    Some(MatchUnit { character_id, tier, items })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Fetch full 8-player scoreboard for a specific match ID (all participants, traits, units, items, damage).
#[tauri::command]
pub async fn get_match_scoreboard(
    state: State<'_, AppState>,
    match_id: String,
) -> Result<MatchScoreboard, String> {
    let (self_puuid, api_mode, inferred_platform, region) = {
        let self_puuid = state
            .active_puuid
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_default();
        // Derive platform from match_id prefix (e.g. "VN2_1665571942" -> "vn2") when possible
        let inferred_platform = match_id
            .split('_')
            .next()
            .filter(|p| !p.is_empty() && p.len() <= 5)
            .map(|p| p.to_lowercase())
            .unwrap_or_else(|| current_platform(&state));
        let region = platform_to_region(&inferred_platform).to_string();
        (self_puuid, state.api_mode.clone(), inferred_platform, region)
    };

    let is_mock = api_mode == crate::api::ApiMode::Mock;
    if is_mock && !match_id.starts_with("VN2_1774567890") {
        return Err("REQUIRES_RIOT_API_KEY".to_string());
    }
    let client = RiotApiClient::new(api_mode);
    let dto = client
        .get_match_detail(&match_id, &region)
        .await
        .map_err(|e| format!("Failed to fetch match detail: {}", e))?;

    let info = dto.info.as_ref().ok_or("Match detail missing info payload")?;
    let game_datetime = info.get("game_datetime").and_then(|v| v.as_i64()).unwrap_or(0);
    let game_duration = info
        .get("game_length")
        .and_then(|v| v.as_f64())
        .map(|v| v.round() as i64)
        .unwrap_or(0);
    let queue_id = info.get("queue_id").and_then(|v| v.as_i64()).unwrap_or(1100);
    let tft_set = info
        .get("tft_set_core_name")
        .or_else(|| info.get("tft_set_canonical"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut participants: Vec<MatchParticipantDetail> = info
        .get("participants")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|p| {
                    let puuid = p.get("puuid").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let game_name = p
                        .get("riotIdGameName")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let tag_line = p
                        .get("riotIdTagline")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let placement = p.get("placement").and_then(|v| v.as_i64()).unwrap_or(8);
                    let level = p.get("level").and_then(|v| v.as_i64()).unwrap_or(1);
                    let last_round = p.get("last_round").and_then(|v| v.as_i64()).unwrap_or(0);
                    let gold_left = p.get("gold_left").and_then(|v| v.as_i64()).unwrap_or(0);
                    let total_damage = p
                        .get("total_damage_to_players")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    let players_eliminated = p
                        .get("players_eliminated")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    let time_eliminated = p
                        .get("time_eliminated")
                        .and_then(|v| v.as_f64())
                        .map(|v| v.round() as i64)
                        .unwrap_or(0);

                    let companion = p.get("companion").and_then(|c| {
                        let item_id = c.get("item_ID").and_then(|v| v.as_i64()).unwrap_or(0);
                        let skin_id = c.get("skin_ID").and_then(|v| v.as_i64()).unwrap_or(0);
                        let species = c
                            .get("species")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        if item_id > 0 || !species.is_empty() {
                            Some(MatchCompanion {
                                item_id,
                                skin_id,
                                species,
                            })
                        } else {
                            None
                        }
                    });
                    let augments: Vec<String> = p
                        .get("augments")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|a| a.as_str().map(String::from))
                                .collect()
                        })
                        .unwrap_or_default();

                    let traits = parse_participant_traits(p);
                    let units = parse_participant_units(p);

                    MatchParticipantDetail {
                        is_self: !self_puuid.is_empty() && puuid == self_puuid,
                        puuid,
                        game_name,
                        tag_line,
                        placement,
                        level,
                        last_round,
                        gold_left,
                        total_damage,
                        players_eliminated,
                        time_eliminated,
                        companion,
                        augments,
                        rank_tier: None,
                        rank_division: None,
                        rank_lp: None,
                        traits,
                        units,
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    // Fetch ranked tier/LP for each participant concurrently (bounded to 4 in-flight)
    if !is_mock && !participants.is_empty() {
        let preferred_queue = if queue_id == 1160 {
            "RANKED_TFT_DOUBLE_UP"
        } else {
            "RANKED_TFT"
        };
        let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
        let mut join_set = tokio::task::JoinSet::new();
        for (idx, p) in participants.iter().enumerate() {
            if p.puuid.is_empty() || p.puuid == "BOT" {
                continue;
            }
            let permit_sem = sem.clone();
            let c = client.clone();
            let plat = inferred_platform.clone();
            let p_puuid = p.puuid.clone();
            join_set.spawn(async move {
                let _permit = permit_sem.acquire_owned().await.ok();
                let entries = c.get_league_entries_by_puuid(&plat, &p_puuid).await.ok();
                (idx, entries)
            });
        }
        while let Some(joined) = join_set.join_next().await {
            if let Ok((idx, Some(entries))) = joined {
                let chosen = entries
                    .iter()
                    .find(|e| e.queue_type.as_deref() == Some(preferred_queue))
                    .or_else(|| {
                        entries
                            .iter()
                            .find(|e| e.queue_type.as_deref() == Some("RANKED_TFT"))
                    })
                    .or_else(|| entries.first());
                if let Some(entry) = chosen {
                    if let Some(part) = participants.get_mut(idx) {
                        part.rank_tier = entry.tier.clone();
                        part.rank_division = entry.rank.clone();
                        part.rank_lp = entry.league_points;
                    }
                }
            }
        }
    }

    participants.sort_by_key(|p| p.placement);

    Ok(MatchScoreboard {
        match_id,
        game_datetime,
        game_duration,
        queue_id,
        tft_set,
        participants,
    })
}

/// A match as the history list shows it, from Riot's match detail. `None` when `puuid` did not play it.
fn detailed_from_dto(match_id: &str, dto: &crate::api::MatchDto, puuid: &str) -> Option<DetailedMatch> {
    let p = RiotApiClient::parse_participants(dto, puuid).into_iter().next()?;
    let info = dto.info.as_ref();
    let self_entry = info
        .and_then(|i| i.get("participants")?.as_array())
        .and_then(|arr| arr.iter().find(|e| e.get("puuid").and_then(|v| v.as_str()) == Some(puuid)));
    let augments: Vec<String> = self_entry
        .and_then(|e| e.get("augments"))
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|a| a.as_str().map(String::from)).collect())
        .unwrap_or_default();
    Some(DetailedMatch {
        match_id: match_id.to_string(),
        game_datetime: info.and_then(|i| i.get("game_datetime")?.as_i64()).unwrap_or(0),
        placement: p.placement,
        queue_id: info.and_then(|i| i.get("queue_id")?.as_i64()).unwrap_or(1100),
        lp_delta: None,
        game_version: info
            .and_then(|i| i.get("game_version")?.as_str())
            .unwrap_or("")
            .to_string(),
        avg_rating: String::new(),
        level: p.level,
        last_round: p.last_round,
        game_duration: info.and_then(|i| i.get("game_length")?.as_f64()).unwrap_or(0.0).round() as i64,
        traits: self_entry.map(parse_participant_traits).unwrap_or_default(),
        units: self_entry.map(parse_participant_units).unwrap_or_default(),
        augments,
    })
}

/// Grow the match list of the linked player to `total` games (at most 200): older games are
/// fetched from Riot with their boards. Returns how many games the list now holds; fewer than
/// `total` means the account has no older games (or Riot could not be reached).
#[tauri::command]
pub async fn load_more_matches(state: State<'_, AppState>, total: i64) -> Result<usize, String> {
    let total = total.clamp(1, 200);
    let (puuid, region, api_mode) = {
        let puuid = state.active_puuid.lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("No player linked")?;
        let region = platform_to_region(&current_platform(&state)).to_string();
        (puuid, region, state.api_mode.clone())
    };
    let cached_len = || state.cached_matches.lock().map(|g| g.len()).unwrap_or(0);
    if api_mode == crate::api::ApiMode::Mock {
        return Ok(cached_len());
    }

    let client = RiotApiClient::new(api_mode);
    let ids = client
        .get_match_ids(&puuid, &region, total)
        .await
        .map_err(|e| format!("Failed to fetch match IDs: {}", e))?;
    let missing: Vec<String> = {
        let cached: std::collections::HashSet<String> = state
            .cached_matches
            .lock()
            .map(|g| g.iter().map(|m| m.match_id.clone()).collect())
            .unwrap_or_default();
        ids.iter().filter(|id| !cached.contains(*id)).cloned().collect()
    };

    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut join_set = tokio::task::JoinSet::new();
    for match_id in missing {
        let permit_sem = sem.clone();
        let c = client.clone();
        let reg = region.clone();
        join_set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            let res = c.get_match_detail(&match_id, &reg).await.map_err(|e| e.to_string());
            (match_id, res)
        });
    }
    let mut added = Vec::new();
    let mut failed = 0usize;
    while let Some(joined) = join_set.join_next().await {
        match joined {
            Ok((id, Ok(dto))) => {
                if let Some(dm) = detailed_from_dto(&id, &dto, &puuid) {
                    if let Ok(conn) = state.db.lock() {
                        store_match_row(&conn, &id, &dto, &puuid);
                    }
                    added.push(dm);
                }
            }
            _ => failed += 1,
        }
    }
    if failed > 0 {
        hlog!("Load more matches: {} older games could not be fetched", failed);
    }

    if let Ok(mut guard) = state.cached_matches.lock() {
        let mut ids_in: std::collections::HashSet<String> = guard.iter().map(|m| m.match_id.clone()).collect();
        for dm in added {
            if ids_in.insert(dm.match_id.clone()) {
                guard.push(dm);
            }
        }
        guard.sort_by(|a, b| b.game_datetime.cmp(&a.game_datetime));
    }
    // Some fetches failing is not "no older games": report the full page so the list asks again.
    Ok(if failed > 0 { (total as usize).max(cached_len()) } else { cached_len() })
}

/// Save `puuid`'s placement row of a fetched match into the DB (kept if already there).
fn store_match_row(conn: &rusqlite::Connection, match_id: &str, dto: &crate::api::MatchDto, puuid: &str) {
    if db::match_exists(conn, match_id, puuid).unwrap_or(true) {
        return;
    }
    let Some(p) = RiotApiClient::parse_participants(dto, puuid).into_iter().next() else {
        return;
    };
    let info = dto.info.as_ref();
    let field_i = |k: &str| info.and_then(|i| i.get(k)?.as_i64());
    let field_s = |k: &str| info.and_then(|i| i.get(k)?.as_str()).unwrap_or("").to_string();
    let _ = db::upsert_match_participant(
        conn,
        match_id,
        &p.puuid,
        p.placement,
        p.gold_left,
        p.last_round,
        p.level,
        p.total_damage,
        field_i("game_datetime").unwrap_or(0),
        info.and_then(|i| i.get("game_length")?.as_f64()).unwrap_or(0.0),
        &field_s("game_version"),
        &field_s("tft_set_core_name"),
        field_i("queue_id").unwrap_or(1100),
    );
}
