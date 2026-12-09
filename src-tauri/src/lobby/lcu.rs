use base64::Engine;
use serde::Serialize;
use std::sync::OnceLock;
use std::time::Duration;

use super::DetectedPlayer;

static SHARED_LOCAL_CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();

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
pub(super) async fn detect_live_client_players(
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
    if let Some((port, token)) = tokio::task::spawn_blocking(find_lcu_credentials)
        .await
        .ok()
        .flatten()
    {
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
pub(super) async fn detect_lcu_players(
    self_riot_id: Option<&str>,
) -> Option<(Vec<DetectedPlayer>, Option<String>)> {
    let (port, token) = tokio::task::spawn_blocking(find_lcu_credentials)
        .await
        .ok()
        .flatten()?;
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

