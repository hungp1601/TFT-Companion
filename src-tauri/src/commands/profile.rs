use tauri::{Emitter, State};

use crate::api::RiotApiClient;
use crate::{db, hlog, AppState};
use super::{
    current_platform, parse_rating_text, platform_to_account_region, shared_http_client,
    tier_rank_to_numeric, url_encode_segment, DetailedMatch, FollowedProfile, MatchUnit,
    PlayerInfo, RankInfo, FOLLOWED_PROFILE_KEY,
};

/// Raw MetaTFT public profile of a Riot ID.
async fn fetch_metatft_profile_json(
    game_name: &str,
    tag_line: &str,
    platform: &str,
) -> Result<serde_json::Value, String> {
    let url = format!(
        "https://api.metatft.com/public/profile/lookup_by_riotid/{}/{}/{}",
        platform.to_uppercase(),
        url_encode_segment(game_name),
        url_encode_segment(tag_line),
    );
    let client = shared_http_client();

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Profile lookup network error: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Player {}#{} not found on {} (HTTP {})",
            game_name,
            tag_line,
            platform.to_uppercase(),
            resp.status().as_u16()
        ));
    }

    let root: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid profile JSON: {}", e))?;
    Ok(root)
}

/// LP change per ranked match id, from MetaTFT's profile of a Riot ID.
pub(super) async fn fetch_metatft_lp_deltas(
    game_name: &str,
    tag_line: &str,
    platform: &str,
) -> Result<std::collections::HashMap<String, i64>, String> {
    let root = fetch_metatft_profile_json(game_name, tag_line, platform).await?;
    Ok(metatft_lp_deltas(&root))
}

/// Fetch live player profile, rank, and recent match history from MetaTFT's public profile endpoint
/// (works on all Riot servers including VN2 without requiring a 24h Riot Dev API key).
pub(super) async fn fetch_metatft_profile(
    state: &State<'_, AppState>,
    game_name: &str,
    tag_line: &str,
    platform: &str,
) -> Result<(PlayerInfo, usize), String> {
    let root = fetch_metatft_profile_json(game_name, tag_line, platform).await?;

    let summoner = root
        .get("summoner")
        .ok_or_else(|| format!("Player {}#{} not found on {}", game_name, tag_line, platform.to_uppercase()))?;

    let puuid = summoner
        .get("puuid")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or("Missing PUUID in profile response")?
        .to_string();
    let summoner_level = summoner
        .get("summoner_level")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let profile_icon_id = summoner
        .get("profile_icon_id")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let summoner_id = summoner
        .get("id")
        .and_then(|v| v.as_i64())
        .map(|n| n.to_string())
        .unwrap_or_default();

    let (resolved_name, resolved_tag) = summoner
        .get("riot_id")
        .and_then(|v| v.as_str())
        .and_then(|rid| rid.split_once('#'))
        .map(|(n, t)| (n.to_string(), t.to_string()))
        .unwrap_or_else(|| (game_name.to_string(), tag_line.to_string()));

    // Parse ranked tier + peak + numeric rating + placements (Top 4 = win, Bot 4 = loss)
    let ranked_text = root
        .pointer("/ranked/rating_text")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let rating_numeric = root
        .pointer("/ranked/rating_numeric")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let peak_rating = root
        .pointer("/ranked/peak_rating")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let (tier, rank, lp) = parse_rating_text(ranked_text);
    let placements: Vec<i64> = root
        .pointer("/ranked_season_stats/1100/placements")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
        .unwrap_or_default();
    let wins: i64 = placements.iter().take(4).sum();
    let losses: i64 = placements.iter().skip(4).take(4).sum();

    let (prev_season_set, prev_season_rank, prev_season_peak) =
        crate::lobby::parse_previous_season(&root);

    if let Ok(mut rank_guard) = state.cached_rank.lock() {
        *rank_guard = Some(RankInfo {
            tier,
            rank,
            league_points: lp,
            wins,
            losses,
            queue_type: "RANKED_TFT".into(),
            rating_numeric,
            peak_rating,
            prev_season_set,
            prev_season_rank,
            prev_season_peak,
        });
    }

    // Persist player + real matches into SQLite in a single transaction + rich match cache
    let mut stored_matches = 0usize;
    let mut detailed_list: Vec<DetailedMatch> = Vec::new();
    {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        db::upsert_player(
            &tx,
            &puuid,
            &resolved_name,
            &resolved_tag,
            &summoner_id,
            summoner_level,
            profile_icon_id,
        )
        .map_err(|e| format!("DB insert player failed: {}", e))?;

        let lp_by_match = metatft_lp_deltas(&root);
        if let Some(matches) = root.get("matches").and_then(|v| v.as_array()) {
            let slice_len = matches.len().min(30);
            for idx in 0..slice_len {
                let m = &matches[idx];
                let Some(match_id) = m.get("riot_match_id").and_then(|v| v.as_str()) else {
                    continue;
                };
                let placement = m.get("placement").and_then(|v| v.as_i64()).unwrap_or(0);
                let ts = m.get("match_timestamp").and_then(|v| v.as_i64()).unwrap_or(0);
                let duration = m.get("game_duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let patch = m.get("patch").and_then(|v| v.as_str()).unwrap_or("");
                let tft_set = m.get("tft_set").and_then(|v| v.as_str()).unwrap_or("TFTSet19");
                let queue_id = m.get("queue_id").and_then(|v| v.as_i64()).unwrap_or(1100);
                let avg_rating = m
                    .get("avg_rating")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let level = m.pointer("/summary/level").and_then(|v| v.as_i64()).unwrap_or(0);
                let last_round = m.pointer("/summary/last_round").and_then(|v| v.as_i64()).unwrap_or(0);
                let dmg = m
                    .pointer("/summary/total_damage_to_players")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);

                let lp_delta = lp_by_match.get(match_id).copied();

                let units: Vec<MatchUnit> = m
                    .pointer("/summary/units")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|u| {
                                let cid = u.get("character_id").and_then(|v| v.as_str())?.to_string();
                                let tier = u.get("tier").and_then(|v| v.as_i64()).unwrap_or(1);
                                let items = u
                                    .get("itemNames")
                                    .and_then(|v| v.as_array())
                                    .map(|ia| {
                                        ia.iter()
                                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                            .collect()
                                    })
                                    .unwrap_or_default();
                                Some(MatchUnit {
                                    character_id: cid,
                                    tier,
                                    items,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();

                let augments: Vec<String> = m
                    .pointer("/summary/augments")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|x| x.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();

                detailed_list.push(DetailedMatch {
                    match_id: match_id.to_string(),
                    game_datetime: ts,
                    placement,
                    queue_id,
                    lp_delta,
                    game_version: patch.to_string(),
                    avg_rating,
                    level,
                    last_round,
                    game_duration: duration as i64,
                    traits: Vec::new(),
                    units,
                    augments,
                });

                if db::upsert_match_participant(
                    &tx,
                    match_id,
                    &puuid,
                    placement,
                    0,
                    last_round,
                    level,
                    dmg,
                    ts,
                    duration,
                    patch,
                    tft_set,
                    queue_id,
                )
                .is_ok()
                {
                    stored_matches += 1;
                }
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
    }

    if let Ok(mut m_guard) = state.cached_matches.lock() {
        *m_guard = detailed_list;
    }

    *state.active_puuid.lock().map_err(|e| e.to_string())? = Some(puuid.clone());

    let player_info = PlayerInfo {
        puuid,
        game_name: resolved_name,
        tag_line: resolved_tag,
        summoner_level,
        summoner_id,
        profile_icon_id,
        platform: Some(platform.to_lowercase()),
    };
    *state.active_player_info.lock().map_err(|e| e.to_string())? = Some(player_info.clone());

    Ok((player_info, stored_matches))
}

/// Resolve a Riot ID into player info (uses live MetaTFT public profile in keyless/Mock mode
/// or as fallback when Riot Dev key expires).
#[tauri::command]
pub async fn resolve_player(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    game_name: String,
    tag_line: String,
    platform: String,
) -> Result<PlayerInfo, String> {
    hlog!("Command: resolve_player(game_name={}, tag_line={}, platform={})", game_name, tag_line, platform);
    let is_auto = platform.trim().is_empty() || platform.eq_ignore_ascii_case("auto");
    let (api_mode, mut platform, account_region) = {
        let platform = if is_auto {
            current_platform(&state)
        } else {
            platform.to_lowercase()
        };
        let account_region = platform_to_account_region(&platform).to_string();
        (state.api_mode.clone(), platform, account_region)
    };

    // In keyless/Mock mode, use live MetaTFT public profile lookup so real players work out of the box
    if api_mode == crate::api::ApiMode::Mock {
        let (player_info, match_cnt) =
            fetch_metatft_profile(&state, &game_name, &tag_line, &platform).await?;
        if let Ok(mut guard) = state.active_platform.lock() {
            *guard = player_info
                .platform
                .clone()
                .unwrap_or_else(|| platform.clone());
        }
        let _ = app_handle.emit("player-updated", &player_info);
        hlog!(
            "Command: resolve_player SUCCESS via MetaTFT ({}#{} on {}, {} matches)",
            player_info.game_name,
            player_info.tag_line,
            platform,
            match_cnt
        );
        return Ok(player_info);
    }

    let client = RiotApiClient::new(api_mode);

    // Step 1: account lookup (PUUID) — ACCOUNT-V1 uses americas/europe/asia
    let mut resolved_account_region = account_region.clone();
    let mut account_opt = client
        .resolve_puuid_with_region(&game_name, &tag_line, &account_region)
        .await
        .ok()
        .filter(|a| !a.puuid.is_empty());

    if account_opt.is_none() && is_auto {
        for fallback_region in ["asia", "americas", "europe"] {
            if fallback_region == account_region {
                continue;
            }
            if let Ok(acc) = client
                .resolve_puuid_with_region(&game_name, &tag_line, fallback_region)
                .await
            {
                if !acc.puuid.is_empty() {
                    resolved_account_region = fallback_region.to_string();
                    account_opt = Some(acc);
                    break;
                }
            }
        }
    }

    let account = match account_opt {
        Some(a) => a,
        None => {
            // Fallback to MetaTFT public profile if Riot key expired or returned 403/401
            let (player_info, match_cnt) =
                fetch_metatft_profile(&state, &game_name, &tag_line, &platform).await?;
            if let Ok(mut guard) = state.active_platform.lock() {
                *guard = player_info
                    .platform
                    .clone()
                    .unwrap_or_else(|| platform.clone());
            }
            let _ = app_handle.emit("player-updated", &player_info);
            hlog!("Command: resolve_player fallback SUCCESS via MetaTFT ({} matches)", match_cnt);
            return Ok(player_info);
        }
    };

    // Auto-detect active TFT platform via ACCOUNT-V1 region endpoint when platform is "auto"
    if is_auto {
        if let Ok(region_dto) = client
            .get_region_by_puuid("tft", &account.puuid, &resolved_account_region)
            .await
        {
            if let Some(detected) = region_dto.region.filter(|r| !r.trim().is_empty()) {
                platform = detected.to_lowercase();
                hlog!("Auto-detected TFT platform for {}#{}: {}", game_name, tag_line, platform);
            }
        }
    }

    // Step 2: summoner lookup (also fall back to MetaTFT if Riot key lacks platform access)
    let summoner_opt = client.resolve_summoner(&platform, &account.puuid).await.ok();
    let summoner = match summoner_opt {
        Some(s) => s,
        None => {
            let (player_info, match_cnt) =
                fetch_metatft_profile(&state, &game_name, &tag_line, &platform).await?;
            if let Ok(mut guard) = state.active_platform.lock() {
                *guard = player_info
                    .platform
                    .clone()
                    .unwrap_or_else(|| platform.clone());
            }
            let _ = app_handle.emit("player-updated", &player_info);
            hlog!("Command: resolve_player summoner fallback SUCCESS via MetaTFT ({} matches)", match_cnt);
            return Ok(player_info);
        }
    };

    // Persist to local DB
    let game_name = account.game_name.clone().unwrap_or_default();
    let tag_line = account.tag_line.clone().unwrap_or_default();
    let puuid = account.puuid.clone();
    let summoner_id = summoner.id.clone().unwrap_or_default();
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::upsert_player(
        &conn,
        &puuid,
        &game_name,
        &tag_line,
        &summoner_id,
        summoner.summoner_level.unwrap_or(0),
        summoner.profile_icon_id.unwrap_or(0),
    )
    .map_err(|e| format!("DB insert failed: {}", e))?;

    // Update active platform & clear stale caches only after lookup + DB upsert succeed
    if let Ok(mut guard) = state.active_platform.lock() {
        *guard = platform.clone();
    }
    if let Ok(mut rank_guard) = state.cached_rank.lock() {
        *rank_guard = None;
    }
    if let Ok(mut matches_guard) = state.cached_matches.lock() {
        matches_guard.clear();
    }

    // Update active PUUID
    *state.active_puuid.lock().map_err(|e| e.to_string())? = Some(account.puuid.clone());

    let player_info = PlayerInfo {
        puuid: account.puuid,
        game_name: account.game_name.unwrap_or_default(),
        tag_line: account.tag_line.unwrap_or_default(),
        summoner_level: summoner.summoner_level.unwrap_or(0),
        summoner_id,
        profile_icon_id: summoner.profile_icon_id.unwrap_or(0),
        platform: Some(platform),
    };
    // Share player info across all windows (dashboard + overlay)
    *state.active_player_info.lock().map_err(|e| e.to_string())? = Some(player_info.clone());

    // Emit global event so ALL windows (including overlay) update reactively
    let _ = app_handle.emit("player-updated", &player_info);
    hlog!("Command: resolve_player SUCCESS — emitted player-updated event");

    Ok(player_info)
}

/// ── TFT-MATCH-V1 ─────────────────────────────────────────


/// Get ranked league info for the active player (by PUUID).
#[tauri::command]
pub async fn get_player_rank(
    state: State<'_, AppState>,
) -> Result<Vec<RankInfo>, String> {
    if let Ok(guard) = state.cached_rank.lock() {
        if let Some(ref cached) = *guard {
            return Ok(vec![cached.clone()]);
        }
    }

    read_riot_rank(&state).await
}

/// Look up the linked player's ranks on Riot, cache the TFT one, and record its rating in the
/// LP ledger (`rank_snapshots`). Mock mode has no live rank, so nothing is recorded there.
pub(crate) async fn read_riot_rank(state: &AppState) -> Result<Vec<RankInfo>, String> {
    let puuid = state
        .active_puuid
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("No player linked")?;
    let platform = state
        .active_platform
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "vn2".into());

    let client = RiotApiClient::new(state.api_mode.clone());
    let entries = client.get_league_entries_by_puuid(&platform, &puuid)
        .await
        .map_err(|e| format!("League lookup failed: {}", e))?;

    let ranks: Vec<RankInfo> = entries.into_iter().map(|e| {
        let tier = e.tier.unwrap_or_else(|| "UNRANKED".into());
        let rank = e.rank.unwrap_or_else(|| "".into());
        let lp = e.league_points.unwrap_or(0);
        let rating_numeric = tier_rank_to_numeric(&tier, &rank, lp);
        RankInfo {
            tier,
            rank,
            league_points: lp,
            wins: e.wins.unwrap_or(0),
            losses: e.losses.unwrap_or(0),
            queue_type: e.queue_type.unwrap_or_else(|| "RANKED_TFT".into()),
            rating_numeric,
            peak_rating: String::new(),
            prev_season_set: String::new(),
            prev_season_rank: String::new(),
            prev_season_peak: String::new(),
        }
    }).collect();

    if let Some(primary) = ranks
        .iter()
        .find(|r| r.queue_type == "RANKED_TFT")
        .or_else(|| ranks.first())
    {
        if let Ok(mut guard) = state.cached_rank.lock() {
            *guard = Some(primary.clone());
        }
    }

    let ranked_tft = ranks
        .iter()
        .find(|r| r.queue_type == "RANKED_TFT" && r.tier != "UNRANKED");
    if let (Some(r), false) = (ranked_tft, state.api_mode == crate::api::ApiMode::Mock) {
        if let Ok(conn) = state.db.lock() {
            if let Err(e) = db::insert_rank_snapshot(&conn, &puuid, chrono_now_ms(), r.rating_numeric) {
                hlog!("Rank snapshot not saved: {}", e);
            }
        }
    }

    Ok(ranks)
}

/// Record the linked player's current rating in the LP ledger, from Riot (not in mock mode).
pub(crate) async fn snapshot_rank(state: &AppState) -> Result<(), String> {
    if state.api_mode == crate::api::ApiMode::Mock {
        return Ok(());
    }
    read_riot_rank(state).await.map(|_| ())
}

/// LP gained or lost in each ranked match of a MetaTFT profile, keyed by Riot match id.
///
/// MetaTFT's `summary.player_rating_numeric` is the player's rating BEFORE the match, so the LP
/// from match `idx` is the pre-match rating of the next newer ranked match (or the current rating
/// for the newest one) minus its own.
pub(super) fn metatft_lp_deltas(root: &serde_json::Value) -> std::collections::HashMap<String, i64> {
    let mut out = std::collections::HashMap::new();
    let Some(matches) = root.get("matches").and_then(|v| v.as_array()) else {
        return out;
    };
    let is_ranked = |m: &serde_json::Value| m.get("queue_id").and_then(|v| v.as_i64()).unwrap_or(1100) == 1100;
    for (idx, m) in matches.iter().enumerate() {
        let Some(match_id) = m.get("riot_match_id").and_then(|v| v.as_str()) else {
            continue;
        };
        if !is_ranked(m) {
            continue;
        }
        let before_rating = m.pointer("/summary/player_rating_numeric").and_then(|v| v.as_i64());
        let after_rating = matches[..idx]
            .iter()
            .rev()
            .find(|nm| is_ranked(nm))
            .and_then(|nm| nm.pointer("/summary/player_rating_numeric").and_then(|v| v.as_i64()))
            .or_else(|| {
                root.pointer("/ranked/rating_numeric")
                    .and_then(|v| v.as_i64())
                    .filter(|&r| r > 0)
            });
        if let (Some(a), Some(b)) = (after_rating, before_rating) {
            if (a - b).abs() <= 150 {
                out.insert(match_id.to_string(), a - b);
            }
        }
    }
    out
}

/// Get the active region for the linked player in TFT.
#[tauri::command]
pub async fn get_player_region(
    state: State<'_, AppState>,
) -> Result<String, String> {
    let (puuid, api_mode) = {
        let puuid = state.active_puuid.lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("No player linked")?;
        (puuid, state.api_mode.clone())
    };

    let account_region = platform_to_account_region(&current_platform(&state));
    let client = RiotApiClient::new(api_mode);
    let region_dto = client.get_region_by_puuid("tft", &puuid, account_region)
        .await
        .map_err(|e| format!("Region lookup failed: {}", e))?;

    Ok(region_dto.region.unwrap_or_else(|| "unknown".into()))
}

/// ── TFT-LEAGUE-V1: STANDINGS ─────────────────────────────


#[tauri::command]
pub fn get_followed_profile(state: State<'_, AppState>) -> Result<Option<FollowedProfile>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let Some(raw) = db::get_setting(&conn, FOLLOWED_PROFILE_KEY) else {
        return Ok(None);
    };
    let parsed: FollowedProfile =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid followed profile JSON: {}", e))?;
    Ok(Some(parsed))
}

#[tauri::command]
pub fn follow_profile(
    state: State<'_, AppState>,
    game_name: String,
    tag_line: String,
    platform: String,
    puuid: Option<String>,
    summoner_level: Option<i64>,
    profile_icon_id: Option<i64>,
) -> Result<FollowedProfile, String> {
    let profile = FollowedProfile {
        game_name: game_name.trim().to_string(),
        tag_line: tag_line.trim().trim_start_matches('#').to_string(),
        platform: platform.trim().to_lowercase(),
        puuid: puuid.unwrap_or_default(),
        summoner_level: summoner_level.unwrap_or(0),
        profile_icon_id: profile_icon_id.unwrap_or(0),
    };
    let json = serde_json::to_string(&profile).map_err(|e| e.to_string())?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::set_setting(&conn, FOLLOWED_PROFILE_KEY, &json).map_err(|e| e.to_string())?;
    hlog!(
        "Followed profile saved: {}#{} ({})",
        profile.game_name,
        profile.tag_line,
        profile.platform
    );
    Ok(profile)
}

#[tauri::command]
pub fn unfollow_profile(state: State<'_, AppState>) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::delete_setting(&conn, FOLLOWED_PROFILE_KEY).map_err(|e| e.to_string())?;
    hlog!("Followed profile cleared");
    Ok(())
}


/// GDPR account deletion — cascade wipes player + matches.
#[tauri::command]
pub fn request_account_deletion(
    state: State<'_, AppState>,
) -> Result<String, String> {
    let puuid = state.active_puuid.lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("No player linked to delete")?;

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::purge_player(&conn, &puuid).map_err(|e| e.to_string())?;
    if let Some(raw) = db::get_setting(&conn, "followed_profile") {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if val.get("puuid").and_then(|v| v.as_str()) == Some(puuid.as_str()) {
                let _ = db::delete_setting(&conn, "followed_profile");
            }
        }
    }
    drop(conn);

    if let Ok(mut g) = state.active_player_info.lock() {
        *g = None;
    }
    if let Ok(mut g) = state.cached_rank.lock() {
        *g = None;
    }
    if let Ok(mut g) = state.cached_matches.lock() {
        g.clear();
    }
    Ok("Account data purged from local storage. Cloud data will be removed within 30 days.".into())
}

/// ── STATS ────────────────────────────────────────────────

/// Get aggregate stats (compliance-safe — no Augment/Legend rates).
#[tauri::command]
pub fn get_player_stats(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let puuid = state.active_puuid.lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("No player linked")?;

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(
        "SELECT COUNT(*), AVG(placement),
                COALESCE(SUM(CASE WHEN placement = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN placement <= 4 THEN 1 ELSE 0 END), 0)
         FROM matches WHERE puuid = ?1",
    ).map_err(|e| e.to_string())?;

    let stats = stmt.query_row(rusqlite::params![puuid], |row| {
        let total: i64 = row.get(0)?;
        let avg_placement: f64 = row.get::<_, Option<f64>>(1)?.unwrap_or(0.0);
        let wins: i64 = row.get::<_, Option<i64>>(2)?.unwrap_or(0);
        let top4: i64 = row.get::<_, Option<i64>>(3)?.unwrap_or(0);
        Ok(serde_json::json!({
            "total_games": total,
            "avg_placement": avg_placement,
            "wins": wins,
            "top4": top4,
            "win_rate_pct": if total > 0 {
                (wins as f64 / total as f64 * 10000.0).round() / 100.0
            } else {
                0.0
            },
        }))
    }).map_err(|e| e.to_string())?;

    Ok(stats)
}

/// ── SHARED STATE ─────────────────────────────────────────

/// Get the currently active player info (bridged to overlay window).
#[tauri::command]
pub fn get_active_player(
    state: State<'_, AppState>,
) -> Result<Option<PlayerInfo>, String> {
    let result = state.active_player_info.lock()
        .map_err(|e| e.to_string())
        .map(|guard| guard.clone());
    if let Err(ref e) = result {
        hlog!("Command get_active_player FAILED: {}", e);
    }
    result
}


fn chrono_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
