//! Full 8-player scoreboard of one match.

use tauri::State;

use super::{
    current_platform, platform_to_region, MatchCompanion, MatchParticipantDetail, MatchScoreboard,
    MatchTrait, MatchUnit,
};
use crate::api::RiotApiClient;
use crate::AppState;

pub(super) fn parse_participant_traits(p: &serde_json::Value) -> Vec<MatchTrait> {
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

pub(super) fn parse_participant_units(p: &serde_json::Value) -> Vec<MatchUnit> {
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
