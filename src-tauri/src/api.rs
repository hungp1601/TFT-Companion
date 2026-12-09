use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::OnceLock;

/// Operational mode for the Riot API client.
#[derive(Debug, Clone, PartialEq)]
pub enum ApiMode {
    /// Read mock JSON files from `src-tauri/mock/` — no network calls.
    Mock,
    /// Direct API calls with `X-Riot-Token` header from env `RGAPI_KEY`.
    Direct { api_key: String, region: String, platform: String },
    /// Route all calls through a proxy backend that holds the Production key.
    Proxy { proxy_base: String },
}

pub const DEFAULT_RIOT_PROXY_URL: &str = "https://hexforge-riot-proxy.hungkb16.workers.dev";

impl ApiMode {
    /// Auto-detect mode from environment:
    /// 1. If `USE_MOCK=true` → Mock
    /// 2. If `RIOT_PROXY_URL` is set → Proxy
    /// 3. If `RGAPI_KEY` is set → Direct
    /// 4. Otherwise → Default Cloudflare Worker Proxy (safe keyless prod fallback)
    pub fn from_env() -> Self {
        if std::env::var("USE_MOCK").unwrap_or_default() == "true" {
            return Self::Mock;
        }
        if let Ok(proxy) = std::env::var("RIOT_PROXY_URL") {
            if !proxy.is_empty() {
                return Self::Proxy { proxy_base: proxy };
            }
        }
        if let Ok(key) = std::env::var("RGAPI_KEY") {
            if !key.is_empty() && key != "your_r...n" {
                let region = std::env::var("RIOT_REGION")
                    .ok()
                    .filter(|r| !r.trim().is_empty() && !r.eq_ignore_ascii_case("auto"))
                    .unwrap_or_else(|| "asia".into());
                let platform = std::env::var("RIOT_PLATFORM")
                    .ok()
                    .filter(|p| !p.trim().is_empty() && !p.eq_ignore_ascii_case("auto"))
                    .unwrap_or_else(|| "vn2".into());
                return Self::Direct { api_key: key, region, platform };
            }
        }
        Self::Proxy {
            proxy_base: DEFAULT_RIOT_PROXY_URL.to_string(),
        }
    }
}

// ── DTOs ──────────────────────────────────────────────────

/// ACCOUNT-V1: Riot ID → PUUID
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct AccountDto {
    pub puuid: String,
    #[serde(alias = "gameName")]
    pub game_name: Option<String>,
    #[serde(alias = "tagLine")]
    pub tag_line: Option<String>,
}

/// ACCOUNT-V1: Active shard (which platform cluster a player is on)
#[allow(dead_code)]
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ActiveShardDto {
    pub puuid: Option<String>,
    pub game: Option<String>,
    #[serde(alias = "activeShard")]
    pub active_shard: Option<String>,
}

/// ACCOUNT-V1: Active region mapping
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct RegionDto {
    pub puuid: Option<String>,
    pub game: Option<String>,
    pub region: Option<String>,
}

/// TFT-SUMMONER-V1: PUUID → platform summoner
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct SummonerDto {
    pub id: Option<String>,
    #[serde(alias = "accountId")]
    pub account_id: Option<String>,
    pub puuid: Option<String>,
    #[serde(alias = "summonerLevel")]
    pub summoner_level: Option<i64>,
    #[serde(alias = "profileIconId")]
    pub profile_icon_id: Option<i64>,
}

/// TFT-MATCH-V1: Full match detail
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct MatchDto {
    pub metadata: Option<serde_json::Value>,
    pub info: Option<serde_json::Value>,
}

/// Extracted participant info from a match (for DB ingestion).
#[derive(Debug, Default, Clone)]
pub struct ParticipantInfo {
    pub puuid: String,
    pub placement: i64,
    pub gold_left: i64,
    pub last_round: i64,
    pub level: i64,
    pub total_damage: i64,
}

/// TFT-LEAGUE-V1: Ranked league entry
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LeagueEntryDto {
    #[serde(alias = "leagueId")]
    pub league_id: Option<String>,
    #[serde(alias = "summonerId")]
    pub summoner_id: Option<String>,
    pub puuid: Option<String>,
    #[serde(alias = "queueType")]
    pub queue_type: Option<String>,       // "RANKED_TFT", "RANKED_TFT_TURBO", etc.
    pub tier: Option<String>,             // "IRON", "BRONZE", ..., "CHALLENGER"
    pub rank: Option<String>,             // "I", "II", "III", "IV"
    #[serde(alias = "leaguePoints")]
    pub league_points: Option<i64>,
    pub wins: Option<i64>,
    pub losses: Option<i64>,
    pub veteran: Option<bool>,
    pub inactive: Option<bool>,
    #[serde(alias = "freshBlood")]
    pub fresh_blood: Option<bool>,
    #[serde(alias = "hotStreak")]
    pub hot_streak: Option<bool>,
    #[serde(alias = "miniSeries")]
    pub mini_series: Option<serde_json::Value>,
}

/// TFT-LEAGUE-V1: Challenger/Grandmaster/Master league DTO
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LeagueListDto {
    #[serde(alias = "leagueId")]
    pub league_id: Option<String>,
    pub tier: Option<String>,
    pub queue: Option<String>,
    pub name: Option<String>,
    pub entries: Option<Vec<LeagueEntryDto>>,
}

/// TFT-LEAGUE-V1: Rated ladder entry (for rated-ladders endpoint)
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RatedLadderEntryDto {
    pub puuid: Option<String>,
    #[serde(alias = "summonerId")]
    pub summoner_id: Option<String>,
    #[serde(alias = "ratedRating")]
    pub rated_rating: Option<f64>,
    pub wins: Option<i64>,
    pub losses: Option<i64>,
    #[serde(alias = "previousUpdateTime")]
    pub previous_update_time: Option<String>,
}

/// TFT-SPECTATOR-V5: Active game info (minimal — no opponent data for compliance).
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ActiveGameDto {
    #[serde(alias = "gameId")]
    pub game_id: Option<i64>,
    #[serde(alias = "gameType")]
    pub game_type: Option<String>,
    #[serde(alias = "gameStartTime")]
    pub game_start_time: Option<i64>,
    #[serde(alias = "mapId")]
    pub map_id: Option<i64>,
    #[serde(alias = "gameLength")]
    pub game_length: Option<i64>,
    /// Participants list — we only extract our own PUUID for "in game" check.
    /// Opponent data is NEVER displayed in the UI.
    pub participants: Option<Vec<ActiveGameParticipant>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ActiveGameParticipant {
    pub puuid: Option<String>,
    #[serde(alias = "summonerId")]
    pub summoner_id: Option<String>,
    #[serde(alias = "teamId")]
    pub team_id: Option<i64>,
    /// Companion info — allowed because it's cosmetic, not strategic.
    pub companion: Option<serde_json::Value>,
}

/// TFT-STATUS-V1: Platform status
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PlatformStatusDto {
    pub id: Option<String>,
    pub name: Option<String>,
    pub locales: Option<Vec<String>>,
    pub maintenances: Option<Vec<serde_json::Value>>,
    pub incidents: Option<Vec<serde_json::Value>>,
}

// ── Mock helpers ──────────────────────────────────────────

static MOCK_DIR: OnceLock<PathBuf> = OnceLock::new();

fn mock_path() -> &'static PathBuf {
    MOCK_DIR.get_or_init(|| {
        // Only check paths relative to project structure (dev builds).
        // For distributed .exe, embedded fallback via include_str!() is used.
        let candidates = [
            PathBuf::from("src-tauri/mock"),
            PathBuf::from("../src-tauri/mock"),
        ];
        // Also try relative to the Cargo workspace (debug builds)
        if let Some(manifest_dir) = std::env::var_os("CARGO_MANIFEST_DIR") {
            let cargo_mock = PathBuf::from(&manifest_dir).join("mock");
            if cargo_mock.exists() {
                return cargo_mock;
            }
        }
        candidates.iter().find(|p| p.exists()).cloned().unwrap_or_else(|| candidates[0].clone())
    })
}

fn read_mock_json<T: serde::de::DeserializeOwned>(filename: &str) -> Result<T, Box<dyn std::error::Error>> {
    let path = mock_path().join(filename);

    // Try file system first (for dev / local builds)
    if let Ok(content) = std::fs::read_to_string(&path) {
        return Ok(serde_json::from_str(&content)?);
    }

    // Fallback: all mock files embedded at compile time via include_str!
    let embedded = match filename {
        "account.json" => Some(include_str!("../mock/account.json")),
        "summoner.json" => Some(include_str!("../mock/summoner.json")),
        "active_shard.json" => Some(include_str!("../mock/active_shard.json")),
        "region.json" => Some(include_str!("../mock/region.json")),
        "match_ids.json" => Some(include_str!("../mock/match_ids.json")),
        "match_detail_1.json" => Some(include_str!("../mock/match_detail_1.json")),
        "match_detail_2.json" => Some(include_str!("../mock/match_detail_2.json")),
        "league_entries.json" => Some(include_str!("../mock/league_entries.json")),
        "challenger_league.json" => Some(include_str!("../mock/challenger_league.json")),
        "grandmaster_league.json" => Some(include_str!("../mock/grandmaster_league.json")),
        "master_league.json" => Some(include_str!("../mock/master_league.json")),
        "league_entries_tier.json" => Some(include_str!("../mock/league_entries_tier.json")),
        "rated_ladder_top.json" => Some(include_str!("../mock/rated_ladder_top.json")),
        "active_game.json" => Some(include_str!("../mock/active_game.json")),
        "platform_status.json" => Some(include_str!("../mock/platform_status.json")),
        _ => None,
    };

    match embedded {
        Some(json) => Ok(serde_json::from_str(json)?),
        None => Err(format!("Mock file '{}' not found on disk and no embedded fallback", filename).into()),
    }
}

/// Helper: build platform-specific base URL for Direct mode (tft prefix).
fn direct_url(platform: &str, path: &str) -> String {
    format!("https://{platform}.api.riotgames.com/tft{path}", platform = platform)
}

/// Helper: build platform-specific base URL for Direct mode (lol prefix).
fn direct_lol_url(platform: &str, path: &str) -> String {
    format!("https://{platform}.api.riotgames.com/lol{path}", platform = platform)
}

/// Helper: build regional base URL for Direct mode.
fn region_url(region: &str, path: &str) -> String {
    format!("https://{region}.api.riotgames.com{path}", region = region)
}

/// Map any TFT platform ID (`vn2`, `kr`, `na1`, `euw1`, etc.) to its `TFT-MATCH-V1` regional host.
pub fn platform_to_match_region(platform: &str) -> &'static str {
    match platform.to_ascii_lowercase().as_str() {
        "br1" | "la1" | "la2" | "na1" => "americas",
        "eun1" | "euw1" | "me1" | "ru" | "tr1" => "europe",
        "jp1" | "kr" => "asia",
        "oc1" | "ph2" | "sg2" | "th2" | "tw2" | "vn2" => "sea",
        _ => "asia",
    }
}

/// Map any TFT platform ID to its `ACCOUNT-V1` regional host (`americas`, `europe`, or `asia`).
pub fn platform_to_account_region(platform: &str) -> &'static str {
    match platform.to_ascii_lowercase().as_str() {
        "br1" | "la1" | "la2" | "na1" => "americas",
        "eun1" | "euw1" | "me1" | "ru" | "tr1" => "europe",
        _ => "asia",
    }
}

// ── API Client ────────────────────────────────────────────

static SHARED_HTTP_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();

fn shared_http_client() -> reqwest::Client {
    SHARED_HTTP_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent("HexForge-Companion/1.0.13")
                .timeout(std::time::Duration::from_secs(12))
                .pool_max_idle_per_host(6)
                .build()
                .expect("valid reqwest client")
        })
        .clone()
}

#[derive(Clone)]
pub struct RiotApiClient {
    client: reqwest::Client,
    mode: ApiMode,
}

impl RiotApiClient {
    pub fn new(mode: ApiMode) -> Self {
        Self {
            client: shared_http_client(),
            mode,
        }
    }

    async fn decode_json_checked<T: serde::de::DeserializeOwned>(
        resp: reqwest::Response,
    ) -> Result<T, Box<dyn std::error::Error>> {
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("HTTP {}: {}", status.as_u16(), body).into());
        }
        Ok(resp.json::<T>().await?)
    }

    async fn send_get(
        &self,
        url: &str,
        api_key: Option<&str>,
        proxy_target: Option<&str>,
    ) -> Result<reqwest::Response, Box<dyn std::error::Error>> {
        let mut req = self.client.get(url);
        if let Some(key) = api_key {
            req = req.header("X-Riot-Token", key);
        }
        if let Some(target) = proxy_target {
            req = req.header("X-Riot-Target", target);
        }
        Ok(req.send().await?)
    }

    /// Unified GET → JSON helper across Mock, Direct, and Proxy modes.
    async fn get_json<T: serde::de::DeserializeOwned>(
        &self,
        mock_file: &str,
        direct_url: String,
        proxy_path: String,
    ) -> Result<T, Box<dyn std::error::Error>> {
        match &self.mode {
            ApiMode::Mock => read_mock_json(mock_file),
            ApiMode::Direct { api_key, .. } => {
                let resp = self.send_get(&direct_url, Some(api_key), None).await?;
                Self::decode_json_checked::<T>(resp).await
            }
            ApiMode::Proxy { proxy_base } => {
                let base = proxy_base.trim_end_matches('/');
                let url = format!("{}/api/riot/v1{}", base, proxy_path);
                let resp = self.send_get(&url, None, Some(&direct_url)).await?;
                Self::decode_json_checked::<T>(resp).await
            }
        }
    }

    /// Unified GET → Option<JSON> helper where HTTP 404 maps to `Ok(None)`.
    async fn get_json_opt<T: serde::de::DeserializeOwned>(
        &self,
        mock_file: &str,
        direct_url: String,
        proxy_path: String,
    ) -> Result<Option<T>, Box<dyn std::error::Error>> {
        match &self.mode {
            ApiMode::Mock => Ok(Some(read_mock_json::<T>(mock_file)?)),
            ApiMode::Direct { api_key, .. } => {
                let resp = self.send_get(&direct_url, Some(api_key), None).await?;
                if resp.status() == reqwest::StatusCode::NOT_FOUND {
                    return Ok(None);
                }
                Ok(Some(Self::decode_json_checked::<T>(resp).await?))
            }
            ApiMode::Proxy { proxy_base } => {
                let base = proxy_base.trim_end_matches('/');
                let url = format!("{}/api/riot/v1{}", base, proxy_path);
                let resp = self.send_get(&url, None, Some(&direct_url)).await?;
                if resp.status() == reqwest::StatusCode::NOT_FOUND {
                    return Ok(None);
                }
                Ok(Some(Self::decode_json_checked::<T>(resp).await?))
            }
        }
    }

    /// ── ACCOUNT-V1 ────────────────────────────────────────

    /// Riot ID → encrypted PUUID
    #[allow(dead_code)]
    pub async fn resolve_puuid(
        &self,
        game_name: &str,
        tag_line: &str,
    ) -> Result<AccountDto, Box<dyn std::error::Error>> {
        let region = match &self.mode {
            ApiMode::Direct { region, .. } => region.as_str(),
            _ => "asia",
        };
        self.resolve_puuid_with_region(game_name, tag_line, region).await
    }

    /// Resolve PUUID using an explicit region (overrides the mode's default region).
    /// Use this when the correct region differs from the mode's default (e.g. SG2→sea).
    pub async fn resolve_puuid_with_region(
        &self,
        game_name: &str,
        tag_line: &str,
        region: &str,
    ) -> Result<AccountDto, Box<dyn std::error::Error>> {
        let path = format!(
            "/riot/account/v1/accounts/by-riot-id/{}/{}",
            crate::commands::url_encode_segment(game_name),
            crate::commands::url_encode_segment(tag_line)
        );
        self.get_json("account.json", region_url(region, &path), path).await
    }

    /// PUUID → account info
    #[allow(dead_code)]
    pub async fn get_account_by_puuid(
        &self,
        puuid: &str,
        region: &str,
    ) -> Result<AccountDto, Box<dyn std::error::Error>> {
        let path = format!("/riot/account/v1/accounts/by-puuid/{}", puuid);
        self.get_json("account.json", region_url(region, &path), path).await
    }

    /// Get active shard for a player in a given game (e.g. "tft")
    #[allow(dead_code)]
    pub async fn get_active_shard(
        &self,
        game: &str,
        puuid: &str,
        region: &str,
    ) -> Result<ActiveShardDto, Box<dyn std::error::Error>> {
        let path = format!("/riot/account/v1/active-shards/by-game/{}/by-puuid/{}", game, puuid);
        self.get_json("active_shard.json", region_url(region, &path), path).await
    }

    /// Get active region for a player in a given game (e.g. "tft")
    pub async fn get_region_by_puuid(
        &self,
        game: &str,
        puuid: &str,
        region: &str,
    ) -> Result<RegionDto, Box<dyn std::error::Error>> {
        let path = format!("/riot/account/v1/region/by-game/{}/by-puuid/{}", game, puuid);
        self.get_json("region.json", region_url(region, &path), path).await
    }

    /// ── TFT-SUMMONER-V1 ───────────────────────────────────

    /// PUUID → platform summoner credentials
    pub async fn resolve_summoner(
        &self,
        platform: &str,
        puuid: &str,
    ) -> Result<SummonerDto, Box<dyn std::error::Error>> {
        let d_url = direct_url(platform, &format!("/summoner/v1/summoners/by-puuid/{}", puuid));
        let p_path = format!("/tft/summoner/v1/summoners/by-puuid/{}/{}", platform, puuid);
        self.get_json("summoner.json", d_url, p_path).await
    }

    /// ── TFT-MATCH-V1 ──────────────────────────────────────

    /// Fetch match IDs for a player.
    pub async fn get_match_ids(
        &self,
        puuid: &str,
        region: &str,
        count: i64,
    ) -> Result<Vec<String>, Box<dyn std::error::Error>> {
        let path = format!("/tft/match/v1/matches/by-puuid/{}/ids?count={}", puuid, count);
        self.get_json("match_ids.json", region_url(region, &path), path).await
    }

    /// Fetch a single match by ID.
    pub async fn get_match_detail(
        &self,
        match_id: &str,
        region: &str,
    ) -> Result<MatchDto, Box<dyn std::error::Error>> {
        if matches!(self.mode, ApiMode::Mock) {
            for fname in &["match_detail_1.json", "match_detail_2.json"] {
                if let Ok(dto) = read_mock_json::<MatchDto>(fname) {
                    return Ok(dto);
                }
            }
            return Err("No mock match detail files found".into());
        }
        let path = format!("/tft/match/v1/matches/{}", match_id);
        self.get_json("match_detail_1.json", region_url(region, &path), path).await
    }

    /// Parse match detail to extract participant placements for DB ingestion.
    pub fn parse_participants(dto: &MatchDto, puuid: &str) -> Vec<ParticipantInfo> {
        let info = dto.info.as_ref();
        let participants = info.and_then(|i| i.get("participants"));
        let arr = participants.and_then(|p| p.as_array());
        if let Some(arr) = arr {
            arr.iter().filter_map(|p| {
                let ppuuid = p.get("puuid")?.as_str()?;
                if ppuuid == puuid {
                    Some(ParticipantInfo {
                        puuid: ppuuid.to_string(),
                        placement: p.get("placement")?.as_i64().unwrap_or(8),
                        gold_left: p.get("gold_left")?.as_i64().unwrap_or(0),
                        last_round: p.get("last_round")?.as_i64().unwrap_or(0),
                        level: p.get("level")?.as_i64().unwrap_or(1),
                        total_damage: p.get("total_damage_to_players")?.as_i64().unwrap_or(0),
                    })
                } else {
                    None
                }
            }).collect()
        } else {
            vec![]
        }
    }

    /// ── TFT-LEAGUE-V1 ─────────────────────────────────────

    /// Get ranked league entries for a player by PUUID.
    /// This replaces the old `entries/by-summoner/{id}` endpoint (now removed by Riot).
    pub async fn get_league_entries_by_puuid(
        &self,
        platform: &str,
        puuid: &str,
    ) -> Result<Vec<LeagueEntryDto>, Box<dyn std::error::Error>> {
        let sub = format!("/league/v1/by-puuid/{}", puuid);
        self.get_json("league_entries.json", direct_url(platform, &sub), format!("/tft{}", sub)).await
    }

    /// Get the challenger league.
    pub async fn get_challenger_league(
        &self,
        platform: &str,
    ) -> Result<LeagueListDto, Box<dyn std::error::Error>> {
        let sub = "/league/v1/challenger";
        self.get_json("challenger_league.json", direct_url(platform, sub), format!("/tft{}", sub)).await
    }

    /// Get the grandmaster league.
    pub async fn get_grandmaster_league(
        &self,
        platform: &str,
    ) -> Result<LeagueListDto, Box<dyn std::error::Error>> {
        let sub = "/league/v1/grandmaster";
        self.get_json("grandmaster_league.json", direct_url(platform, sub), format!("/tft{}", sub)).await
    }

    /// Get the master league.
    pub async fn get_master_league(
        &self,
        platform: &str,
    ) -> Result<LeagueListDto, Box<dyn std::error::Error>> {
        let sub = "/league/v1/master";
        self.get_json("master_league.json", direct_url(platform, sub), format!("/tft{}", sub)).await
    }

    /// Get all league entries for a tier/division (e.g. "DIAMOND", "II").
    pub async fn get_league_entries_by_tier(
        &self,
        platform: &str,
        tier: &str,
        division: &str,
    ) -> Result<Vec<LeagueEntryDto>, Box<dyn std::error::Error>> {
        let sub = format!("/league/v1/entries/{}/{}", tier, division);
        self.get_json("league_entries_tier.json", direct_url(platform, &sub), format!("/tft{}", sub)).await
    }

    /// Get the top rated ladder for a given queue (e.g. "RANKED_TFT_TURBO").
    pub async fn get_rated_ladder_top(
        &self,
        platform: &str,
        queue: &str,
    ) -> Result<Vec<RatedLadderEntryDto>, Box<dyn std::error::Error>> {
        let sub = format!("/league/v1/rated-ladders/{}/top", queue);
        self.get_json("rated_ladder_top.json", direct_url(platform, &sub), format!("/tft{}", sub)).await
    }

    /// ── TFT-SPECTATOR-V5 ──────────────────────────────────

    /// Check if a player is currently in an active game.
    /// Returns `None` if the player is not in a game (HTTP 404 from Riot).
    /// This is a compliance-safe check — opponent data is NEVER exposed.
    /// NOTE: The actual API path is under `/lol/spectator/tft/v5/`, not `/tft/spectator/v5/`.
    pub async fn get_active_game(
        &self,
        platform: &str,
        puuid: &str,
    ) -> Result<Option<ActiveGameDto>, Box<dyn std::error::Error>> {
        let sub = format!("/spectator/tft/v5/active-games/by-puuid/{}", puuid);
        self.get_json_opt("active_game.json", direct_lol_url(platform, &sub), format!("/lol{}", sub)).await
    }

    /// ── TFT-STATUS-V1 ─────────────────────────────────────

    /// Get platform status (maintenances, incidents).
    pub async fn get_platform_status(
        &self,
        platform: &str,
    ) -> Result<PlatformStatusDto, Box<dyn std::error::Error>> {
        let sub = "/status/v1/platform-data";
        self.get_json("platform_status.json", direct_url(platform, sub), format!("/tft{}", sub)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_auto_detect_mock() {
        std::env::set_var("USE_MOCK", "true");
        assert_eq!(ApiMode::from_env(), ApiMode::Mock);
    }

    #[test]
    fn test_auto_detect_direct() {
        std::env::set_var("USE_MOCK", "");
        std::env::set_var("RGAPI_KEY", "RGAPI-test-key-12345");
        std::env::set_var("RIOT_REGION", "asia");
        std::env::set_var("RIOT_PLATFORM", "kr");
        if let ApiMode::Direct { api_key, region, platform } = ApiMode::from_env() {
            assert_eq!(api_key, "RGAPI-test-key-12345");
            assert_eq!(region, "asia");
            assert_eq!(platform, "kr");
        } else {
            panic!("Expected Direct mode");
        }
    }
}