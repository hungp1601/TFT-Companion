use tauri::{Emitter, State};

use crate::api::RiotApiClient;
use crate::{db, hlog, AppState};
use super::metatft_profile::fetch_metatft_profile;
use super::{
    current_platform, platform_to_account_region, tier_rank_to_numeric, FollowedProfile, PlayerInfo, RankInfo, FOLLOWED_PROFILE_KEY,
};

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
            fetch_metatft_profile(&state, &game_name, &tag_line, &platform, None).await?;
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
                fetch_metatft_profile(&state, &game_name, &tag_line, &platform, None).await?;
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
                fetch_metatft_profile(&state, &game_name, &tag_line, &platform, None).await?;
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
    db::upsert_player(
        &*state.db.lock().map_err(|e| e.to_string())?,
        &puuid,
        &game_name,
        &tag_line,
        &summoner_id,
        summoner.summoner_level.unwrap_or(0),
        summoner.profile_icon_id.unwrap_or(0),
    )
    .map_err(|e| format!("DB insert failed: {}", e))?;

    // Link the new player first, then clear the caches (see `AppState::if_active`)
    *state.active_puuid.lock().map_err(|e| e.to_string())? = Some(account.puuid.clone());
    if let Ok(mut guard) = state.active_platform.lock() {
        *guard = platform.clone();
    }
    if let Ok(mut rank_guard) = state.cached_rank.lock() {
        *rank_guard = None;
    }
    if let Ok(mut matches_guard) = state.cached_matches.lock() {
        matches_guard.clear();
    }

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
        state.if_active(&puuid, || {
            if let Ok(mut guard) = state.cached_rank.lock() {
                *guard = Some(primary.clone());
            }
        });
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


/// Delete everything stored locally about the linked player: profile, matches, rating history,
/// recorded rounds, the followed profile and the log files. Replay videos are the user's own
/// files and stay. Fails without unlinking the player when the database cannot be cleaned.
#[tauri::command]
pub fn request_account_deletion(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let puuid = state
        .active_puuid
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("No player linked to delete")?;
    let riot_id = state
        .active_player_info
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .map(|p| (p.game_name.clone(), p.tag_line.clone()));

    {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        let riot_id = riot_id.as_ref().map(|(n, t)| (n.as_str(), t.as_str()));
        db::purge_player(&conn, &puuid, riot_id).map_err(|e| e.to_string())?;
        let followed = db::get_setting(&conn, FOLLOWED_PROFILE_KEY)
            .and_then(|raw| serde_json::from_str::<FollowedProfile>(&raw).ok());
        let is_same = followed.is_some_and(|f| {
            f.puuid == puuid
                || riot_id.is_some_and(|(n, t)| {
                    f.game_name.to_lowercase() == n.to_lowercase()
                        && f.tag_line.to_lowercase() == t.to_lowercase()
                })
        });
        if is_same {
            db::delete_setting(&conn, FOLLOWED_PROFILE_KEY).map_err(|e| e.to_string())?;
        }
    }

    *state.active_puuid.lock().map_err(|e| e.to_string())? = None;
    if let Ok(mut g) = state.active_player_info.lock() {
        *g = None;
    }
    if let Ok(mut g) = state.cached_rank.lock() {
        *g = None;
    }
    if let Ok(mut g) = state.cached_matches.lock() {
        g.clear();
    }
    crate::logger::clear_logs();
    let _ = app_handle.emit("player-cleared", ());
    Ok(())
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
