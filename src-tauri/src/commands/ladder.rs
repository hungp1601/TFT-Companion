use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::State;

use crate::api::RiotApiClient;
use crate::{db, AppState};
use super::{
    current_platform, parse_rating_text, shared_http_client, tier_rank_to_numeric,
    ActiveGameStatus, FollowedProfile, ServerCutoffs, FOLLOWED_PROFILE_KEY,
};

static CUTOFFS_CACHE: OnceLock<Mutex<HashMap<String, (Instant, i64, i64)>>> = OnceLock::new();
const CUTOFFS_CACHE_TTL: Duration = Duration::from_secs(600);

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
    // Query live MetaTFT leaderboard for the active server (cached 10m per platform).
    let plat_lower = platform.to_lowercase();
    let cached_pair = CUTOFFS_CACHE
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .ok()
        .and_then(|map| {
            map.get(&plat_lower)
                .filter(|(ts, _, _)| ts.elapsed() < CUTOFFS_CACHE_TTL)
                .map(|(_, gm, ch)| (*gm, *ch))
        });

    let (gm_cutoff_lp, chall_cutoff_lp) = if let Some(pair) = cached_pair {
        pair
    } else {
        let mut gm: i64 = 200;
        let mut chall: i64 = 500;
        let mut fetched_ok = false;

        // Prefer authoritative Riot Challenger/GM league endpoints when API/Proxy mode is active,
        // because MetaTFT's top-100 slice misses cutoffs on servers with >100 Challenger slots.
        if state.api_mode != crate::api::ApiMode::Mock {
            let riot = RiotApiClient::new(state.api_mode.clone());
            let (chall_res, gm_res) = tokio::join!(
                async { riot.get_challenger_league(&plat_lower).await.ok() },
                async { riot.get_grandmaster_league(&plat_lower).await.ok() },
            );
            if let Some(league) = chall_res {
                if let Some(min_lp) = league
                    .entries
                    .as_deref()
                    .unwrap_or(&[])
                    .iter()
                    .filter_map(|e| e.league_points)
                    .min()
                {
                    chall = chall.max(min_lp);
                    fetched_ok = true;
                }
            }
            if let Some(league) = gm_res {
                if let Some(min_lp) = league
                    .entries
                    .as_deref()
                    .unwrap_or(&[])
                    .iter()
                    .filter_map(|e| e.league_points)
                    .min()
                {
                    gm = gm.max(min_lp);
                    fetched_ok = true;
                }
            }
        }

        if !fetched_ok {
            let url = format!(
                "https://api.metatft.com/tft-leaderboard/v2/{}?offset=0&limit=100",
                plat_lower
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
                            chall = chall.max(lc);
                        }
                        if let Some(lg) = lowest_gm {
                            gm = gm.max(lg);
                        }
                        fetched_ok = !arr.is_empty();
                    }
                }
            }
        }
        if fetched_ok {
            if let Ok(mut map) = CUTOFFS_CACHE.get_or_init(|| Mutex::new(HashMap::new())).lock() {
                map.insert(plat_lower, (Instant::now(), gm, chall));
            }
        }
        (gm, chall)
    };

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

