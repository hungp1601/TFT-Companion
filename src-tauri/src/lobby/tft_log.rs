use std::io::{Read, Seek, SeekFrom};
use std::sync::Mutex;
use std::time::Duration;

use super::DetectedPlayer;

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

    let file_len = meta.len();

    // Fast path: check cached snapshot first without holding lock across file I/O
    let cached_snap = TFT_LOG_CACHE.lock().ok().and_then(|g| g.clone());
    if let Some(cached) = cached_snap {
        if file_len == cached.file_len && !cached.players.is_empty() {
            return Some((cached.players, cached.platform));
        }
        if file_len > cached.file_len && !cached.players.is_empty() {
            if let Ok(mut f) = std::fs::File::open(&log_path) {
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

    let raw_bytes = std::fs::read(&log_path).ok()?;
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
