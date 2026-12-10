mod lcu;
mod metatft;
mod tft_log;

use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

static SHARED_METATFT_CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();

use crate::hlog;

pub use lcu::{detect_lcu_current_player, LocalClientPlayer};
pub use metatft::parse_previous_season;
pub use tft_log::{detect_tft_log_lobby_riot_ids, tft_log_left_game_since};

#[cfg(test)]
#[allow(unused_imports)]
use tft_log::parse_tbd_payload_from_text;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LobbyPlayerProfile {
    pub riot_id: String,
    pub game_name: String,
    pub tag_line: String,
    pub is_self: bool,
    pub profile_icon_id: i64,
    pub tier: String,
    pub rank: String,
    pub league_points: i64,
    pub rating_text: String,
    pub rating_numeric: i64,
    pub peak_rating: String,
    pub prev_season_set: String,
    pub prev_season_rank: String,
    pub prev_season_peak: String,
    pub games: i64,
    pub wins: i64,
    pub top4: i64,
    pub win_rate: f64,
    pub top4_rate: f64,
    pub avg_placement: f64,
    pub loaded: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LobbyScoutResult {
    pub in_game: bool,
    pub source: String,
    pub platform: String,
    pub players: Vec<LobbyPlayerProfile>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub(super) struct DetectedPlayer {
    pub(super) 
game_name: String,
    pub(super) tag_line: String,
    pub(super) is_self: bool,
}

#[derive(Debug, Clone)]
struct LobbyCache {
    key: String,
    fetched_at: Instant,
    result: LobbyScoutResult,
}

static LOBBY_CACHE: Mutex<Option<LobbyCache>> = Mutex::new(None);


/// Detect the current lobby players from local sources (`TFT.log`, LCU, Live Client API).
/// Prefers the first source with a full 8-player lobby, otherwise keeps the largest list found.
async fn detect_lobby_players_raw(
    self_riot_id: Option<&str>,
) -> Option<(String, Vec<DetectedPlayer>, Option<String>)> {
    let self_owned = self_riot_id.map(str::to_string);
    let tft_log_res = tokio::task::spawn_blocking(move || {
        tft_log::detect_standalone_tft_log_players(self_owned.as_deref())
    })
    .await
    .ok()
    .flatten();

    let mut best: Option<(String, Vec<DetectedPlayer>, Option<String>)> =
        tft_log_res.map(|(players, plat)| ("tft_log".to_string(), players, plat));

    if best.as_ref().map(|(_, p, _)| p.len() >= 8).unwrap_or(false) {
        return best;
    }

    if let Some((players, plat)) = lcu::detect_lcu_players(self_riot_id).await {
        if best.as_ref().map(|(_, b, _)| players.len() > b.len()).unwrap_or(true) {
            best = Some(("lcu".to_string(), players, plat));
        }
        if best.as_ref().map(|(_, p, _)| p.len() >= 8).unwrap_or(false) {
            return best;
        }
    }

    if let Some((players, plat)) = lcu::detect_live_client_players(self_riot_id).await {
        if best.as_ref().map(|(_, b, _)| players.len() > b.len()).unwrap_or(true) {
            best = Some(("live_client".to_string(), players, plat));
        }
    }

    best
}

/// Lightweight helper for RoundTracker: returns `(lobby_riot_ids, detected_self_riot_id)`
/// using the exact same authoritative multi-source detection as `scout_current_lobby`
/// (`TFT.log` -> LCU `/lol-gameflow/v1/session` -> Live Client Data API).
pub async fn detect_current_lobby_riot_ids(
    self_riot_id: Option<&str>,
) -> (Vec<String>, Option<String>) {
    let Some((_, players, _)) = detect_lobby_players_raw(self_riot_id).await else {
        return (Vec::new(), None);
    };
    let mut detected_self: Option<String> = None;
    let mut ids: Vec<String> = Vec::with_capacity(players.len());
    for p in players {
        let full = if p.tag_line.is_empty() {
            p.game_name
        } else {
            format!("{}#{}", p.game_name, p.tag_line)
        };
        if p.is_self && detected_self.is_none() {
            detected_self = Some(full.clone());
        }
        if !ids.iter().any(|x| x.eq_ignore_ascii_case(&full)) {
            ids.push(full);
        }
    }
    (ids, detected_self)
}

/// and fetch their public profiles concurrently from MetaTFT.
pub async fn scout_current_lobby(
    platform_fallback: &str,
    self_riot_id: Option<&str>,
    force_refresh: bool,
) -> LobbyScoutResult {
    let Some((source, detected, detected_platform)) = detect_lobby_players_raw(self_riot_id).await
    else {
        return LobbyScoutResult {
            in_game: false,
            source: "none".into(),
            platform: platform_fallback.to_uppercase(),
            players: Vec::new(),
            error: None,
        };
    };

    let platform = detected_platform
        .unwrap_or_else(|| platform_fallback.to_lowercase())
        .to_uppercase();

    // Cache key based on sorted participant list + platform
    let mut id_keys: Vec<String> = detected
        .iter()
        .map(|p| format!("{}#{}", p.game_name.to_lowercase(), p.tag_line.to_lowercase()))
        .collect();
    id_keys.sort();
    let cache_key = format!("{}:{}", platform, id_keys.join(","));

    if !force_refresh {
        if let Ok(guard) = LOBBY_CACHE.lock() {
            if let Some(ref cached) = *guard {
                // Keep same-lobby profiles cached for the entire match (45 mins); new matches have a different key.
                if cached.key == cache_key && cached.fetched_at.elapsed() < Duration::from_secs(2700) {
                    return cached.result.clone();
                }
            }
        }
    }

    hlog!(
        "Lobby scout: found {} players via {} on {}",
        detected.len(),
        source,
        platform
    );

    let client = match SHARED_METATFT_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(9))
                .pool_max_idle_per_host(8)
                .user_agent(concat!("HexForge-Companion/", env!("CARGO_PKG_VERSION")))
                .build()
                .ok()
        })
        .clone()
    {
        Some(c) => c,
        None => {
            return LobbyScoutResult {
                in_game: true,
                source,
                platform,
                players: Vec::new(),
                error: Some("Failed to build HTTP client".into()),
            };
        }
    };

    // Fetch all players concurrently
    let mut join_set = tokio::task::JoinSet::new();
    for dp in detected {
        let c = client.clone();
        let p = platform.clone();
        join_set.spawn(async move { metatft::fetch_single_lobby_profile(c, p, dp).await });
    }

    let mut profiles: Vec<LobbyPlayerProfile> = Vec::new();
    while let Some(res) = join_set.join_next().await {
        if let Ok(prof) = res {
            profiles.push(prof);
        }
    }

    // Sort highest rank first; tie-break by Riot ID
    profiles.sort_by(|a, b| {
        b.rating_numeric
            .cmp(&a.rating_numeric)
            .then_with(|| a.riot_id.to_lowercase().cmp(&b.riot_id.to_lowercase()))
    });

    let result = LobbyScoutResult {
        in_game: true,
        source,
        platform,
        players: profiles,
        error: None,
    };

    let any_loaded = result.players.iter().any(|p| p.loaded);
    if any_loaded {
        if let Ok(mut guard) = LOBBY_CACHE.lock() {
            *guard = Some(LobbyCache {
                key: cache_key,
                fetched_at: Instant::now(),
                result: result.clone(),
            });
        }
    }

    result
}


#[cfg(test)]
#[path = "../lobby_tests.rs"]
mod tests;
