use crate::api::RiotApiClient;
use crate::db;
use crate::AppState;
use crate::hlog;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};
use tauri::Emitter;
use tauri::Manager;
use tauri::State;

static SHARED_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static LAST_PANEL_STATE: Mutex<Option<(Vec<(i32, i32, u32, u32)>, bool)>> = Mutex::new(None);

pub fn reset_panel_state_cache() {
    if let Ok(mut guard) = LAST_PANEL_STATE.lock() {
        *guard = None;
    }
}

fn shared_http_client() -> &'static reqwest::Client {
    SHARED_HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .pool_max_idle_per_host(6)
            .user_agent(format!("HexForge-Companion/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("build shared HTTP client")
    })
}

#[cfg(target_os = "macos")]
extern "C" {
    fn hexforge_read_clipboard() -> *mut std::ffi::c_char;
    fn hexforge_copy_clipboard(text: *const std::ffi::c_char) -> bool;
    fn hexforge_free_string(ptr: *mut std::ffi::c_char);
}

/// Map a platform routing value to its TFT-MATCH-V1 regional host.
fn platform_to_region(platform: &str) -> &'static str {
    crate::api::platform_to_match_region(platform)
}

/// Map a platform routing value to its Riot ACCOUNT-V1 regional host.
fn platform_to_account_region(platform: &str) -> &'static str {
    crate::api::platform_to_account_region(platform)
}

fn current_platform(state: &State<'_, AppState>) -> String {
    state
        .active_platform
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| std::env::var("RIOT_PLATFORM").unwrap_or_else(|_| "vn2".into()))
}

#[derive(Clone, Serialize)]
pub struct PlayerInfo {
    pub puuid: String,
    pub game_name: String,
    pub tag_line: String,
    pub summoner_level: i64,
    pub summoner_id: String,
    pub profile_icon_id: i64,
    pub platform: Option<String>,
}

#[derive(Serialize)]
pub struct MatchSummary {
    pub match_id: String,
    pub game_datetime: i64,
    pub placement: Option<i64>,
    pub game_version: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct MatchUnit {
    pub character_id: String,
    pub tier: i64,
    pub items: Vec<String>,
}

#[derive(Clone, Serialize)]
pub struct MatchTrait {
    pub name: String,
    pub num_units: i64,
    pub style: i64,
}

#[derive(Clone, Serialize)]
pub struct DetailedMatch {
    pub match_id: String,
    pub game_datetime: i64,
    pub placement: i64,
    pub queue_id: i64,
    pub lp_delta: Option<i64>,
    pub game_version: String,
    pub avg_rating: String,
    pub level: i64,
    pub last_round: i64,
    pub game_duration: i64,
    pub traits: Vec<MatchTrait>,
    pub units: Vec<MatchUnit>,
    #[serde(default)]
    pub augments: Vec<String>,
}

#[derive(Clone, Serialize)]
pub struct MatchCompanion {
    pub item_id: i64,
    pub skin_id: i64,
    pub species: String,
}

#[derive(Clone, Serialize)]
pub struct MatchParticipantDetail {
    pub puuid: String,
    pub game_name: String,
    pub tag_line: String,
    pub is_self: bool,
    pub placement: i64,
    pub level: i64,
    pub last_round: i64,
    pub gold_left: i64,
    pub total_damage: i64,
    pub players_eliminated: i64,
    pub time_eliminated: i64,
    pub companion: Option<MatchCompanion>,
    pub augments: Vec<String>,
    pub rank_tier: Option<String>,
    pub rank_division: Option<String>,
    pub rank_lp: Option<i64>,
    pub traits: Vec<MatchTrait>,
    pub units: Vec<MatchUnit>,
}

#[derive(Clone, Serialize)]
pub struct MatchScoreboard {
    pub match_id: String,
    pub game_datetime: i64,
    pub game_duration: i64,
    pub queue_id: i64,
    pub tft_set: String,
    pub participants: Vec<MatchParticipantDetail>,
}

#[derive(Clone, Serialize)]
pub struct ServerCutoffs {
    pub platform: String,
    pub gm_cutoff_lp: i64,
    pub challenger_cutoff_lp: i64,
    pub gm_needed_lp: i64,
    pub challenger_needed_lp: i64,
    pub player_rating_numeric: i64,
    pub peak_rating: String,
}

#[derive(Clone, Serialize)]
pub struct RankInfo {
    pub tier: String,
    pub rank: String,
    pub league_points: i64,
    pub wins: i64,
    pub losses: i64,
    pub queue_type: String,
    pub rating_numeric: i64,
    pub peak_rating: String,
    pub prev_season_set: String,
    pub prev_season_rank: String,
    pub prev_season_peak: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct FollowedProfile {
    pub game_name: String,
    pub tag_line: String,
    pub platform: String,
    pub puuid: String,
    pub summoner_level: i64,
    pub profile_icon_id: i64,
}

#[derive(Serialize)]
pub struct ActiveGameStatus {
    pub in_game: bool,
    pub game_id: Option<i64>,
    pub game_start_time: Option<i64>,
}

#[derive(Serialize)]
pub struct RefreshResult {
    pub fetched: usize,
    pub new_matches: usize,
    pub errors: usize,
}

/// ── ACCOUNT-V1 + TFT-SUMMONER-V1 ─────────────────────────

pub(crate) fn url_encode_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

/// Parse MetaTFT `rating_text` (e.g. "PLATINUM IV 28 LP", "MASTER 142 LP") into (tier, rank, lp).
pub(crate) fn parse_rating_text(text: &str) -> (String, String, i64) {
    let parts: Vec<&str> = text.split_whitespace().collect();
    if parts.is_empty() {
        return ("UNRANKED".into(), String::new(), 0);
    }
    let tier = parts[0].to_uppercase();
    let mut rank = String::new();
    let mut lp: i64 = 0;
    for (i, tok) in parts.iter().enumerate().skip(1) {
        if matches!(*tok, "I" | "II" | "III" | "IV") {
            rank = (*tok).to_string();
        } else if tok.eq_ignore_ascii_case("LP") && i > 0 {
            lp = parts[i - 1].parse::<i64>().unwrap_or(0);
        }
    }
    (tier, rank, lp)
}

/// Fetch live player profile, rank, and recent match history from MetaTFT's public profile endpoint
/// (works on all Riot servers including VN2 without requiring a 24h Riot Dev API key).
async fn fetch_metatft_profile(
    state: &State<'_, AppState>,
    game_name: &str,
    tag_line: &str,
    platform: &str,
) -> Result<(PlayerInfo, usize), String> {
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
        tx.execute(
            "INSERT OR REPLACE INTO players (puuid, game_name, tag_line, summoner_id, summoner_level, profile_icon_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                puuid,
                resolved_name,
                resolved_tag,
                summoner_id,
                summoner_level,
                profile_icon_id,
            ],
        )
        .map_err(|e| format!("DB insert player failed: {}", e))?;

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

                // MetaTFT's `summary.player_rating_numeric` is the player's rating BEFORE the match.
                // Therefore the LP gained/lost FROM match `idx` is `after_rating - before_rating`,
                // where `after_rating` is the pre-match rating of the next newer ranked match
                // (or the player's current ranked rating for the most recent ranked match).
                let before_rating = m.pointer("/summary/player_rating_numeric").and_then(|v| v.as_i64());
                let after_rating = matches[..idx]
                    .iter()
                    .rev()
                    .find(|nm| nm.get("queue_id").and_then(|v| v.as_i64()) == Some(1100))
                    .and_then(|nm| nm.pointer("/summary/player_rating_numeric").and_then(|v| v.as_i64()))
                    .or_else(|| {
                        root.pointer("/ranked/rating_numeric")
                            .and_then(|v| v.as_i64())
                            .filter(|&r| r > 0)
                    });
                let lp_delta = if queue_id == 1100 {
                    match (after_rating, before_rating) {
                        (Some(a), Some(b)) if (a - b).abs() <= 150 => Some(a - b),
                        _ => None,
                    }
                } else {
                    None
                };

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
        if let Ok(mut guard) = state.active_platform.lock() {
            *guard = platform.clone();
        }
        let account_region = platform_to_account_region(&platform).to_string();
        (state.api_mode.clone(), platform, account_region)
    };

    // In keyless/Mock mode, use live MetaTFT public profile lookup so real players work out of the box
    if api_mode == crate::api::ApiMode::Mock {
        let (player_info, match_cnt) =
            fetch_metatft_profile(&state, &game_name, &tag_line, &platform).await?;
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

    if let Ok(mut rank_guard) = state.cached_rank.lock() {
        *rank_guard = None;
    }
    if let Ok(mut matches_guard) = state.cached_matches.lock() {
        matches_guard.clear();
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
                if let Ok(mut guard) = state.active_platform.lock() {
                    *guard = platform.clone();
                }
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
    conn.execute(
        "INSERT OR REPLACE INTO players (puuid, game_name, tag_line, summoner_id, summoner_level, profile_icon_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![
            puuid,
            game_name,
            tag_line,
            summoner_id,
            summoner.summoner_level.unwrap_or(0),
            summoner.profile_icon_id.unwrap_or(0),
        ],
    ).map_err(|e| format!("DB insert failed: {}", e))?;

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

        // Extract champion units & active traits for the active participant
        let self_entry = dto.info.as_ref()
            .and_then(|i| i.get("participants")?.as_array())
            .and_then(|arr| {
                arr.iter().find(|entry| {
                    entry.get("puuid").and_then(|v| v.as_str()) == Some(puuid.as_str())
                })
            });
        let traits = self_entry.map(parse_participant_traits).unwrap_or_default();
        let units = self_entry.map(parse_participant_units).unwrap_or_default();
        let augments: Vec<String> = self_entry
            .and_then(|e| e.get("augments"))
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|a| a.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();

        fetched_detailed.push(DetailedMatch {
            match_id: match_id.clone(),
            game_datetime,
            placement: p.placement,
            queue_id,
            lp_delta: None,
            game_version: game_version.clone(),
            avg_rating: String::new(),
            level: p.level,
            last_round: p.last_round,
            game_duration: game_length.round() as i64,
            traits,
            units,
            augments,
        });

        // Re-acquire conn for SQLite write if not yet persisted
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        if !db::match_exists(&conn, &match_id).map_err(|e| e.to_string())? {
            db::upsert_match_participant(
                &conn, &match_id, &p.puuid, p.placement,
                p.gold_left, p.last_round, p.level, p.total_damage,
                game_datetime, game_length, &game_version, &tft_set, queue_id,
            ).map_err(|e| e.to_string())?;
            new += 1;
        }
        drop(conn);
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

    Ok(RefreshResult {
        fetched: total,
        new_matches: new,
        errors: errs,
    })
}

/// ── TFT-LEAGUE-V1 ────────────────────────────────────────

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

    let (puuid, api_mode, platform) = {
        let puuid = state.active_puuid.lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("No player linked")?;
        let platform = current_platform(&state);
        (puuid, state.api_mode.clone(), platform)
    };

    let client = RiotApiClient::new(api_mode);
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

    Ok(ranks)
}

/// Return detailed cached matches (with champion units, star tiers, items, and LP delta).
#[tauri::command]
pub fn get_detailed_matches(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<DetailedMatch>, String> {
    let guard = state.cached_matches.lock().map_err(|e| e.to_string())?;
    let max_n = limit.unwrap_or(20);
    Ok(guard.iter().take(max_n).cloned().collect())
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

/// Convert TFT (tier, division, LP) into the MetaTFT numeric rating scale where Master 0 LP = 2800.
fn tier_rank_to_numeric(tier: &str, rank: &str, lp: i64) -> i64 {
    let base = match tier.to_uppercase().as_str() {
        "IRON" => 0,
        "BRONZE" => 400,
        "SILVER" => 800,
        "GOLD" => 1200,
        "PLATINUM" => 1600,
        "EMERALD" => 2000,
        "DIAMOND" => 2400,
        "MASTER" | "GRANDMASTER" | "CHALLENGER" => return 2800 + lp.max(0),
        _ => return 0,
    };
    let div_offset = match rank.to_uppercase().as_str() {
        "IV" => 0,
        "III" => 100,
        "II" => 200,
        "I" => 300,
        _ => 0,
    };
    base + div_offset + lp.max(0)
}

/// Fetch live Grandmaster & Challenger LP cutoffs for the active server from MetaTFT v2 leaderboard
/// and compute exact LP (ĐNG) required for the linked player to promote.
#[tauri::command]
pub async fn get_server_cutoffs(
    state: State<'_, AppState>,
) -> Result<ServerCutoffs, String> {
    let platform = current_platform(&state);
    let (player_rating_numeric, peak_rating) = state
        .cached_rank
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|r| {
            let num = if r.rating_numeric > 0 {
                r.rating_numeric
            } else {
                tier_rank_to_numeric(&r.tier, &r.rank, r.league_points)
            };
            (num, r.peak_rating)
        })
        .unwrap_or((0, String::new()));

    // Riot official TFT floor cutoffs: Grandmaster = 200 LP Master, Challenger = 500 LP Master.
    // Query live MetaTFT leaderboard for the active server to raise cutoffs dynamically as ladder climbs.
    let mut gm_cutoff_lp: i64 = 200;
    let mut chall_cutoff_lp: i64 = 500;

    let url = format!(
        "https://api.metatft.com/tft-leaderboard/v2/{}?offset=0&limit=100",
        platform.to_lowercase()
    );
    let client = shared_http_client();
    if let Ok(resp) = client.get(&url).send().await {
        if let Ok(root) = resp.json::<serde_json::Value>().await {
            if let Some(arr) = root.get("data").and_then(|v| v.as_array()) {
                let mut lowest_chall: Option<i64> = None;
                let mut lowest_gm: Option<i64> = None;
                for row in arr {
                    let rating = row.get("rating").and_then(|v| v.as_str()).unwrap_or("");
                    let (t, _, lp) = parse_rating_text(rating);
                    if t == "CHALLENGER" {
                        lowest_chall = Some(lowest_chall.map_or(lp, |cur| cur.min(lp)));
                    } else if t == "GRANDMASTER" {
                        lowest_gm = Some(lowest_gm.map_or(lp, |cur| cur.min(lp)));
                    }
                }
                if let Some(lc) = lowest_chall {
                    chall_cutoff_lp = chall_cutoff_lp.max(lc);
                }
                if let Some(lg) = lowest_gm {
                    gm_cutoff_lp = gm_cutoff_lp.max(lg);
                }
            }
        }
    }

    // Master 0 LP = 2800 in MetaTFT numeric rating scale (100 points = 1 division = 100 LP)
    let gm_target = 2800 + gm_cutoff_lp;
    let chall_target = 2800 + chall_cutoff_lp;
    let gm_needed_lp = if player_rating_numeric > 0 {
        (gm_target - player_rating_numeric).max(0)
    } else {
        gm_target
    };
    let challenger_needed_lp = if player_rating_numeric > 0 {
        (chall_target - player_rating_numeric).max(0)
    } else {
        chall_target
    };

    Ok(ServerCutoffs {
        platform: platform.to_uppercase(),
        gm_cutoff_lp,
        challenger_cutoff_lp: chall_cutoff_lp,
        gm_needed_lp,
        challenger_needed_lp,
        player_rating_numeric,
        peak_rating,
    })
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

/// Get the current Challenger league standings.
#[tauri::command]
pub async fn get_challenger_standings(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let client = RiotApiClient::new(state.api_mode.clone());
    let league = client.get_challenger_league(&current_platform(&state))
        .await
        .map_err(|e| format!("Challenger league lookup failed: {}", e))?;
    serde_json::to_value(&league).map_err(|e| format!("Serialization failed: {}", e))
}

/// Get the current Grandmaster league standings.
#[tauri::command]
pub async fn get_grandmaster_standings(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let client = RiotApiClient::new(state.api_mode.clone());
    let league = client.get_grandmaster_league(&current_platform(&state))
        .await
        .map_err(|e| format!("Grandmaster league lookup failed: {}", e))?;
    serde_json::to_value(&league).map_err(|e| format!("Serialization failed: {}", e))
}

/// Get the current Master league standings.
#[tauri::command]
pub async fn get_master_standings(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let client = RiotApiClient::new(state.api_mode.clone());
    let league = client.get_master_league(&current_platform(&state))
        .await
        .map_err(|e| format!("Master league lookup failed: {}", e))?;
    serde_json::to_value(&league).map_err(|e| format!("Serialization failed: {}", e))
}

/// Get the top rated ladder standings (e.g. Hyper Roll `RANKED_TFT_TURBO`).
#[tauri::command]
pub async fn get_rated_ladder_standings(
    state: State<'_, AppState>,
    queue: Option<String>,
) -> Result<serde_json::Value, String> {
    let client = RiotApiClient::new(state.api_mode.clone());
    let queue_name = queue
        .filter(|q| !q.trim().is_empty())
        .unwrap_or_else(|| "RANKED_TFT_TURBO".to_string());
    let entries = match client.get_rated_ladder_top(&current_platform(&state), &queue_name).await {
        Ok(list) => list,
        Err(e) if e.to_string().contains("HTTP 404") => Vec::new(),
        Err(e) => return Err(format!("Rated ladder lookup failed: {}", e)),
    };
    serde_json::to_value(&entries).map_err(|e| format!("Serialization failed: {}", e))
}

/// Get league entries for a specific tier and division (e.g. "DIAMOND", "I").
#[tauri::command]
pub async fn get_tier_division_standings(
    state: State<'_, AppState>,
    tier: String,
    division: String,
) -> Result<serde_json::Value, String> {
    let client = RiotApiClient::new(state.api_mode.clone());
    let entries = client
        .get_league_entries_by_tier(
            &current_platform(&state),
            &tier.to_uppercase(),
            &division.to_uppercase(),
        )
        .await
        .map_err(|e| format!("Tier/division league lookup failed: {}", e))?;
    serde_json::to_value(&entries).map_err(|e| format!("Serialization failed: {}", e))
}

/// ── TFT-STATUS-V1 ────────────────────────────────────────

/// Get platform status (maintenances and incidents).
#[tauri::command]
pub async fn get_platform_status(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let api_mode = state.api_mode.clone();
    let platform = current_platform(&state);

    if api_mode == crate::api::ApiMode::Mock {
        let name = match platform.as_str() {
            "vn2" => "Vietnam (VN2)",
            "kr" => "Korea (KR)",
            "sg2" => "Singapore (SG2)",
            "tw2" => "Taiwan (TW2)",
            "na1" => "North America (NA1)",
            "euw1" => "EU West (EUW1)",
            "eun1" => "EU Nordic & East (EUN1)",
            "jp1" => "Japan (JP1)",
            "oc1" => "Oceania (OC1)",
            "br1" => "Brazil (BR1)",
            other => other,
        };
        return Ok(serde_json::json!({
            "id": platform.to_uppercase(),
            "name": name,
            "maintenances": [],
            "incidents": []
        }));
    }

    let client = RiotApiClient::new(api_mode);
    let status = client.get_platform_status(&platform)
        .await
        .map_err(|e| format!("Platform status lookup failed: {}", e))?;

    serde_json::to_value(&status).map_err(|e| format!("Serialization failed: {}", e))
}

/// ── TFT-SPECTATOR-V5 ─────────────────────────────────────

/// Check if the active player is currently in a game.
/// Compliance note: Only returns in_game bool + game start time.
/// NO opponent data, NO board composition info, NO scouting.
#[tauri::command]
pub async fn get_active_game_status(
    state: State<'_, AppState>,
) -> Result<ActiveGameStatus, String> {
    let (puuid, api_mode, platform) = {
        let puuid = state.active_puuid.lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("No player linked")?;
        let platform = current_platform(&state);
        (puuid, state.api_mode.clone(), platform)
    };

    let client = RiotApiClient::new(api_mode);
    let result = client.get_active_game(&platform, &puuid).await
        .map_err(|e| format!("Active game check failed: {}", e))?;

    match result {
        Some(game) => Ok(ActiveGameStatus {
            in_game: true,
            game_id: game.game_id,
            game_start_time: game.game_start_time,
        }),
        None => Ok(ActiveGameStatus {
            in_game: false,
            game_id: None,
            game_start_time: None,
        }),
    }
}

/// ── OVERLAY ──────────────────────────────────────────────

/// Show overlay, hide dashboard — called from frontend "Launch Overlay" button
#[tauri::command]
pub fn show_overlay(app_handle: tauri::AppHandle) {
    hlog!("Command: show_overlay");
    crate::show_overlay(&app_handle);
}

/// Show dashboard, hide overlay — called from overlay "Back to Dashboard" button
#[tauri::command]
pub fn show_dashboard(app_handle: tauri::AppHandle) {
    hlog!("Command: show_dashboard");
    crate::show_dashboard(&app_handle);
}

/// Dynamically resize the overlay window to fit content (like LoLProxChat).
/// `height` is in physical pixels. Also updates hit-test rect.
#[tauri::command]
pub fn resize_overlay(app: tauri::AppHandle, height: u32) {
    let Some(window) = app.get_webview_window("overlay") else { return };
    let clamped = height.clamp(100, 4000);
    let current_width = window.outer_size().ok().map(|s| s.width).unwrap_or(320);
    let _ = window.set_size(tauri::PhysicalSize::new(current_width, clamped));
    crate::overlay::set_panel_rect(0, 0, current_width, clamped);
    hlog!("Command: resize_overlay(width={}, height={})", current_width, clamped);
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct HitRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

fn apply_panel_hit_rects(
    app_handle: &tauri::AppHandle,
    rects: Vec<(i32, i32, u32, u32)>,
    want_key: bool,
) {
    let (changed, key_changed) = {
        let mut guard = LAST_PANEL_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let same = guard
            .as_ref()
            .map(|(prev_rects, prev_key)| *prev_rects == rects && *prev_key == want_key)
            .unwrap_or(false);
        if same {
            (false, false)
        } else {
            let kc = guard
                .as_ref()
                .map(|(_, prev_key)| *prev_key != want_key)
                .unwrap_or(true);
            *guard = Some((rects.clone(), want_key));
            (true, kc)
        }
    };
    if !changed {
        return;
    }
    crate::overlay::set_panel_rects(rects);
    if key_changed {
        if let Some(overlay) = app_handle.get_webview_window("overlay") {
            // Only grant keyboard key-window focus when a drawer is explicitly open
            // (not when simply dragging the quick pill bar).
            crate::overlay::set_overlay_key_focus(&overlay, want_key);
        }
    }
}

/// Update the hit-test rect from frontend (single rect compatibility).
#[tauri::command]
pub fn set_panel_size(
    app_handle: tauri::AppHandle,
    width: u32,
    height: u32,
    x: Option<i32>,
    y: Option<i32>,
    interactive: Option<bool>,
) {
    let rx = x.unwrap_or(0);
    let ry = y.unwrap_or(0);
    let want_key = interactive.unwrap_or(width >= 1000);
    apply_panel_hit_rects(&app_handle, vec![(rx, ry, width, height)], want_key);
}

/// Update multiple interactive hit-test rects (pill bar + open drawers) so
/// transparent areas outside the panels remain click-through to the game/desktop.
#[tauri::command]
pub fn set_panel_rects(
    app_handle: tauri::AppHandle,
    rects: Vec<HitRect>,
    interactive: Option<bool>,
) {
    let tuples: Vec<(i32, i32, u32, u32)> = rects
        .into_iter()
        .map(|r| (r.x, r.y, r.width, r.height))
        .collect();
    let want_key = interactive.unwrap_or(false);
    apply_panel_hit_rects(&app_handle, tuples, want_key);
}

/// Re-acquire macOS NSPanel key-window focus when clicking a search input inside an overlay drawer.
#[tauri::command]
pub fn focus_overlay_input(app_handle: tauri::AppHandle) {
    if let Some(overlay) = app_handle.get_webview_window("overlay") {
        crate::overlay::set_overlay_key_focus(&overlay, true);
    }
}

/// ── FOLLOWED PROFILE (single persistent profile) ─────────

const FOLLOWED_PROFILE_KEY: &str = "followed_profile";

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

/// Detect the currently logged-in LoL/TFT client account via local LCU lockfile.
#[tauri::command]
pub async fn detect_client_player() -> Result<Option<crate::lobby::LocalClientPlayer>, String> {
    Ok(crate::lobby::detect_lcu_current_player().await)
}

/// ── IN-GAME LOBBY SCOUT OVERLAY ──────────────────────────

#[tauri::command]
pub async fn get_lobby_players(
    state: State<'_, AppState>,
    platform: Option<String>,
    force: Option<bool>,
) -> Result<crate::lobby::LobbyScoutResult, String> {
    let fallback_platform = platform
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            // Prefer followed profile platform, then active_platform
            if let Ok(conn) = state.db.lock() {
                if let Some(raw) = db::get_setting(&conn, FOLLOWED_PROFILE_KEY) {
                    if let Ok(fp) = serde_json::from_str::<FollowedProfile>(&raw) {
                        if !fp.platform.is_empty() {
                            return fp.platform;
                        }
                    }
                }
            }
            current_platform(&state)
        });

    let self_riot_id = state
        .active_player_info
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|p| format!("{}#{}", p.game_name, p.tag_line))
        .or_else(|| {
            state.db.lock().ok().and_then(|conn| {
                db::get_setting(&conn, FOLLOWED_PROFILE_KEY)
                    .and_then(|raw| serde_json::from_str::<FollowedProfile>(&raw).ok())
                    .map(|fp| format!("{}#{}", fp.game_name, fp.tag_line))
            })
        });

    Ok(crate::lobby::scout_current_lobby(
        &fallback_platform,
        self_riot_id.as_deref(),
        force.unwrap_or(false),
    )
    .await)
}

/// Get the current API mode string for display in the dashboard header
#[tauri::command]
pub fn get_api_mode(state: State<'_, AppState>) -> Result<String, String> {
    Ok(match &state.api_mode {
        crate::api::ApiMode::Mock => "Mock".to_string(),
        crate::api::ApiMode::Direct { region, platform, .. } =>
            format!("Direct ({} / {})", region, platform),
        crate::api::ApiMode::Proxy { .. } => "Proxy".to_string(),
    })
}

/// Get the database path string for display in the dashboard header
#[tauri::command]
pub fn get_db_path(_state: State<'_, AppState>) -> Result<String, String> {
    Ok(crate::get_db_path_string())
}

/// ── GDPR ─────────────────────────────────────────────────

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
                SUM(CASE WHEN placement = 1 THEN 1 ELSE 0 END),
                SUM(CASE WHEN placement <= 4 THEN 1 ELSE 0 END)
         FROM matches WHERE puuid = ?1",
    ).map_err(|e| e.to_string())?;

    let stats = stmt.query_row(rusqlite::params![puuid], |row| {
        let total: i64 = row.get(0)?;
        let avg_placement: f64 = row.get::<_, Option<f64>>(1)?.unwrap_or(0.0);
        let wins: i64 = row.get(2)?;
        let top4: i64 = row.get(3)?;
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

/// ── ERROR LOGGING ────────────────────────────────────────

/// Log an error from the frontend to the app log file.
/// Called by tauriInvoke wrapper on IPC failure.
#[tauri::command]
pub fn log_error(cmd: String, err: String) {
    hlog!("FRONTEND IPC ERROR in '{}': {}", cmd, err);
}

/// ── META COMPS & AUGMENT TIER SCANNER (macOS OVERLAY) ────

/// Sync MetaTFT comps_data (?queue=1100) + CommunityDragon VI/EN augment dictionary.
#[tauri::command]
pub async fn sync_meta_data(
    state: State<'_, AppState>,
) -> Result<crate::meta_data::SyncMetaResult, String> {
    hlog!("Command: sync_meta_data");
    Ok(crate::meta_data::sync_all_meta_data(&state.db).await)
}

/// Load cached MetaTFT comps from SQLite sorted by avg placement.
#[tauri::command]
pub fn get_meta_comps(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<crate::meta_data::MetaComp>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::meta_data::load_meta_comps(&conn, limit.unwrap_or(20)).map_err(|e| e.to_string())
}

/// Load cached MetaTFT items tier list from SQLite sorted by avg placement.
#[tauri::command]
pub fn get_meta_items(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<crate::meta_data::MetaItem>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::meta_data::load_meta_items(&conn, limit.unwrap_or(150)).map_err(|e| e.to_string())
}

/// Load Set 19 augments joined with curated qualitative tiers (S/A/B/C/D).
#[tauri::command]
pub fn get_meta_augments(
    state: State<'_, AppState>,
) -> Result<Vec<crate::meta_data::MetaAugmentRow>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::meta_data::load_meta_augments(&conn).map_err(|e| e.to_string())
}

/// Trigger an immediate Vision OCR scan of the TFT augment selection screen (or a test image).
#[tauri::command]
pub async fn scan_augments_now(
    app_handle: tauri::AppHandle,
    image_path: Option<String>,
    lang: Option<String>,
) -> Result<crate::augment_scanner::AugmentScanPayload, String> {
    hlog!("Command: scan_augments_now(image_path={:?}, lang={:?})", image_path, lang);
    let h = app_handle.clone();
    let payload = tokio::task::spawn_blocking(move || {
        let state = h.state::<AppState>();
        crate::augment_scanner::run_augment_scan(
            &state.db,
            image_path.as_deref(),
            lang.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Augment scan task failed: {}", e))?;
    let matched_count = payload
        .slots
        .iter()
        .filter(|s| s.matched_api_name.is_some())
        .count();
    if payload.ok && matched_count >= 1 {
        crate::augment_scanner::mark_overlay_cards_shown(true);
        let _ = app_handle.emit("augments-detected", &payload);
    } else {
        crate::augment_scanner::mark_overlay_cards_shown(false);
        let _ = app_handle.emit("augments-cleared", ());
    }
    Ok(payload)
}

/// Check macOS Screen Recording permission & helper binary availability.
#[tauri::command]
pub fn check_macos_permissions() -> crate::augment_scanner::MacOsPermissionStatus {
    crate::augment_scanner::check_macos_permissions()
}

/// Request macOS Screen Recording permission (opens macOS prompt / Settings).
#[tauri::command]
pub fn request_macos_screen_permission() -> bool {
    crate::augment_scanner::request_macos_screen_permission()
}

/// Toggle background 1.5s auto-scanner for augment selection.
#[tauri::command]
pub fn set_auto_scan(enabled: bool) -> bool {
    crate::augment_scanner::set_auto_scan_enabled(enabled);
    crate::augment_scanner::is_auto_scan_enabled()
}

/// Adjust normalized vertical Y-offset (-0.15..0.15) for OCR crop boxes.
#[tauri::command]
pub fn set_scan_calibration(y_offset: f64) -> f64 {
    crate::augment_scanner::set_scan_y_offset(y_offset);
    crate::augment_scanner::get_scan_y_offset()
}

/// Import curated augment tier list (JSON array of AugmentTierEntry).
#[tauri::command]
pub fn import_augment_tiers(
    state: State<'_, AppState>,
    json_payload: String,
) -> Result<usize, String> {
    let entries: Vec<crate::meta_data::AugmentTierEntry> =
        serde_json::from_str(&json_payload).map_err(|e| format!("Invalid tier JSON: {}", e))?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let saved = crate::meta_data::save_augment_tiers(&conn, &entries).map_err(|e| e.to_string())?;
    crate::meta_data::invalidate_meta_cache();
    Ok(saved)
}

/// Get auto match screen-recording status and replays directory.
#[tauri::command]
pub fn get_recording_status() -> crate::match_recorder::RecordingStatus {
    crate::match_recorder::get_status()
}

/// Enable or disable automatic match screen recording.
#[tauri::command]
pub fn set_auto_record(
    app: tauri::AppHandle,
    enabled: bool,
) -> crate::match_recorder::RecordingStatus {
    crate::match_recorder::set_auto_record(&app, enabled)
}

/// Set match screen recording quality preset ("lite" | "balanced" | "high").
#[tauri::command]
pub fn set_record_quality(
    app: tauri::AppHandle,
    quality: String,
) -> crate::match_recorder::RecordingStatus {
    crate::match_recorder::set_quality(&app, &quality)
}

/// List recorded match replay MP4 files sorted newest first.
#[tauri::command]
pub fn list_replays() -> Vec<crate::match_recorder::ReplayFile> {
    crate::match_recorder::list_replays()
}

/// Delete a recorded replay MP4 file.
#[tauri::command]
pub fn delete_replay(path: String) -> Result<(), String> {
    crate::match_recorder::delete_replay(&path)
}

/// Open a recorded replay in the OS default player, or open the replays folder if path is omitted.
#[tauri::command]
pub fn open_replay(path: Option<String>) -> Result<(), String> {
    crate::match_recorder::open_replay(path.as_deref())
}

/// Write text directly to the OS clipboard without requiring WebView focus.
/// Uses native NSPasteboard on macOS (zero subprocess spawn).
#[tauri::command]
pub async fn copy_to_clipboard(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let c_text = std::ffi::CString::new(text)
            .map_err(|e| format!("Invalid clipboard string: {}", e))?;
        let ok = unsafe { hexforge_copy_clipboard(c_text.as_ptr()) };
        if ok {
            return Ok(());
        }
        return Err("Failed to write to macOS NSPasteboard".into());
    }

    #[cfg(not(target_os = "macos"))]
    {
        tokio::task::spawn_blocking(move || {
            use std::io::Write;
            use std::process::{Command, Stdio};

            #[cfg(target_os = "windows")]
            let mut child = Command::new("clip")
                .stdin(Stdio::piped())
                .spawn()
                .map_err(|e| format!("Failed to spawn clip: {}", e))?;

            #[cfg(not(target_os = "windows"))]
            let mut child = Command::new("xclip")
                .args(["-selection", "clipboard"])
                .stdin(Stdio::piped())
                .spawn()
                .map_err(|e| format!("Failed to spawn xclip: {}", e))?;

            if let Some(mut stdin) = child.stdin.take() {
                stdin
                    .write_all(text.as_bytes())
                    .map_err(|e| format!("Failed to write to clipboard stdin: {}", e))?;
            }
            let status = child
                .wait()
                .map_err(|e| format!("Failed waiting for clipboard command: {}", e))?;
            if !status.success() {
                return Err(format!("Clipboard command exited with {}", status));
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Clipboard task failed: {}", e))?
    }
}

/// Read text directly from the OS clipboard without requiring WebView focus.
/// Uses native NSPasteboard with changeCount caching on macOS (zero subprocess spawn).
#[tauri::command]
pub async fn read_from_clipboard() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let ptr = unsafe { hexforge_read_clipboard() };
        if ptr.is_null() {
            return Ok(String::new());
        }
        let s = unsafe {
            let out = std::ffi::CStr::from_ptr(ptr).to_string_lossy().trim().to_string();
            hexforge_free_string(ptr);
            out
        };
        return Ok(s);
    }

    #[cfg(not(target_os = "macos"))]
    {
        tokio::task::spawn_blocking(move || {
            use std::process::Command;

            #[cfg(target_os = "windows")]
            let output = Command::new("powershell")
                .args(["-NoProfile", "-Command", "Get-Clipboard"])
                .output()
                .map_err(|e| format!("Failed to run Get-Clipboard: {}", e))?;

            #[cfg(not(target_os = "windows"))]
            let output = Command::new("xclip")
                .args(["-o", "-selection", "clipboard"])
                .output()
                .map_err(|e| format!("Failed to run xclip: {}", e))?;

            if !output.status.success() {
                return Err(format!("Clipboard read exited with {}", output.status));
            }
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        })
        .await
        .map_err(|e| format!("Clipboard task failed: {}", e))?
    }
}

/// Capture the active TFT window and run OCR to detect champions, traits, and level
/// for quick Team Builder import in Overlay / Dashboard.
#[tauri::command]
pub async fn capture_tft_board_ocr(
    image_path: Option<String>,
    lang: Option<String>,
) -> Result<crate::augment_scanner::BoardOcrPayload, String> {
    hlog!("Command: capture_tft_board_ocr(image_path={:?}, lang={:?})", image_path, lang);
    let res = tokio::task::spawn_blocking(move || {
        crate::augment_scanner::capture_tft_board_ocr_sync(image_path.as_deref(), lang.as_deref())
    })
    .await
    .map_err(|e| format!("Board capture task failed: {}", e))?;
    Ok(res)
}

/// List recorded local round-by-round match telemetry sessions (for Profile Match History).
#[tauri::command]
pub fn get_round_sessions(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<crate::db::MatchRoundSession>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::db::list_round_sessions(&conn, limit.unwrap_or(20)).map_err(|e| e.to_string())
}

/// Return the currently recording live TFT round session, if any.
#[tauri::command]
pub fn get_active_round_session(
    state: State<'_, AppState>,
) -> Result<Option<crate::db::MatchRoundSession>, String> {
    let Some(sid) = crate::round_tracker::get_active_session_id() else {
        return Ok(None);
    };
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::db::get_round_session_by_id(&conn, &sid).map_err(|e| e.to_string())
}

/// Trigger an immediate on-demand round telemetry capture (Stage, Opponent, HP, Gold, Lobby HP).
#[tauri::command]
pub async fn capture_round_now(
    app: tauri::AppHandle,
) -> Result<Option<crate::db::MatchRoundSession>, String> {
    crate::round_tracker::capture_round_tick(&app).await
}

/// Return the latest combat-phase board snapshot (Damage Meter portrait patches + OCR)
/// captured automatically during PvP combat for 1-click Team Builder import.
#[tauri::command]
pub fn get_last_combat_board() -> Option<crate::round_tracker::LastCombatBoardSnapshot> {
    crate::round_tracker::get_last_combat_board()
}

/// Delete a local round-tracking session.
#[tauri::command]
pub fn delete_round_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::db::delete_round_session(&conn, &session_id).map_err(|e| e.to_string())
}

/// Set or clear the picked augment for a specific stage in a round-tracking session.
#[tauri::command]
pub fn set_round_picked_augment(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    stage: String,
    picked_api_name: Option<String>,
    picked_name_vi: Option<String>,
    picked_name_en: Option<String>,
    picked_source: Option<String>,
) -> Result<bool, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let updated = crate::db::set_round_picked_augment(
        &conn,
        &session_id,
        &stage,
        picked_api_name.as_deref(),
        picked_name_vi.as_deref(),
        picked_name_en.as_deref(),
        picked_source.as_deref(),
    )
    .map_err(|e| e.to_string())?;
    if updated {
        let _ = app.emit("round-tracker-updated", &session_id);
    }
    Ok(updated)
}

/// ── APP UPDATES (GitHub Releases) ────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct AppUpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub release_notes: String,
    pub published_at: String,
}

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let cleaned = raw
        .trim()
        .trim_start_matches(|c: char| !c.is_ascii_digit());
    let core = cleaned.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

/// Return the running app's compiled semver string.
#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Check GitHub Releases for a newer version of HexForge Companion.
/// Works even when signed Tauri updater artifacts (`latest.json`) are not published.
#[tauri::command]
pub async fn check_app_update() -> Result<AppUpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let url = "https://api.github.com/repos/hungp1601/TFT-Companion/releases/latest";

    let client = shared_http_client();

    let resp = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Network error while checking updates: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub API returned HTTP {}", resp.status()));
    }

    let root: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub release payload: {}", e))?;

    let raw_tag = root
        .get("tag_name")
        .and_then(|v| v.as_str())
        .ok_or("Latest release is missing tag_name")?;
    let latest_version = raw_tag
        .trim()
        .trim_start_matches("hexforge-v")
        .trim_start_matches('v')
        .to_string();

    let release_url = root
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/hungp1601/TFT-Companion/releases/latest")
        .to_string();

    let release_notes = root
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let published_at = root
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let download_url = root
        .get("assets")
        .and_then(|v| v.as_array())
        .and_then(|assets| {
            #[cfg(target_os = "macos")]
            let preferred_exts: &[&str] = &[".dmg"];
            #[cfg(target_os = "windows")]
            let preferred_exts: &[&str] = &[".exe", ".msi"];
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            let preferred_exts: &[&str] = &[".AppImage", ".deb"];

            for ext in preferred_exts {
                if let Some(found) = assets.iter().find_map(|a| {
                    let name = a.get("name")?.as_str()?;
                    if name.ends_with(ext) {
                        a.get("browser_download_url")?.as_str().map(String::from)
                    } else {
                        None
                    }
                }) {
                    return Some(found);
                }
            }
            None
        });

    let has_update = is_newer_version(&latest_version, &current_version);
    hlog!(
        "Update check: current={} latest={} has_update={}",
        current_version,
        latest_version,
        has_update
    );

    Ok(AppUpdateCheckResult {
        current_version,
        latest_version,
        has_update,
        release_url,
        download_url,
        release_notes,
        published_at,
    })
}

/// Open an HTTPS URL in the user's default browser.
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are allowed".into());
    }
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open")
        .arg(&url)
        .status()
        .map_err(|e| format!("Failed to open URL: {}", e))?;

    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("cmd")
        .args(["/C", "start", "", &url])
        .status()
        .map_err(|e| format!("Failed to open URL: {}", e))?;

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let status = std::process::Command::new("xdg-open")
        .arg(&url)
        .status()
        .map_err(|e| format!("Failed to open URL: {}", e))?;

    if !status.success() {
        return Err(format!("Browser opener exited with {}", status));
    }
    Ok(())
}