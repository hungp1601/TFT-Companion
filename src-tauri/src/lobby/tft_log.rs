use std::io::{Read, Seek, SeekFrom};
use std::sync::Mutex;
use std::time::Duration;

use super::DetectedPlayer;

#[derive(Debug, Clone)]
struct TftLogCache {
    /// Identity of the file `file_len` is a cursor into: the client rotates `TFT.log` to a
    /// backup when a new game process starts, so a bigger new file must not resume mid-way.
    file_id: Option<u64>,
    file_len: u64,
    players: Vec<DetectedPlayer>,
    platform: Option<String>,
}

static TFT_LOG_CACHE: Mutex<Option<TftLogCache>> = Mutex::new(None);

fn file_identity(meta: &std::fs::Metadata) -> Option<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(meta.ino())
    }
    #[cfg(not(unix))]
    {
        let created = meta.created().ok()?;
        Some(created.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos() as u64)
    }
}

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

pub(super) fn parse_tbd_payload_from_text(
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
pub(super) fn detect_standalone_tft_log_players(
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

    detect_players_from_log_path(&log_path, self_riot_id)
}

pub(super) fn detect_players_from_log_path(
    log_path: &std::path::Path,
    self_riot_id: Option<&str>,
) -> Option<(Vec<DetectedPlayer>, Option<String>)> {
    let meta = std::fs::metadata(log_path).ok()?;
    let file_len = meta.len();
    let file_id = file_identity(&meta);

    // Fast path: check cached snapshot first without holding lock across file I/O
    let cached_snap = TFT_LOG_CACHE
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .filter(|c| c.file_id == file_id);
    if let Some(cached) = cached_snap {
        if file_len == cached.file_len && !cached.players.is_empty() {
            return Some((cached.players, cached.platform));
        }
        if file_len > cached.file_len && !cached.players.is_empty() {
            if let Ok(mut f) = std::fs::File::open(log_path) {
                if f.seek(SeekFrom::Start(cached.file_len)).is_ok() {
                    let mut raw_delta = Vec::new();
                    if f.read_to_end(&mut raw_delta).is_ok() {
                        // Only advance cursor to the last complete newline so partial in-flight lines aren't split
                        let complete_len = raw_delta
                            .iter()
                            .rposition(|&b| b == b'\n')
                            .map(|idx| idx + 1)
                            .unwrap_or(0);
                        let new_offset = cached.file_len.saturating_add(complete_len as u64);
                        let delta = String::from_utf8_lossy(&raw_delta[..complete_len]);
                        if let Some(new_players) = parse_tbd_payload_from_text(&delta, self_riot_id) {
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
                            if let Ok(mut w) = TFT_LOG_CACHE.lock() {
                                *w = Some(TftLogCache {
                                    file_id,
                                    file_len: new_offset,
                                    players: chosen.clone(),
                                    platform: plat.clone(),
                                });
                            }
                            return Some((chosen, plat));
                        } else {
                            if let Ok(mut w) = TFT_LOG_CACHE.lock() {
                                if let Some(ref mut c) = *w {
                                    c.file_len = new_offset;
                                }
                            }
                            return Some((cached.players, cached.platform));
                        }
                    }
                }
            }
        }
    }

    let raw_bytes = std::fs::read(log_path).ok()?;
    let complete_len = raw_bytes
        .iter()
        .rposition(|&b| b == b'\n')
        .map(|idx| idx + 1)
        .unwrap_or(raw_bytes.len());
    let file_len = complete_len as u64;
    let content = String::from_utf8_lossy(&raw_bytes[..complete_len]);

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
            file_id,
            file_len,
            players: players.clone(),
            platform: detected_platform.clone(),
        });
    }
    Some((players, detected_platform))
}

/// Marker the macOS standalone client writes when the local player leaves a match early —
/// only possible after being eliminated (or surrendering). A won match ends server-side and
/// never logs it (it logs `CD_MatchEnd_TacticianVictory*` and shuts the net driver down instead).
/// The real line carries an object suffix: `TFTLobbySubsystem_2147482222: Successfully left game`.
const LEFT_GAME_MARKER: &str = ": Successfully left game";

/// Parse the UTC timestamp prefix of a TFT.log line (`[2026.12.09-05.40.21:060][235]...`) to epoch ms.
pub(super) fn parse_tft_log_timestamp_ms(line: &str) -> Option<i64> {
    let ts = line.strip_prefix('[')?.get(..23)?;
    let dt = chrono::NaiveDateTime::parse_from_str(ts, "%Y.%m.%d-%H.%M.%S:%3f").ok()?;
    Some(dt.and_utc().timestamp_millis())
}

/// True when `text` holds a "left game" line logged at or after `since_ms` (epoch ms).
pub(super) fn text_has_left_game_since(text: &str, since_ms: i64) -> bool {
    text.lines()
        .filter(|l| l.contains("TFTLobbySubsystem") && l.contains(LEFT_GAME_MARKER))
        .filter_map(parse_tft_log_timestamp_ms)
        .any(|ts| ts >= since_ms)
}

/// RoundTracker: did the local player leave the current match (i.e. get eliminated) after `since_ms`?
/// Reads only the tail of the live macOS `TFT.log`, plus any `TFT-backup-*.log` written to since
/// then: the client renames `TFT.log` to a backup when the next game process starts, which can
/// happen before the session is closed. `None` when no log is available (Windows).
pub fn tft_log_left_game_since(since_ms: i64) -> Option<bool> {
    let dir = dirs::home_dir()?.join("Library/Logs/TFT");
    let mut paths = vec![dir.join("TFT.log")];
    paths.extend(backup_logs_modified_since(&dir, since_ms));
    let mut any_read = false;
    for path in paths {
        if let Some(text) = read_log_tail(&path) {
            any_read = true;
            if text_has_left_game_since(&text, since_ms) {
                return Some(true);
            }
        }
    }
    any_read.then_some(false)
}

/// `TFT-backup-*.log` files last written at or after `since_ms` (newest first, at most 2).
pub(super) fn backup_logs_modified_since(dir: &std::path::Path, since_ms: i64) -> Vec<std::path::PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<(i64, std::path::PathBuf)> = entries
        .flatten()
        .filter(|e| {
            let name = e.file_name();
            let name = name.to_string_lossy();
            name.starts_with("TFT-backup-") && name.ends_with(".log")
        })
        .filter_map(|e| {
            let modified = e.metadata().ok()?.modified().ok()?;
            let ms = modified.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
            (ms >= since_ms).then(|| (ms, e.path()))
        })
        .collect();
    found.sort_by_key(|e| std::cmp::Reverse(e.0));
    found.into_iter().take(2).map(|(_, p)| p).collect()
}

fn read_log_tail(path: &std::path::Path) -> Option<String> {
    const TAIL_BYTES: u64 = 4 * 1024 * 1024;
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL_BYTES))).ok()?;
    let mut raw = Vec::new();
    f.read_to_end(&mut raw).ok()?;
    Some(String::from_utf8_lossy(&raw).into_owned())
}

// ── Match state for the standalone client ────────────────

/// The standalone TFT client keeps one window from lobby to match and back, so the window
/// says nothing about whether a match is running. Its log does. The last marker wins:
/// - in a match: travel to the game server (`LoadMap: <ip>:<port>/...`, the loading screen
///   starts here) or `Entering LobbyState[ETFTLobbyState::InGame]`;
/// - out of one: `Successfully left game` (surrender, leave), any other lobby state
///   (Matchmaking, SoloMode, Frontend, EndOfGame*), or loading the frontend / bootstrap map
///   (also how a won game, which never logs "left game", gets back to the lobby).
pub(crate) fn match_state_in(text: &str) -> Option<bool> {
    let mut state = None;
    for line in text.lines() {
        if let Some(s) = match_marker(line) {
            state = Some(s);
        }
    }
    state
}

fn match_marker(line: &str) -> Option<bool> {
    if let Some(i) = line.find("LogLoad: LoadMap: ") {
        let target = &line[i + "LogLoad: LoadMap: ".len()..];
        if target.starts_with('/') {
            // A local map: Bootstrap or the frontend (lobby).
            return Some(false);
        }
        // `<ip or host>:<port>/...`: travelling to a game server.
        let host_port = target.split('/').next().unwrap_or("");
        let is_server = host_port
            .rsplit_once(':')
            .map(|(host, port)| !host.is_empty() && !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()))
            .unwrap_or(false);
        return is_server.then_some(true);
    }
    if !line.contains("TFTLobbySubsystem") {
        return None;
    }
    if line.contains(LEFT_GAME_MARKER) {
        return Some(false);
    }
    let state = line.split("Entering LobbyState[ETFTLobbyState::").nth(1)?;
    let state = state.split(']').next()?;
    Some(state == "InGame")
}

#[derive(Debug)]
pub(crate) struct MatchStateCursor {
    file_id: Option<u64>,
    offset: u64,
    state: Option<bool>,
}

static MATCH_STATE_CURSOR: Mutex<Option<MatchStateCursor>> = Mutex::new(None);

/// First read of a log: enough tail to find the last marker without reading hours of log.
const MATCH_STATE_FIRST_READ: u64 = 2 * 1024 * 1024;

/// Read `path` from the cursor on, keeping the cursor and the last match state in `cursor`.
/// Only complete lines are consumed. A rotated (new inode) or truncated file starts over.
pub(crate) fn advance_match_state(path: &std::path::Path, cursor: &mut Option<MatchStateCursor>) -> Option<bool> {
    let mut f = std::fs::File::open(path).ok()?;
    let meta = f.metadata().ok()?;
    let id = file_identity(&meta);
    let len = meta.len();

    let restart = match cursor.as_ref() {
        Some(c) => c.file_id != id || len < c.offset,
        None => true,
    };
    if restart {
        *cursor = Some(MatchStateCursor {
            file_id: id,
            offset: len.saturating_sub(MATCH_STATE_FIRST_READ),
            state: None,
        });
    }
    let c = cursor.as_mut()?;
    if len > c.offset {
        f.seek(SeekFrom::Start(c.offset)).ok()?;
        let mut raw = Vec::with_capacity((len - c.offset) as usize);
        f.take(len - c.offset).read_to_end(&mut raw).ok()?;
        if let Some(end) = raw.iter().rposition(|&b| b == b'\n') {
            let text = String::from_utf8_lossy(&raw[..=end]);
            if let Some(s) = match_state_in(&text) {
                c.state = Some(s);
            }
            c.offset += end as u64 + 1;
        }
    }
    c.state
}

/// Whether the standalone client is in a match (`Some(true)`), in the lobby (`Some(false)`),
/// or unknown (`None`: no log, or no marker yet). Cheap to poll: reads only new bytes.
pub fn standalone_match_state() -> Option<bool> {
    let path = dirs::home_dir()?.join("Library/Logs/TFT/TFT.log");
    let mut guard = MATCH_STATE_CURSOR.lock().unwrap_or_else(|e| e.into_inner());
    let before = guard.as_ref().and_then(|c| c.state);
    let now = advance_match_state(&path, &mut guard);
    if now != before {
        crate::hlog!(
            "TFT.log match state: {}",
            match now {
                Some(true) => "in match",
                Some(false) => "lobby",
                None => "unknown",
            }
        );
    }
    now
}
