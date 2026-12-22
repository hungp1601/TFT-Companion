//! Player profile, rank and matches from MetaTFT's public profile endpoint.

use tauri::State;

use super::{
    parse_rating_text, shared_http_client, url_encode_segment, DetailedMatch, MatchUnit, PlayerInfo,
    RankInfo,
};
use crate::{db, AppState};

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
///
/// Links the player it finds. `refresh_of` is the PUUID being refreshed, or `None` when the user
/// asked for this player: a refresh never replaces a player linked in the meantime.
pub(super) async fn fetch_metatft_profile(
    state: &State<'_, AppState>,
    game_name: &str,
    tag_line: &str,
    platform: &str,
    refresh_of: Option<&str>,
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

    let rank_info = RankInfo {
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
    };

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

    let player_info = PlayerInfo {
        puuid,
        game_name: resolved_name,
        tag_line: resolved_tag,
        summoner_level,
        summoner_id,
        profile_icon_id,
        platform: Some(platform.to_lowercase()),
    };
    // Hold `active_puuid` across the whole switch (see `AppState::if_active`).
    let mut active = state.active_puuid.lock().map_err(|e| e.to_string())?;
    if refresh_of.is_some() && active.as_deref() != refresh_of {
        // Another player was linked while this one was being refreshed: keep theirs.
        return Ok((player_info, stored_matches));
    }
    *active = Some(player_info.puuid.clone());
    if let Ok(mut guard) = state.cached_rank.lock() {
        *guard = Some(rank_info);
    }
    if let Ok(mut guard) = state.cached_matches.lock() {
        *guard = detailed_list;
    }
    *state.active_player_info.lock().map_err(|e| e.to_string())? = Some(player_info.clone());

    Ok((player_info, stored_matches))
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
