mod ladder;
mod matches;
mod metatft_profile;
mod overlay_ctrl;
mod profile;
mod replays;
mod scoreboard;
mod tools;

use serde::{Deserialize, Serialize};
use std::sync::OnceLock;
use tauri::State;
use crate::AppState;

static SHARED_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
pub(super) const FOLLOWED_PROFILE_KEY: &str = "followed_profile";

pub use ladder::*;
pub use matches::*;
pub use overlay_ctrl::*;
pub use profile::*;
pub use replays::*;
pub use scoreboard::*;
pub use tools::*;

pub(super) fn shared_http_client() -> &'static reqwest::Client {
    SHARED_HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .pool_max_idle_per_host(6)
            .user_agent(format!("HexForge-Companion/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("build shared HTTP client")
    })
}


/// Map a platform routing value to its TFT-MATCH-V1 regional host.
pub(super) fn platform_to_region(platform: &str) -> &'static str {
    crate::api::platform_to_match_region(platform)
}

/// Map a platform routing value to its Riot ACCOUNT-V1 regional host.
pub(super) fn platform_to_account_region(platform: &str) -> &'static str {
    crate::api::platform_to_account_region(platform)
}

pub(super) fn current_platform(state: &State<'_, AppState>) -> String {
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


/// Convert TFT (tier, division, LP) into the MetaTFT numeric rating scale where Master 0 LP = 2800.
pub(super) fn tier_rank_to_numeric(tier: &str, rank: &str, lp: i64) -> i64 {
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

