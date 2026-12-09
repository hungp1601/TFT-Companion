use base64::Engine;
use serde::{Deserialize, Serialize};
use std::io::{Read, Seek, SeekFrom};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

static SHARED_LOCAL_CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
static SHARED_METATFT_CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();

use crate::commands::{parse_rating_text, url_encode_segment};
use crate::hlog;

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
struct DetectedPlayer {
    game_name: String,
    tag_line: String,
    is_self: bool,
}

#[derive(Debug, Clone)]
struct LobbyCache {
    key: String,
    fetched_at: Instant,
    result: LobbyScoutResult,
}

static LOBBY_CACHE: Mutex<Option<LobbyCache>> = Mutex::new(None);

/// Extract previous season rank from MetaTFT's `rating_history` object.
/// Keys look like `"TFTSet18"`, `"TFTSet17"`, `"TFTSet9_2"`.
/// Returns `(set_label, end_rank, peak_rank)` e.g. `("Set 18", "GRANDMASTER I 581 LP", "CHALLENGER I 1852 LP")`.
pub fn parse_previous_season(root: &serde_json::Value) -> (String, String, String) {
    let Some(rh) = root.get("rating_history").and_then(|v| v.as_object()) else {
        return (String::new(), String::new(), String::new());
    };

    let current_set = root
        .get("matches")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|m| m.get("tft_set"))
        .and_then(|v| v.as_str())
        .unwrap_or("");

    let mut best: Option<(f64, String, String, String)> = None;

    for (set_key, queues) in rh {
        if !current_set.is_empty() && set_key.eq_ignore_ascii_case(current_set) {
            continue;
        }
        // Parse numeric version from keys like "TFTSet18" or "TFTSet9_2"
        let stripped = set_key.trim_start_matches("TFTSet");
        let parts: Vec<&str> = stripped.split('_').collect();
        let major: f64 = match parts.first().and_then(|s| s.parse::<f64>().ok()) {
            Some(n) => n,
            None => continue,
        };
        let minor: f64 = parts
            .get(1)
            .and_then(|s| s.parse::<f64>().ok())
            .unwrap_or(0.0);
        let version_score = major + minor * 0.1;

        let Some(entry) = queues.get("1100").or_else(|| queues.get("1160")) else {
            continue;
        };
        let rating_text = entry
            .get("rating_text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let peak_rating = entry
            .get("peak_rating")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();

        if rating_text.is_empty() && peak_rating.is_empty() {
            continue;
        }

        let label = if minor > 0.0 {
            format!("Set {}.{}", major as i64, minor as i64)
        } else {
            format!("Set {}", major as i64)
        };

        if best.as_ref().map_or(true, |(score, _, _, _)| version_score > *score) {
            best = Some((version_score, label, rating_text, peak_rating));
        }
    }

    match best {
        Some((_, label, rating, peak)) => (label, rating, peak),
        None => (String::new(), String::new(), String::new()),
    }
}

/// Return a shared HTTP client that accepts Riot's local self-signed TLS certs.
fn local_riot_client(_timeout_secs: u64) -> Result<reqwest::Client, String> {
    SHARED_LOCAL_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                .timeout(Duration::from_secs(2))
                .pool_max_idle_per_host(4)
                .build()
                .ok()
        })
        .clone()
        .ok_or_else(|| "Failed to initialize local Riot HTTP client".to_string())
}

/// Try Riot's Live Client Data API (port 2999) when a TFT game is actively loaded.
async fn detect_live_client_players(
    self_riot_id: Option<&str>,
) -> Option<(Vec<DetectedPlayer>, Option<String>)> {
    let client = local_riot_client(2).ok()?;
    let resp = client
        .get("https://127.0.0.1:2999/liveclientdata/playerlist")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let list: serde_json::Value = resp.json().await.ok()?;
    let arr = list.as_array()?;
    if arr.is_empty() {
        return None;
    }

    // Try to get active player's Riot ID from local API
    let active_name: Option<String> = match client
        .get("https://127.0.0.1:2999/liveclientdata/activeplayername")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r.json::<String>().await.ok(),
        _ => None,
    };

    let mut players = Vec::new();
    for item in arr {
        let mut game_name = item
            .get("riotIdGameName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let mut tag_line = item
            .get("riotIdTagLine")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();

        if game_name.is_empty() {
            if let Some(rid) = item
                .get("riotId")
                .or_else(|| item.get("summonerName"))
                .and_then(|v| v.as_str())
            {
                if let Some((n, t)) = rid.split_once('#') {
                    game_name = n.trim().to_string();
                    tag_line = t.trim().to_string();
                } else {
                    game_name = rid.trim().to_string();
                }
            }
        }

        if game_name.is_empty() {
            continue;
        }

        let full_id = if tag_line.is_empty() {
            game_name.clone()
        } else {
            format!("{}#{}", game_name, tag_line)
        };

        let is_self = active_name
            .as_deref()
            .map(|a| a.eq_ignore_ascii_case(&full_id) || a.eq_ignore_ascii_case(&game_name))
            .unwrap_or(false)
            || self_riot_id
                .map(|s| s.eq_ignore_ascii_case(&full_id))
                .unwrap_or(false);

        players.push(DetectedPlayer {
            game_name,
            tag_line,
            is_self,
        });
    }

    if players.is_empty() {
        None
    } else {
        Some((players, None))
    }
}

/// Find LCU port and auth token from lockfile or running LeagueClientUx process.
fn find_lcu_credentials() -> Option<(u16, String)> {
    // 1. Check standard lockfile paths
    let mut candidate_paths: Vec<std::path::PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        candidate_paths.push(std::path::PathBuf::from(
            "/Applications/League of Legends.app/Contents/LoL/lockfile",
        ));
        if let Some(home) = dirs::home_dir() {
            candidate_paths.push(
                home.join("Applications/League of Legends.app/Contents/LoL/lockfile"),
            );
        }
    }
    #[cfg(target_os = "windows")]
    {
        candidate_paths.push(std::path::PathBuf::from(
            "C:\\Riot Games\\League of Legends\\lockfile",
        ));
        candidate_paths.push(std::path::PathBuf::from(
            "D:\\Riot Games\\League of Legends\\lockfile",
        ));
    }

    for path in candidate_paths {
        if let Ok(content) = std::fs::read_to_string(&path) {
            // Format: LeagueClient:PID:PORT:PASSWORD:PROTOCOL
            let parts: Vec<&str> = content.trim().split(':').collect();
            if parts.len() >= 4 {
                if let Ok(port) = parts[2].parse::<u16>() {
                    return Some((port, parts[3].to_string()));
                }
            }
        }
    }

    // 2. Fallback: inspect LeagueClientUx process command line via sysinfo
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    for proc in sys.processes().values() {
        let name = proc.name().to_string_lossy();
        if !name.contains("LeagueClientUx") {
            continue;
        }
        let mut port: Option<u16> = None;
        let mut token: Option<String> = None;
        for arg in proc.cmd() {
            let s = arg.to_string_lossy();
            if let Some(p) = s.strip_prefix("--app-port=") {
                port = p.trim_matches('"').parse::<u16>().ok();
            } else if let Some(t) = s.strip_prefix("--remoting-auth-token=") {
                token = Some(t.trim_matches('"').to_string());
            }
        }
        if let (Some(p), Some(t)) = (port, token) {
            return Some((p, t));
        }
    }

    None
}

/// Currently logged-in player detected from the local LoL/TFT client (LCU).
#[derive(Debug, Clone, Serialize)]
pub struct LocalClientPlayer {
    pub game_name: String,
    pub tag_line: String,
    pub platform: Option<String>,
    pub puuid: Option<String>,
}

async fn fetch_lcu_current_player(
    client: &reqwest::Client,
    port: u16,
    auth: &str,
) -> Option<LocalClientPlayer> {
    let me_url = format!(
        "https://127.0.0.1:{}/lol-summoner/v1/current-summoner",
        port
    );
    let resp = client.get(&me_url).header("Authorization", auth).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let me: serde_json::Value = resp.json().await.ok()?;
    let puuid = me.get("puuid").and_then(|v| v.as_str()).map(String::from);
    let game_name = me.get("gameName").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let tag_line = me.get("tagLine").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if game_name.is_empty() || tag_line.is_empty() {
        return None;
    }

    let mut platform: Option<String> = None;
    let plat_url = format!(
        "https://127.0.0.1:{}/lol-platform-config/v1/namespaces/LoginDataPacket/platformId",
        port
    );
    if let Ok(r) = client.get(&plat_url).header("Authorization", auth).send().await {
        if r.status().is_success() {
            if let Ok(p) = r.json::<String>().await {
                if !p.is_empty() {
                    platform = Some(p.to_lowercase());
                }
            }
        }
    }

    Some(LocalClientPlayer {
        game_name,
        tag_line,
        platform,
        puuid,
    })
}

/// Find Riot Client lockfile port and auth token (works even before launching LoL/TFT).
fn find_riot_client_credentials() -> Option<(u16, String)> {
    let mut candidate_paths: Vec<std::path::PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    if let Some(home) = dirs::home_dir() {
        candidate_paths.push(home.join("Library/Application Support/Riot Games/Riot Client/Config/lockfile"));
    }
    #[cfg(target_os = "windows")]
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        candidate_paths.push(
            std::path::PathBuf::from(local_app_data)
                .join("Riot Games\\Riot Client\\Config\\lockfile"),
        );
    }

    for path in candidate_paths {
        if let Ok(content) = std::fs::read_to_string(&path) {
            let parts: Vec<&str> = content.trim().split(':').collect();
            if parts.len() >= 4 {
                if let Ok(port) = parts[2].parse::<u16>() {
                    return Some((port, parts[3].to_string()));
                }
            }
        }
    }
    None
}

async fn fetch_riot_client_current_player(
    client: &reqwest::Client,
    port: u16,
    auth: &str,
) -> Option<LocalClientPlayer> {
    let mut game_name = String::new();
    let mut tag_line = String::new();
    let mut puuid: Option<String> = None;

    let session_url = format!("https://127.0.0.1:{}/chat/v1/session", port);
    if let Ok(resp) = client.get(&session_url).header("Authorization", auth).send().await {
        if resp.status().is_success() {
            if let Ok(v) = resp.json::<serde_json::Value>().await {
                game_name = v.get("game_name").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                tag_line = v.get("game_tag").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                puuid = v.get("puuid").and_then(|x| x.as_str()).map(String::from);
            }
        }
    }

    if game_name.is_empty() || tag_line.is_empty() {
        let alias_url = format!("https://127.0.0.1:{}/player-account/aliases/v1/active", port);
        if let Ok(resp) = client.get(&alias_url).header("Authorization", auth).send().await {
            if resp.status().is_success() {
                if let Ok(v) = resp.json::<serde_json::Value>().await {
                    game_name = v.get("game_name").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                    tag_line = v.get("tag_line").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                }
            }
        }
    }

    if game_name.is_empty() || tag_line.is_empty() {
        return None;
    }

    let mut platform: Option<String> = None;
    let region_url = format!("https://127.0.0.1:{}/riotclient/region-locale", port);
    if let Ok(resp) = client.get(&region_url).header("Authorization", auth).send().await {
        if resp.status().is_success() {
            if let Ok(v) = resp.json::<serde_json::Value>().await {
                if let Some(reg) = v.get("region").and_then(|x| x.as_str()) {
                    if !reg.trim().is_empty() {
                        platform = Some(reg.trim().to_lowercase());
                    }
                }
            }
        }
    }

    Some(LocalClientPlayer {
        game_name,
        tag_line,
        platform,
        puuid,
    })
}

/// Detect the currently logged-in player from the local LoL/TFT client (LCU)
/// or fallback to the Riot Client lockfile when the game hasn't been launched yet.
pub async fn detect_lcu_current_player() -> Option<LocalClientPlayer> {
    let client = local_riot_client(2).ok()?;
    if let Some((port, token)) = find_lcu_credentials() {
        let auth = format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(format!("riot:{}", token))
        );
        if let Some(player) = fetch_lcu_current_player(&client, port, &auth).await {
            return Some(player);
        }
    }
    if let Some((port, token)) = find_riot_client_credentials() {
        let auth = format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(format!("riot:{}", token))
        );
        if let Some(player) = fetch_riot_client_current_player(&client, port, &auth).await {
            return Some(player);
        }
    }
    None
}

/// Try LCU `/lol-gameflow/v1/session` (works from loading screen through entire match).
async fn detect_lcu_players(
    self_riot_id: Option<&str>,
) -> Option<(Vec<DetectedPlayer>, Option<String>)> {
    let (port, token) = find_lcu_credentials()?;
    let client = local_riot_client(2).ok()?;
    let auth = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("riot:{}", token))
    );

    let session_url = format!("https://127.0.0.1:{}/lol-gameflow/v1/session", port);
    let resp = client
        .get(&session_url)
        .header("Authorization", &auth)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let session: serde_json::Value = resp.json().await.ok()?;
    let phase = session.get("phase").and_then(|v| v.as_str()).unwrap_or("");
    if !matches!(
        phase,
        "InProgress" | "GameStart" | "Reconnect" | "WaitingForStats" | "PreEndOfGame"
    ) {
        return None;
    }

    // Current summoner & platform from LCU to reliably identify self
    let local_me = fetch_lcu_current_player(&client, port, &auth).await;
    let lcu_self_puuid = local_me.as_ref().and_then(|m| m.puuid.clone());
    let lcu_self_riot_id = local_me
        .as_ref()
        .map(|m| format!("{}#{}", m.game_name, m.tag_line));
    let detected_platform = local_me.and_then(|m| m.platform);

    let mut players = Vec::new();
    for team_key in ["/gameData/teamOne", "/gameData/teamTwo"] {
        let Some(arr) = session.pointer(team_key).and_then(|v| v.as_array()) else {
            continue;
        };
        for member in arr {
            let mut game_name = member
                .get("riotIdGameName")
                .or_else(|| member.get("gameName"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let mut tag_line = member
                .get("riotIdTagLine")
                .or_else(|| member.get("tagLine"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();

            if game_name.is_empty() {
                if let Some(rid) = member
                    .get("riotId")
                    .or_else(|| member.get("summonerName"))
                    .and_then(|v| v.as_str())
                {
                    if let Some((n, t)) = rid.split_once('#') {
                        game_name = n.trim().to_string();
                        tag_line = t.trim().to_string();
                    } else {
                        game_name = rid.trim().to_string();
                    }
                }
            }
            let member_puuid = member.get("puuid").and_then(|v| v.as_str());

            // In TFT LCU sessions, teamOne often provides `puuid` without `riotIdTagLine`.
            // Resolve missing gameName / tagLine directly from local LCU summoner endpoint.
            if (game_name.is_empty() || tag_line.is_empty()) && member_puuid.is_some() {
                let puuid_str = member_puuid.unwrap();
                let sum_url = format!(
                    "https://127.0.0.1:{}/lol-summoner/v2/summoners/puuid/{}",
                    port, puuid_str
                );
                if let Ok(r) = client.get(&sum_url).header("Authorization", &auth).send().await {
                    if r.status().is_success() {
                        if let Ok(s) = r.json::<serde_json::Value>().await {
                            let gn = s.get("gameName").and_then(|v| v.as_str()).unwrap_or("").trim();
                            let tl = s.get("tagLine").and_then(|v| v.as_str()).unwrap_or("").trim();
                            if !gn.is_empty() {
                                game_name = gn.to_string();
                            }
                            if !tl.is_empty() {
                                tag_line = tl.to_string();
                            }
                        }
                    }
                }
            }

            if game_name.is_empty() {
                continue;
            }

            let full_id = if tag_line.is_empty() {
                game_name.clone()
            } else {
                format!("{}#{}", game_name, tag_line)
            };

            let already_exists = players.iter().any(|p: &DetectedPlayer| {
                p.game_name.eq_ignore_ascii_case(&game_name)
                    && p.tag_line.eq_ignore_ascii_case(&tag_line)
            });
            if already_exists {
                continue;
            }
            let is_self = lcu_self_puuid
                .as_deref()
                .zip(member_puuid)
                .map(|(a, b)| a == b)
                .unwrap_or(false)
                || lcu_self_riot_id
                    .as_deref()
                    .map(|s| s.eq_ignore_ascii_case(&full_id))
                    .unwrap_or(false)
                || self_riot_id
                    .map(|s| s.eq_ignore_ascii_case(&full_id))
                    .unwrap_or(false);

            players.push(DetectedPlayer {
                game_name,
                tag_line,
                is_self,
            });
        }
    }

    if players.is_empty() {
        None
    } else {
        Some((players, detected_platform))
    }
}

/// Fetch one player's public TFT profile from MetaTFT (current rank, winrate, top4%, prev season).
async fn fetch_single_lobby_profile(
    client: reqwest::Client,
    platform: String,
    dp: DetectedPlayer,
) -> LobbyPlayerProfile {
    let riot_id = if dp.tag_line.is_empty() {
        dp.game_name.clone()
    } else {
        format!("{}#{}", dp.game_name, dp.tag_line)
    };

    let mut fallback = LobbyPlayerProfile {
        riot_id: riot_id.clone(),
        game_name: dp.game_name.clone(),
        tag_line: dp.tag_line.clone(),
        is_self: dp.is_self,
        profile_icon_id: 0,
        tier: "UNRANKED".into(),
        rank: String::new(),
        league_points: 0,
        rating_text: "Unranked".into(),
        rating_numeric: 0,
        peak_rating: String::new(),
        prev_season_set: String::new(),
        prev_season_rank: String::new(),
        prev_season_peak: String::new(),
        games: 0,
        wins: 0,
        top4: 0,
        win_rate: 0.0,
        top4_rate: 0.0,
        avg_placement: 0.0,
        loaded: false,
    };

    if dp.tag_line.is_empty() {
        return fallback;
    }

    let url = format!(
        "https://api.metatft.com/public/profile/lookup_by_riotid/{}/{}/{}",
        platform.to_uppercase(),
        url_encode_segment(&dp.game_name),
        url_encode_segment(&dp.tag_line),
    );

    let Ok(resp) = client.get(&url).send().await else {
        return fallback;
    };
    if !resp.status().is_success() {
        return fallback;
    }
    let Ok(root) = resp.json::<serde_json::Value>().await else {
        return fallback;
    };

    let icon_id = root
        .pointer("/summoner/profile_icon_id")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    let rating_text = root
        .pointer("/ranked/rating_text")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let rating_numeric = root
        .pointer("/ranked/rating_numeric")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let peak_rating = root
        .pointer("/ranked/peak_rating")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let (tier, rank, lp) = if rating_text.is_empty() {
        ("UNRANKED".to_string(), String::new(), 0)
    } else {
        parse_rating_text(&rating_text)
    };

    // Season stats (queue 1100 = Ranked TFT)
    let placements: Vec<i64> = root
        .pointer("/ranked_season_stats/1100/placements")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
        .unwrap_or_default();

    let mut games: i64 = placements.iter().sum();
    let wins: i64 = placements.first().copied().unwrap_or(0);
    let top4: i64 = placements.iter().take(4).sum();
    let avg_placement = if games > 0 {
        let weighted: i64 = placements
            .iter()
            .enumerate()
            .map(|(idx, &cnt)| (idx as i64 + 1) * cnt)
            .sum();
        (weighted as f64 / games as f64 * 100.0).round() / 100.0
    } else {
        0.0
    };

    if games == 0 {
        games = root
            .pointer("/ranked/num_games")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
    }

    let win_rate = if games > 0 {
        (wins as f64 / games as f64 * 1000.0).round() / 10.0
    } else {
        0.0
    };
    let top4_rate = if games > 0 {
        (top4 as f64 / games as f64 * 1000.0).round() / 10.0
    } else {
        0.0
    };

    let (prev_set, prev_rank, prev_peak) = parse_previous_season(&root);

    fallback.profile_icon_id = icon_id;
    fallback.tier = tier;
    fallback.rank = rank;
    fallback.league_points = lp;
    fallback.rating_text = if rating_text.is_empty() {
        "Unranked".into()
    } else {
        rating_text
    };
    fallback.rating_numeric = rating_numeric;
    fallback.peak_rating = peak_rating;
    fallback.prev_season_set = prev_set;
    fallback.prev_season_rank = prev_rank;
    fallback.prev_season_peak = prev_peak;
    fallback.games = games;
    fallback.wins = wins;
    fallback.top4 = top4;
    fallback.win_rate = win_rate;
    fallback.top4_rate = top4_rate;
    fallback.avg_placement = avg_placement;
    fallback.loaded = true;
    fallback
}

#[derive(Debug, Clone)]
struct TftLogCache {
    file_len: u64,
    players: Vec<DetectedPlayer>,
    platform: Option<String>,
}

static TFT_LOG_CACHE: Mutex<Option<TftLogCache>> = Mutex::new(None);

fn extract_cell_player(
    cell: &serde_json::Value,
    local_cell_id: Option<i64>,
    self_riot_id: Option<&str>,
) -> Option<DetectedPlayer> {
    let mut game_name = cell
        .get("gameName")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let mut tag_line = cell
        .get("tagLine")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    if game_name.is_empty() {
        let fallback = cell
            .get("riotId")
            .or_else(|| cell.get("summonerName"))
            .or_else(|| cell.get("displayName"))
            .or_else(|| cell.get("name"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if let Some((g, t)) = fallback.split_once('#') {
            game_name = g.trim().to_string();
            if tag_line.is_empty() {
                tag_line = t.trim().to_string();
            }
        } else if !fallback.is_empty() {
            game_name = fallback.to_string();
        }
    }

    if game_name.is_empty() {
        return None;
    }

    let cell_id = cell.get("cellId").and_then(|v| v.as_i64());
    let full_id = if tag_line.is_empty() {
        game_name.clone()
    } else {
        format!("{}#{}", game_name, tag_line)
    };
    let is_self = match (local_cell_id, cell_id) {
        (Some(a), Some(b)) => a == b,
        _ => self_riot_id
            .map(|s| s.eq_ignore_ascii_case(&full_id))
            .unwrap_or(false),
    };

    Some(DetectedPlayer {
        game_name,
        tag_line,
        is_self,
    })
}

fn parse_tbd_payload_from_text(
    text: &str,
    self_riot_id: Option<&str>,
) -> Option<Vec<DetectedPlayer>> {
    // Scan from newest to oldest; prefer the newest payload that has a full 8-player lobby,
    // falling back to the newest non-empty payload if none has 8.
    let mut best_players: Option<Vec<DetectedPlayer>> = None;
    for line in text.lines().rev() {
        if !line.contains("teambuilder/v1/tbdGameDtoV1/tft") || !line.contains("alliedTeam") {
            continue;
        }
        let mut parsed_val: Option<serde_json::Value> = None;
        if let Some(idx) = line.find("payload '{") {
            let json_start = idx + "payload '".len();
            let rest = &line[json_start..];
            if let Some(end_quote) = rest.rfind('\'') {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&rest[..end_quote]) {
                    parsed_val = Some(val);
                }
            }
        }
        if parsed_val.is_none() {
            if let Some(idx) = line.find("Got message '{") {
                let json_start = idx + "Got message '".len();
                let rest = &line[json_start..];
                if let Some(end_quote) = rest.rfind('\'') {
                    if let Ok(outer) = serde_json::from_str::<serde_json::Value>(&rest[..end_quote]) {
                        if let Some(inner_str) = outer.pointer("/payload/payload").and_then(|v| v.as_str()) {
                            if let Ok(val) = serde_json::from_str::<serde_json::Value>(inner_str) {
                                parsed_val = Some(val);
                            }
                        }
                    }
                }
            }
        }

        let Some(root) = parsed_val else { continue };
        let local_cell_id = root
            .pointer("/championSelectState/localPlayerCellId")
            .and_then(|v| v.as_i64());

        let mut players: Vec<DetectedPlayer> = Vec::new();
        for team_ptr in [
            "/championSelectState/cells/alliedTeam",
            "/championSelectState/cells/enemyTeam",
        ] {
            if let Some(team) = root.pointer(team_ptr).and_then(|v| v.as_array()) {
                for cell in team {
                    if let Some(p) = extract_cell_player(cell, local_cell_id, self_riot_id) {
                        let dup = players.iter().any(|x| {
                            x.game_name.eq_ignore_ascii_case(&p.game_name)
                                && x.tag_line.eq_ignore_ascii_case(&p.tag_line)
                        });
                        if !dup {
                            players.push(p);
                        }
                    }
                }
            }
        }

        if players.len() >= 8 {
            return Some(players);
        }
        if !players.is_empty() {
            if best_players.as_ref().map(|b| players.len() > b.len()).unwrap_or(true) {
                best_players = Some(players);
            }
        }
    }

    best_players
}

/// Parse standalone macOS TFT (`TFTClient-Mac-Shipping`) live log at `~/Library/Logs/TFT/TFT.log`.
/// Uses incremental byte-offset caching so reopening the same lobby takes <1ms instead of re-reading MBs.
fn detect_standalone_tft_log_players(
    self_riot_id: Option<&str>,
) -> Option<(Vec<DetectedPlayer>, Option<String>)> {
    let home = dirs::home_dir()?;
    let log_path = home.join("Library/Logs/TFT/TFT.log");
    let meta = std::fs::metadata(&log_path).ok()?;

    // Only use TFT.log if TFT is actively running OR the log was written within the last 90 minutes
    let tft_running = crate::process_watcher::is_tft_process_running();
    let recently_modified = meta
        .modified()
        .ok()
        .and_then(|m| m.elapsed().ok())
        .map(|e| e < Duration::from_secs(90 * 60))
        .unwrap_or(false);
    if !tft_running && !recently_modified {
        return None;
    }

    let file_len = meta.len();

    // Fast path: if file grew since last scan, read ONLY newly appended bytes!
    if let Ok(guard) = TFT_LOG_CACHE.lock() {
        if let Some(ref cached) = *guard {
            if file_len == cached.file_len && !cached.players.is_empty() {
                return Some((cached.players.clone(), cached.platform.clone()));
            }
            if file_len > cached.file_len && !cached.players.is_empty() {
                if let Ok(mut f) = std::fs::File::open(&log_path) {
                    if f.seek(SeekFrom::Start(cached.file_len)).is_ok() {
                        let mut delta = String::new();
                        if f.read_to_string(&mut delta).is_ok() {
                            if let Some(new_players) = parse_tbd_payload_from_text(&delta, self_riot_id) {
                                // Only replace an 8-player cached lobby with a smaller payload if it's a genuinely new match
                                // (fewer than 3 overlapping players), preventing partial late payloads from dropping a player.
                                let overlap = new_players
                                    .iter()
                                    .filter(|np| {
                                        cached.players.iter().any(|cp| {
                                            cp.game_name.eq_ignore_ascii_case(&np.game_name)
                                        })
                                    })
                                    .count();
                                let keep_cached = cached.players.len() > new_players.len() && overlap >= 3;
                                let chosen = if keep_cached {
                                    cached.players.clone()
                                } else {
                                    new_players
                                };
                                let plat = cached.platform.clone();
                                drop(guard);
                                if let Ok(mut w) = TFT_LOG_CACHE.lock() {
                                    *w = Some(TftLogCache {
                                        file_len,
                                        players: chosen.clone(),
                                        platform: plat.clone(),
                                    });
                                }
                                return Some((chosen, plat));
                            } else {
                                let res = (cached.players.clone(), cached.platform.clone());
                                drop(guard);
                                if let Ok(mut w) = TFT_LOG_CACHE.lock() {
                                    if let Some(ref mut c) = *w {
                                        c.file_len = file_len;
                                    }
                                }
                                return Some(res);
                            }
                        }
                    }
                }
            }
        }
    }

    let content = std::fs::read_to_string(&log_path).ok()?;

    // Extract region claim if present (e.g. `"rgn_VN2"` -> `"vn2"`)
    let mut detected_platform: Option<String> = None;
    if let Some(pos) = content.find("\"rgn_") {
        let rest = &content[pos + 5..];
        if let Some(end) = rest.find('"') {
            let plat = rest[..end].trim();
            if !plat.is_empty() && plat.len() <= 8 {
                detected_platform = Some(plat.to_lowercase());
            }
        }
    }

    let players = parse_tbd_payload_from_text(&content, self_riot_id)?;
    if let Ok(mut w) = TFT_LOG_CACHE.lock() {
        *w = Some(TftLogCache {
            file_len,
            players: players.clone(),
            platform: detected_platform.clone(),
        });
    }
    Some((players, detected_platform))
}

/// Lightweight helper for RoundTracker: returns `(lobby_riot_ids, detected_self_riot_id)`
/// of the current lobby from standalone macOS `TFT.log` (incremental <1ms cache).
/// Never injects an unrelated profile as a 9th player.
pub fn detect_tft_log_lobby_riot_ids(self_riot_id: Option<&str>) -> (Vec<String>, Option<String>) {
    let Some((players, _)) = detect_standalone_tft_log_players(self_riot_id) else {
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

/// Detect current TFT match lobby players (Standalone TFT.log -> LCU -> Live Client Data)
/// and fetch their public profiles concurrently from MetaTFT.
pub async fn scout_current_lobby(
    platform_fallback: &str,
    self_riot_id: Option<&str>,
    force_refresh: bool,
) -> LobbyScoutResult {
    // 1. Try standalone macOS TFT.log first (instant, exact 8 players + localPlayerCellId + region),
    //    then LCU (League Client), then Live Client Data API (port 2999).
    let (source, detected, detected_platform) =
        if let Some((players, plat)) = detect_standalone_tft_log_players(self_riot_id) {
            ("tft_log".to_string(), players, plat)
        } else if let Some((players, plat)) = detect_lcu_players(self_riot_id).await {
            ("lcu".to_string(), players, plat)
        } else if let Some((players, plat)) = detect_live_client_players(self_riot_id).await {
            ("live_client".to_string(), players, plat)
        } else {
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
                .user_agent("HexForge-Companion/1.0.9")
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
        join_set.spawn(async move { fetch_single_lobby_profile(c, p, dp).await });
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

    if let Ok(mut guard) = LOBBY_CACHE.lock() {
        *guard = Some(LobbyCache {
            key: cache_key,
            fetched_at: Instant::now(),
            result: result.clone(),
        });
    }

    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_tbd_payload_recovers_all_8_players_with_fallback_names_and_prefers_full_lobby() {
        let full_line = r#"teambuilder/v1/tbdGameDtoV1/tft payload '{"championSelectState":{"localPlayerCellId":7,"cells":{"alliedTeam":[{"cellId":0,"gameName":"P1","tagLine":"VN2"},{"cellId":1,"gameName":"P2","tagLine":"VN2"},{"cellId":2,"gameName":"P3","tagLine":"VN2"},{"cellId":3,"gameName":"P4","tagLine":"VN2"},{"cellId":4,"gameName":"P5","tagLine":"VN2"},{"cellId":5,"gameName":"P6","tagLine":"VN2"},{"cellId":6,"gameName":"","summonerName":"P7Fallback#VN2"},{"cellId":7,"gameName":"bear1","tagLine":"6969"}]}}}'"#;
        let partial_late_line = r#"teambuilder/v1/tbdGameDtoV1/tft payload '{"championSelectState":{"localPlayerCellId":7,"cells":{"alliedTeam":[{"cellId":0,"gameName":"P1","tagLine":"VN2"},{"cellId":1,"gameName":"P2","tagLine":"VN2"},{"cellId":2,"gameName":"P3","tagLine":"VN2"},{"cellId":3,"gameName":"P4","tagLine":"VN2"},{"cellId":4,"gameName":"P5","tagLine":"VN2"},{"cellId":5,"gameName":"P6","tagLine":"VN2"},{"cellId":7,"gameName":"bear1","tagLine":"6969"}]}}}'"#;
        let log = format!("{}\n{}\n", full_line, partial_late_line);

        let players = parse_tbd_payload_from_text(&log, Some("bear1#6969")).expect("parsed 8 players");
        assert_eq!(players.len(), 8);
        assert!(players.iter().any(|p| p.game_name == "P7Fallback" && p.tag_line == "VN2"));
        assert!(players.iter().any(|p| p.game_name == "bear1" && p.is_self));
    }
}
