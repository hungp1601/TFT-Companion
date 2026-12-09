use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

use crate::augment_scanner::{self, BoardOcrLine};
use crate::db::{self, LobbyHpSnapshot, MatchRoundSession};
use crate::{hlog, process_watcher, AppState};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastCombatBoardSnapshot {
    pub stage: String,
    pub opponent: String,
    pub level: Option<i64>,
    pub portrait_patches: Vec<String>,
    pub lines: Vec<BoardOcrLine>,
    pub captured_at: i64,
}

static LAST_COMBAT_BOARD: Mutex<Option<LastCombatBoardSnapshot>> = Mutex::new(None);

pub fn get_last_combat_board() -> Option<LastCombatBoardSnapshot> {
    LAST_COMBAT_BOARD.lock().ok().and_then(|g| g.clone())
}

#[derive(Debug, Default)]
struct ActiveTrackerState {
    session_id: Option<String>,
    session_persisted: bool,
    started_at: i64,
    self_riot_id: String,
    self_short_name: String,
    lobby_players: Vec<String>,
    last_stage: Option<String>,
    pending_stage: Option<String>,
    pending_stage_hits: u8,
    stage_start_hp: Option<i64>,
    stage_start_lobby_hp: HashMap<String, i64>,
    stage_entered_at_ms: i64,
    prev_stage: Option<String>,
    prev_stage_start_hp: Option<i64>,
    prev_stage_start_lobby_hp: HashMap<String, i64>,
    last_self_hp: Option<i64>,
    pending_hp_drop: Option<(i64, i64)>,
    pending_hp_heal: Option<(i64, i64)>,
    last_self_gold: Option<i64>,
    last_self_level: Option<i64>,
    stage_roll_count: i64,
    last_roll_at_ms: i64,
    stage_leveled_up: bool,
    last_shop_tokens: Vec<String>,
    prev_shop_tokens: Vec<String>,
    last_lobby_hp: HashMap<String, i64>,
    last_persisted_sig: String,
    missed_live_ticks: u32,
    last_live_api_fail_ms: i64,
    last_tft_log_poll_ms: i64,
    consecutive_stage_misses: u32,
    last_ocr_err_logged_ms: i64,
}

static ACTIVE_STATE: Mutex<Option<ActiveTrackerState>> = Mutex::new(None);
static LIVE_CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();

fn shared_live_client() -> Option<&'static reqwest::Client> {
    LIVE_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                .timeout(Duration::from_secs(2))
                .pool_max_idle_per_host(2)
                .build()
                .ok()
        })
        .as_ref()
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn norm_name(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn short_name(riot_id: &str) -> String {
    riot_id.split('#').next().unwrap_or(riot_id).trim().to_string()
}

fn is_pve_stage(stage: &str) -> bool {
    let mut parts = stage.split('-');
    let s: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let r: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    s == 1 || r == 7
}

fn is_carousel_stage(stage: &str) -> bool {
    let mut parts = stage.split('-');
    let s: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let r: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    s >= 2 && r == 4
}

fn parse_stage_parts(stage: &str) -> Option<(i32, i32)> {
    let mut parts = stage.split('-');
    let s: i32 = parts.next()?.parse().ok()?;
    let r: i32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    if (1..=8).contains(&s) && (1..=7).contains(&r) {
        Some((s, r))
    } else {
        None
    }
}

fn stage_to_seq(stage: &str) -> Option<i32> {
    let (s, r) = parse_stage_parts(stage)?;
    if s == 1 {
        if r <= 4 { Some(r - 1) } else { None }
    } else {
        Some(4 + (s - 2) * 7 + (r - 1))
    }
}

fn extract_stage(lines: &[BoardOcrLine]) -> Option<String> {
    for line in lines {
        if line.y > 0.16 || line.x < 0.20 || line.x > 0.80 {
            continue;
        }
        let cleaned = line.text.trim();
        let bytes = cleaned.as_bytes();
        for i in 0..bytes.len() {
            if bytes[i].is_ascii_digit()
                && i + 2 < bytes.len()
                && bytes[i + 1] == b'-'
                && bytes[i + 2].is_ascii_digit()
            {
                let prev_ok = i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'-');
                let next_ok = i + 3 >= bytes.len()
                    || !(bytes[i + 3].is_ascii_alphanumeric() || bytes[i + 3] == b'-');
                if !prev_ok || !next_ok {
                    continue;
                }
                let s = (bytes[i] - b'0') as i32;
                let r = (bytes[i + 2] - b'0') as i32;
                let max_r = if s == 1 { 4 } else { 7 };
                if (1..=8).contains(&s) && (1..=max_r).contains(&r) {
                    return Some(format!("{}-{}", s, r));
                }
            }
        }
    }
    None
}

fn extract_level(lines: &[BoardOcrLine]) -> Option<i64> {
    for line in lines {
        if line.y < 0.72 || line.x > 0.30 {
            continue;
        }
        let lower = line.text.to_lowercase();
        if lower.contains("lv") || lower.contains("cấp") || lower.contains("cap") || lower.contains("level") {
            let digits: String = lower.chars().filter(|c| c.is_ascii_digit()).collect();
            if let Ok(lv) = digits.parse::<i64>() {
                if (1..=10).contains(&lv) {
                    return Some(lv);
                }
            }
        }
    }
    None
}

fn extract_xp(lines: &[BoardOcrLine]) -> String {
    // XP indicator sits next to "Cấp X" near bottom-left (x: 0.08..0.36, y: 0.75..0.89), e.g. "8/10"
    for line in lines {
        if line.y < 0.75 || line.y > 0.89 || line.x < 0.08 || line.x > 0.36 {
            continue;
        }
        let cleaned = line.text.trim();
        if let Some((a, b)) = cleaned.split_once('/') {
            let ca: String = a.chars().filter(|c| c.is_ascii_digit()).collect();
            let cb: String = b.chars().filter(|c| c.is_ascii_digit()).collect();
            if let (Ok(na), Ok(nb)) = (ca.parse::<i64>(), cb.parse::<i64>()) {
                if (0..=120).contains(&na) && (2..=120).contains(&nb) && na <= nb {
                    return format!("{}/{}", na, nb);
                }
            }
        }
    }
    String::new()
}

fn extract_shop_tokens(lines: &[BoardOcrLine]) -> Vec<String> {
    // Shop champion names sit along the very bottom strip (y >= 0.950, x: 0.20..0.88),
    // below the trait rows (y ~ 0.91..0.94). Strip leading single cost-digit prefixes (e.g. "1 Udyr").
    let mut tokens: Vec<String> = lines
        .iter()
        .filter(|l| l.y >= 0.950 && l.x >= 0.20 && l.x <= 0.88 && l.confidence >= 0.45)
        .map(|l| {
            let mut n = norm_name(&l.text);
            if n.len() >= 4
                && n.as_bytes()[0].is_ascii_digit()
                && n.as_bytes()[1].is_ascii_alphabetic()
            {
                n = n[1..].to_string();
            }
            n
        })
        .filter(|s| s.len() >= 3 && !s.chars().all(|c| c.is_ascii_digit()))
        .collect();
    tokens.sort();
    tokens.dedup();
    tokens
}

/// Bounded Levenshtein similarity check so 1-2 char `.fast` OCR jitter (e.g. "kaisa" vs "kalsa")
/// is recognized as the same champion rather than a reroll.
fn tokens_similar(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    if a.contains(b) || b.contains(a) {
        let min_len = a.len().min(b.len());
        let max_len = a.len().max(b.len());
        if min_len >= 3 && min_len * 10 >= max_len * 6 {
            return true;
        }
    }
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let max_dist = if ac.len().max(bc.len()) <= 5 { 1 } else { 2 };
    if ac.len().abs_diff(bc.len()) > max_dist {
        return false;
    }
    let mut prev: Vec<usize> = (0..=bc.len()).collect();
    let mut curr = vec![0; bc.len() + 1];
    for (i, &ca) in ac.iter().enumerate() {
        curr[0] = i + 1;
        let mut row_min = curr[0];
        for (j, &cb) in bc.iter().enumerate() {
            let cost = if ca == cb { 0 } else { 1 };
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
            row_min = row_min.min(curr[j + 1]);
        }
        if row_min > max_dist {
            return false;
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[bc.len()] <= max_dist
}

fn count_truly_new_tokens(current: &[String], baseline: &[String]) -> usize {
    current
        .iter()
        .filter(|t| !baseline.iter().any(|b| tokens_similar(t, b)))
        .count()
}

/// Determine whether `shop_tokens` represents a real shop reroll vs `.fast` OCR flicker.
fn detect_real_roll(
    shop_tokens: &[String],
    last_shop_tokens: &[String],
    prev_shop_tokens: &[String],
    cur_gold: Option<i64>,
    prev_gold: Option<i64>,
    now_ms_val: i64,
    last_roll_at_ms: i64,
    is_carousel: bool,
) -> bool {
    if is_carousel || shop_tokens.len() < 3 || last_shop_tokens.is_empty() {
        return false;
    }
    // Reject A -> B -> A oscillation caused by OCR jitter flickering between two readings.
    if !prev_shop_tokens.is_empty() && count_truly_new_tokens(shop_tokens, prev_shop_tokens) <= 1 {
        return false;
    }
    let truly_new = count_truly_new_tokens(shop_tokens, last_shop_tokens);
    let gold_dropped = match (cur_gold, prev_gold) {
        (Some(c), Some(p)) => p - c >= 2,
        _ => false,
    };
    let since_last_ms = now_ms_val.saturating_sub(last_roll_at_ms);

    if gold_dropped {
        // Paid reroll confirmed by gold drop >= 2g: 2+ genuinely new shop champions is enough
        truly_new >= 2 && since_last_ms >= 220
    } else {
        // Free reroll or throttled gold OCR: require >= 3 completely new champions + 550ms cooldown
        truly_new >= 3 && since_last_ms >= 550
    }
}

fn extract_gold(lines: &[BoardOcrLine]) -> Option<i64> {
    // Gold counter sits right above the Shop bar near bottom-center (x: 0.39..0.58, y: 0.76..0.90)
    // across 16:9 (x~0.44..0.51), 16:10 MacBook (x~0.436), and 5:4/4:3 (x~0.422).
    // Vision OCR often prefixes the gold coin icon as "• 39", "0 39", "9 7" or suffixes punctuation.
    let mut best: Option<(f64, i64)> = None;
    for line in lines {
        if line.y < 0.76 || line.y > 0.90 || line.x < 0.39 || line.x > 0.58 {
            continue;
        }
        let trimmed = line.text.trim();
        if trimmed.contains('%') || trimmed.contains('/') {
            continue;
        }
        let num_tok = trimmed
            .split_whitespace()
            .rev()
            .map(|tok| tok.trim_matches(|c: char| matches!(c, '.' | ',' | ':' | ';' | '•' | '*')))
            .find(|tok| !tok.is_empty() && tok.chars().all(|c| c.is_ascii_digit()));
        if let Some(tok) = num_tok {
            if let Ok(val) = tok.parse::<i64>() {
                if (0..=250).contains(&val) {
                    let dist = (line.x - 0.48).abs();
                    if best.map(|(d, _)| dist < d).unwrap_or(true) {
                        best = Some((dist, val));
                    }
                }
            }
        }
    }
    best.map(|(_, v)| v)
}

fn extract_opponent(
    lines: &[BoardOcrLine],
    lobby_players: &[String],
    self_short: &str,
) -> Option<String> {
    let self_norm = norm_name(self_short);
    for line in lines {
        if line.y > 0.18 || line.x < 0.20 || line.x > 0.80 {
            continue;
        }
        let ln = norm_name(&line.text);
        if ln.len() < 2 {
            continue;
        }
        for p in lobby_players {
            let p_short = short_name(p);
            let pn = norm_name(&p_short);
            if pn.len() < 2 || pn == self_norm {
                continue;
            }
            let matched = if pn.len() <= 3 {
                ln == pn
            } else {
                ln.contains(&pn) || (ln.len() >= 4 && pn.contains(&ln))
            };
            if matched {
                return Some(p_short);
            }
        }
    }
    None
}

#[derive(Debug, Clone)]
struct HpCandidate {
    x: f64,
    y: f64,
    h: f64,
    hp: i64,
}

fn extract_lobby_hp(
    lines: &[BoardOcrLine],
    lobby_players: &[String],
    self_short: &str,
    prev_lobby_hp: &HashMap<String, i64>,
) -> Vec<LobbyHpSnapshot> {
    // Right sidebar holds the 8 tactician portraits + names + HP (x >= 0.74, y: 0.13..0.90).
    // Raising y floor to 0.13 excludes the top-right 18+ warning / HUD buttons.
    let sidebar: Vec<&BoardOcrLine> = lines
        .iter()
        .filter(|l| l.x >= 0.74 && l.y >= 0.13 && l.y <= 0.90)
        .collect();

    if sidebar.is_empty() {
        return Vec::new();
    }

    let mut hp_lines: Vec<HpCandidate> = Vec::new();
    let mut name_lines: Vec<(f64, f64, String)> = Vec::new();
    let mut matched: HashMap<String, i64> = HashMap::new();

    for l in &sidebar {
        let t = l.text.trim();
        let t_num = t.trim_matches(|c: char| matches!(c, '.' | ',' | ':' | ';'));
        if !t_num.is_empty() && t_num.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(hp) = t_num.parse::<i64>() {
                if (0..=135).contains(&hp) {
                    // Standalone HP numbers sit on the far right (x >= 0.85), excluding the
                    // Damage Meter (x ~ 0.75..0.84) and tiny portrait level badges (x >= 0.975, <= 10).
                    if l.x < 0.85 {
                        continue;
                    }
                    if l.x >= 0.975 && hp <= 10 && l.h < 0.022 {
                        continue;
                    }
                    hp_lines.push(HpCandidate {
                        x: l.x,
                        y: l.y,
                        h: l.h,
                        hp,
                    });
                    continue;
                }
            }
        }
        // Handle merged "PlayerName 73" on a single OCR line
        let parts: Vec<&str> = t.split_whitespace().collect();
        if parts.len() >= 2 {
            if let Some(last) = parts.last() {
                let last_num = last.trim_matches(|c: char| matches!(c, '.' | ',' | ':' | ';'));
                if !last_num.is_empty() && last_num.chars().all(|c| c.is_ascii_digit()) {
                    if let Ok(hp) = last_num.parse::<i64>() {
                        if (0..=135).contains(&hp) {
                            let name_part = parts[..parts.len() - 1].join(" ");
                            name_lines.push((l.x, l.y, name_part));
                            hp_lines.push(HpCandidate {
                                x: (l.x + l.w * 0.8).min(0.97),
                                y: l.y,
                                h: l.h,
                                hp,
                            });
                            continue;
                        }
                    }
                }
            }
        }
        if t.len() >= 2 {
            name_lines.push((l.x, l.y, t.to_string()));
        }
    }

    if hp_lines.is_empty() {
        return Vec::new();
    }

    let self_norm = norm_name(self_short);
    let mut used_hp_indices = std::collections::HashSet::new();

    // 1. Identify YOUR OWN row FIRST using TFT's visual layout:
    // TFT renders your own row in the right sidebar with an enlarged bold HP font (~1.6x-2.2x taller
    // than every other player's HP) and NO name text next to it. Reserving it before matching
    // neighbor names prevents adjacent players from stealing your HP and stops other unmatched
    // players from hijacking your HP when you lose a round.
    if !self_short.is_empty() && hp_lines.len() >= 2 {
        let mut heights: Vec<f64> = hp_lines.iter().map(|c| c.h).collect();
        heights.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let ref_h = if heights.len() == 2 {
            heights[0]
        } else {
            heights[heights.len() / 2]
        };
        if ref_h > 0.001 {
            let prev_self = prev_lobby_hp.get(self_short).copied();
            let enlarged_self = hp_lines
                .iter()
                .enumerate()
                .filter(|(_, c)| {
                    if c.h < ref_h * 1.32 {
                        return false;
                    }
                    // Self row has no real sidebar player name directly to its left (x >= 0.82);
                    // ignore unrelated text further left (e.g. Damage Meter or Augment cards at x < 0.82).
                    let has_adjacent_name = name_lines.iter().any(|(nx, ny, _)| {
                        *nx >= 0.82 && (c.x - *nx) <= 0.14 && (*ny - c.y).abs() <= 0.025
                    });
                    if has_adjacent_name {
                        return false;
                    }
                    if let Some(prev) = prev_self {
                        // Allow any downward drop (including returning from alt-tab) and heals up to +35
                        c.hp <= prev + 35
                    } else {
                        true
                    }
                })
                .max_by(|(_, a), (_, b)| {
                    a.h.partial_cmp(&b.h).unwrap_or(std::cmp::Ordering::Equal)
                });

            if let Some((idx, cand)) = enlarged_self {
                used_hp_indices.insert(idx);
                matched.insert(self_short.to_string(), cand.hp);
            }
        }
    }

    // 2. Match named lobby players to their closest unused HP line vertically
    for (nx, ny, raw_name) in &name_lines {
        let nn = norm_name(raw_name);
        if nn.len() < 2 {
            continue;
        }
        let player_match = lobby_players.iter().find(|p| {
            let pn = norm_name(&short_name(p));
            !pn.is_empty() && (nn.contains(&pn) || (nn.len() >= 3 && pn.contains(&nn)))
        });
        let display = match player_match {
            Some(p) => short_name(p),
            None => continue,
        };
        if matched.contains_key(&display) {
            continue;
        }

        let closest_hp = hp_lines
            .iter()
            .enumerate()
            .filter(|(idx, c)| {
                !used_hp_indices.contains(idx)
                    && (c.y - *ny).abs() <= 0.045
                    && c.x >= *nx - 0.02
            })
            .min_by(|(_, c1), (_, c2)| {
                (c1.y - *ny)
                    .abs()
                    .partial_cmp(&(c2.y - *ny).abs())
                    .unwrap_or(std::cmp::Ordering::Equal)
            });

        if let Some((idx, cand)) = closest_hp {
            used_hp_indices.insert(idx);
            matched.insert(display, cand.hp);
        }
    }

    // 3. Fallback for `self_short` if enlarged font was not detected (e.g. 1 player visible or uniform font).
    if !self_short.is_empty() && !matched.contains_key(self_short) {
        let unmatched_hps: Vec<i64> = hp_lines
            .iter()
            .enumerate()
            .filter(|(idx, _)| !used_hp_indices.contains(idx))
            .map(|(_, c)| c.hp)
            .collect();

        if let Some(prev_self) = prev_lobby_hp.get(self_short).copied() {
            if unmatched_hps.len() == 1 {
                let hp = unmatched_hps[0];
                if hp <= prev_self + 35 && prev_self - hp <= 45 {
                    matched.insert(self_short.to_string(), hp);
                }
            } else {
                let best_sane = unmatched_hps
                    .iter()
                    .copied()
                    .filter(|&hp| hp <= prev_self + 6 && prev_self - hp <= 35)
                    .min_by_key(|&hp| {
                        let up_penalty = if hp > prev_self { 100 } else { 0 };
                        up_penalty + (prev_self - hp).abs()
                    });

                if let Some(hp) = best_sane {
                    matched.insert(self_short.to_string(), hp);
                }
            }
        } else if let Some(&hp) = unmatched_hps
            .iter()
            .filter(|&&hp| hp >= 10)
            .max()
            .or_else(|| unmatched_hps.first())
        {
            matched.insert(self_short.to_string(), hp);
        }
    }

    if matched.is_empty() {
        return Vec::new();
    }

    let mut snapshots: Vec<LobbyHpSnapshot> = lobby_players
        .iter()
        .filter_map(|p| {
            let name = short_name(p);
            let is_self = !self_norm.is_empty() && norm_name(&name) == self_norm;
            let hp = match matched.get(&name).copied().or_else(|| prev_lobby_hp.get(&name).copied()) {
                Some(v) => v,
                // Never fabricate 100 HP for unobserved players (avoids skewing lobby avg / mid-game join)
                None => return None,
            };
            let hp_delta = prev_lobby_hp.get(&name).map(|prev| hp - *prev);
            Some(LobbyHpSnapshot {
                name,
                hp,
                hp_delta,
                is_self,
                eliminated: hp <= 0,
            })
        })
        .collect();

    // Ensure self HP is still emitted ONLY when lobby_players is empty (never inject a fake 9th player).
    if snapshots.is_empty() && !self_short.is_empty() {
        if let Some(&hp) = matched.get(self_short) {
            let hp_delta = prev_lobby_hp.get(self_short).map(|prev| hp - *prev);
            snapshots.push(LobbyHpSnapshot {
                name: self_short.to_string(),
                hp,
                hp_delta,
                is_self: true,
                eliminated: hp <= 0,
            });
        }
    }

    snapshots.sort_by(|a, b| b.hp.cmp(&a.hp).then_with(|| a.name.cmp(&b.name)));
    snapshots
}

struct LiveClientSnapshot {
    self_riot_id: String,
    lobby_players: Vec<String>,
    self_hp: Option<i64>,
    gold: Option<i64>,
    level: Option<i64>,
}

async fn poll_live_client_api() -> Option<LiveClientSnapshot> {
    let client = shared_live_client()?;

    let resp = client
        .get("https://127.0.0.1:2999/liveclientdata/playerlist")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let arr = resp.json::<serde_json::Value>().await.ok()?;
    let list = arr.as_array()?;
    if list.is_empty() {
        return None;
    }

    let mut lobby_players = Vec::new();
    for item in list {
        let g = item.get("riotIdGameName").and_then(|v| v.as_str()).unwrap_or("").trim();
        let t = item.get("riotIdTagLine").and_then(|v| v.as_str()).unwrap_or("").trim();
        let full = if !g.is_empty() && !t.is_empty() {
            format!("{}#{}", g, t)
        } else if !g.is_empty() {
            g.to_string()
        } else {
            item.get("riotId")
                .or_else(|| item.get("summonerName"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        if !full.is_empty() {
            lobby_players.push(full);
        }
    }

    let (name_res, active_res) = tokio::join!(
        client.get("https://127.0.0.1:2999/liveclientdata/activeplayername").send(),
        client.get("https://127.0.0.1:2999/liveclientdata/activeplayer").send(),
    );

    let active_name = match name_res {
        Ok(r) if r.status().is_success() => r.json::<String>().await.unwrap_or_default(),
        _ => String::new(),
    };

    let (self_hp, gold, level) = match active_res {
        Ok(r) if r.status().is_success() => {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                let hp = v
                    .get("championStats")
                    .and_then(|cs| cs.get("currentHealth"))
                    .and_then(|x| x.as_f64())
                    .map(|x| x.round() as i64)
                    .filter(|&x| (0..=135).contains(&x));
                let g = v.get("currentGold").and_then(|x| x.as_f64()).map(|x| x.round() as i64);
                let l = v.get("level").and_then(|x| x.as_i64());
                (hp, g, l)
            } else {
                (None, None, None)
            }
        }
        _ => (None, None, None),
    };

    Some(LiveClientSnapshot {
        self_riot_id: active_name,
        lobby_players,
        self_hp,
        gold,
        level,
    })
}

fn confirm_stage_candidate(st: &mut ActiveTrackerState, candidate: &str) -> bool {
    let Some(cand_seq) = stage_to_seq(candidate) else {
        return false;
    };
    let needs_confirm = match st.last_stage.as_deref().and_then(stage_to_seq) {
        None => {
            // Early game (Stage 1 or 2) is accepted immediately; mid/late game start (Stage 3+)
            // requires 2 consecutive matching ticks to reject 1-frame OCR noise like "6-6".
            parse_stage_parts(candidate).map(|(s, _)| s >= 3).unwrap_or(true)
        }
        Some(prev_seq) => {
            let delta = cand_seq - prev_seq;
            // Same stage or normal forward progress (+1 or +2 across carousel) is immediate;
            // backward jump or >2-round skip requires 2 consecutive ticks to confirm.
            delta < 0 || delta > 2
        }
    };

    if !needs_confirm {
        st.pending_stage = None;
        st.pending_stage_hits = 0;
        return true;
    }

    if st.pending_stage.as_deref() == Some(candidate) {
        st.pending_stage_hits = st.pending_stage_hits.saturating_add(1);
    } else {
        st.pending_stage = Some(candidate.to_string());
        st.pending_stage_hits = 1;
    }

    if st.pending_stage_hits >= 2 {
        st.pending_stage = None;
        st.pending_stage_hits = 0;
        true
    } else {
        false
    }
}

/// Perform a single round-tracking tick (also called on-demand via `capture_round_now`).
pub async fn capture_round_tick(app: &AppHandle) -> Result<Option<MatchRoundSession>, String> {
    capture_round_tick_internal(app, false, true, true).await
}

async fn capture_round_tick_internal(
    app: &AppHandle,
    fast_ocr: bool,
    return_session: bool,
    in_match: bool,
) -> Result<Option<MatchRoundSession>, String> {
    let now = now_ms();
    let should_poll_live = if in_match {
        let last_fail = ACTIVE_STATE
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.last_live_api_fail_ms))
            .unwrap_or(0);
        // Back off unreachable 127.0.0.1:2999 polling to once per 10s (zero wasted TCP connects on macOS TFT)
        last_fail == 0 || now.saturating_sub(last_fail) >= 10_000
    } else {
        false
    };

    let live = if should_poll_live {
        let res = poll_live_client_api().await;
        if res.is_none() {
            if let Ok(mut guard) = ACTIVE_STATE.lock() {
                if let Some(st) = guard.as_mut() {
                    st.last_live_api_fail_ms = now;
                }
            }
        }
        res
    } else {
        None
    };

    let live_snap = match live {
        Some(snap) => snap,
        None => {
            if !in_match {
                // TFT game window closed — finalize any active session
                let ended_info = {
                    let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(st) = guard.as_mut() {
                        st.missed_live_ticks += 1;
                        if st.missed_live_ticks >= 2 {
                            let sid = st.session_id.clone();
                            let placement = compute_placement(&st.last_lobby_hp, &st.self_short_name);
                            *guard = None;
                            sid.map(|id| (id, placement))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some((sid, placement)) = ended_info {
                    let state = app.state::<AppState>();
                    if let Ok(conn) = state.db.lock() {
                        let _ = db::finish_round_session(&conn, &sid, now_ms(), placement);
                    };
                    hlog!("RoundTracker: session {} ended (est. placement {:?})", sid, placement);
                    let _ = app.emit("round-tracker-updated", &sid);
                }
                return Ok(None);
            }

            // TFT game window IS open, but Live Client API (127.0.0.1:2999) is unavailable.
            // Fall back to active linked player + standalone macOS TFT.log lobby discovery (cached <1ms).
            let active_self = app
                .state::<AppState>()
                .active_player_info
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|p| format!("{}#{}", p.game_name, p.tag_line)))
                .unwrap_or_default();

            let need_tft_log_poll = ACTIVE_STATE
                .lock()
                .ok()
                .map(|g| match g.as_ref() {
                    None => true,
                    Some(st) => st.lobby_players.len() < 8 && now.saturating_sub(st.last_tft_log_poll_ms) >= 5_000,
                })
                .unwrap_or(true);

            let (fallback_lobby, detected_self) = if need_tft_log_poll {
                if let Ok(mut guard) = ACTIVE_STATE.lock() {
                    if let Some(st) = guard.as_mut() {
                        st.last_tft_log_poll_ms = now;
                    }
                }
                let self_arg = if active_self.is_empty() { None } else { Some(active_self.as_str()) };
                crate::lobby::detect_tft_log_lobby_riot_ids(self_arg)
            } else {
                (Vec::new(), None)
            };

            // Prefer the actual local player from TFT.log over whichever profile is open in the dashboard.
            let resolved_self = detected_self.unwrap_or(active_self);

            LiveClientSnapshot {
                self_riot_id: resolved_self,
                lobby_players: fallback_lobby,
                self_hp: None,
                gold: None,
                level: None,
            }
        }
    };

    // Ensure session exists & detect if session metadata needs persisting
    let (session_id, session_started_at, need_session_upsert, self_short, lobby_players, prev_lobby) = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let st = guard.get_or_insert_with(|| ActiveTrackerState {
            session_id: Some(format!("sess_{}", now)),
            started_at: now,
            self_riot_id: live_snap.self_riot_id.clone(),
            self_short_name: short_name(&live_snap.self_riot_id),
            lobby_players: live_snap.lobby_players.clone(),
            last_tft_log_poll_ms: now,
            ..Default::default()
        });
        st.missed_live_ticks = 0;
        let mut dirty = !st.session_persisted;
        if st.lobby_players.len() < live_snap.lobby_players.len() {
            st.lobby_players = live_snap.lobby_players.clone();
            dirty = true;
        }
        // If `live_snap.self_riot_id` is in the lobby while current `st.self_riot_id` is empty or not in the lobby,
        // update `self_riot_id` so the real logged-in account is tracked as `Bạn`.
        let cur_self_in_lobby = !st.self_short_name.is_empty()
            && st.lobby_players.iter().any(|p| norm_name(&short_name(p)) == norm_name(&st.self_short_name));
        let new_self_in_lobby = !live_snap.self_riot_id.is_empty()
            && (st.lobby_players.is_empty()
                || st.lobby_players.iter().any(|p| norm_name(&short_name(p)) == norm_name(&short_name(&live_snap.self_riot_id))));
        if (st.self_riot_id.is_empty() || (!cur_self_in_lobby && new_self_in_lobby))
            && !live_snap.self_riot_id.is_empty()
        {
            st.self_riot_id = live_snap.self_riot_id.clone();
            st.self_short_name = short_name(&live_snap.self_riot_id);
            dirty = true;
        }
        if dirty {
            st.session_persisted = true;
        }
        (
            st.session_id.clone().unwrap_or_else(|| format!("sess_{}", now)),
            st.started_at,
            dirty,
            st.self_short_name.clone(),
            st.lobby_players.clone(),
            st.last_lobby_hp.clone(),
        )
    };

    // Only upsert session record when created or lobby players/self name updated
    if need_session_upsert {
        hlog!(
            "RoundTracker: session {} started/updated (self='{}', lobby={})",
            session_id,
            live_snap.self_riot_id,
            lobby_players.len()
        );
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::upsert_round_session(
                &conn,
                &session_id,
                &live_snap.self_riot_id,
                session_started_at,
                &lobby_players,
            );
        };
    }

    // Run macOS OCR snapshot on blocking thread (skip if TFT game window is off-screen during background ticks)
    let should_ocr = !fast_ocr || process_watcher::is_tft_game_window_on_screen();
    let ocr_payload = if should_ocr {
        tokio::task::spawn_blocking(move || {
            augment_scanner::capture_tft_board_ocr_with_mode(None, None, fast_ocr)
        })
        .await
        .ok()
    } else {
        None
    };

    let (stage_opt, opponent, ocr_gold, ocr_level, xp_text, shop_tokens, lobby_hp, combat_patches, combat_lines) = match ocr_payload {
        Some(p) if p.ok => {
            let st = extract_stage(&p.lines);
            let opp = extract_opponent(&p.lines, &lobby_players, &self_short).unwrap_or_default();
            let g = extract_gold(&p.lines);
            let lv = extract_level(&p.lines);
            let xp = extract_xp(&p.lines);
            let shop = extract_shop_tokens(&p.lines);
            let lhp = extract_lobby_hp(&p.lines, &lobby_players, &self_short, &prev_lobby);
            (st, opp, g, lv, xp, shop, lhp, p.portrait_patches, p.lines)
        }
        Some(p) => {
            let should_log = ACTIVE_STATE
                .lock()
                .ok()
                .and_then(|mut g| {
                    g.as_mut().map(|st| {
                        let ok = now.saturating_sub(st.last_ocr_err_logged_ms) >= 30_000;
                        if ok {
                            st.last_ocr_err_logged_ms = now;
                        }
                        ok
                    })
                })
                .unwrap_or(false);
            if should_log {
                hlog!("RoundTracker: board OCR error: {:?}", p.error);
            }
            (None, String::new(), None, None, String::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new())
        }
        None => (None, String::new(), None, None, String::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new()),
    };

    let stage = match stage_opt {
        Some(s) => {
            let accepted = ACTIVE_STATE
                .lock()
                .ok()
                .and_then(|mut g| {
                    g.as_mut().map(|st| {
                        st.consecutive_stage_misses = 0;
                        confirm_stage_candidate(st, &s)
                    })
                })
                .unwrap_or(true);
            if !accepted {
                return Ok(if return_session {
                    get_active_session_from_db(app, &session_id)
                } else {
                    None
                });
            }
            s
        }
        None => {
            if should_ocr {
                let misses = ACTIVE_STATE
                    .lock()
                    .ok()
                    .and_then(|mut g| {
                        g.as_mut().map(|st| {
                            st.consecutive_stage_misses = st.consecutive_stage_misses.saturating_add(1);
                            st.consecutive_stage_misses
                        })
                    })
                    .unwrap_or(0);
                if misses == 30 || (misses > 30 && misses % 120 == 0) {
                    hlog!("RoundTracker: no stage detected for {} consecutive on-screen ticks", misses);
                }
            }
            return Ok(if return_session {
                get_active_session_from_db(app, &session_id)
            } else {
                None
            });
        }
    };

    let is_pve = is_pve_stage(&stage);
    let is_carousel = is_carousel_stage(&stage);
    let opponent = if is_pve || is_carousel {
        String::new()
    } else {
        opponent
    };

    // During active PvP combat (opponent banner visible), cache Damage Meter portrait patches
    // so Overlay Team Builder can auto-fill the fielded board in 1 click during planning phase.
    if !opponent.is_empty() && !combat_patches.is_empty() {
        let snap = LastCombatBoardSnapshot {
            stage: stage.clone(),
            opponent: opponent.clone(),
            level: live_snap.level.or(ocr_level),
            portrait_patches: combat_patches,
            lines: combat_lines,
            captured_at: now_ms(),
        };
        if let Ok(mut guard) = LAST_COMBAT_BOARD.lock() {
            let should_emit = guard
                .as_ref()
                .map(|prev| prev.stage != snap.stage || prev.portrait_patches.len() < snap.portrait_patches.len())
                .unwrap_or(true);
            *guard = Some(snap);
            if should_emit {
                let _ = app.emit("combat-board-captured", &stage);
            }
        }
    }

    let mut lobby_hp = lobby_hp;
    let self_hp = live_snap
        .self_hp
        .or_else(|| lobby_hp.iter().find(|x| x.is_self).map(|x| x.hp));
    if let Some(hp) = self_hp {
        if let Some(self_entry) = lobby_hp.iter_mut().find(|x| x.is_self) {
            self_entry.hp = hp;
            self_entry.eliminated = hp <= 0;
        }
    }

    let gold = live_snap.gold.or(ocr_gold);
    let level = live_snap.level.or(ocr_level);
    let tick_now = now_ms();

    // Update in-memory state: track stage transitions, per-stage HP baseline, level-ups, and rerolls
    let (hp_delta, result, retro_patch, roll_count, leveled_up, changed, is_new_stage) = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let mut cur_hp_delta: Option<i64> = None;
        let mut cur_result = if is_pve {
            "PVE".to_string()
        } else if is_carousel {
            "CAROUSEL".to_string()
        } else {
            "UNKNOWN".to_string()
        };
        let mut cur_retro: Option<RetroactiveRoundPatch> = None;
        let mut cur_rolls = 0;
        let mut cur_lv_up = false;
        let mut is_dirty = true;
        let mut new_stage = false;
        if let Some(st) = guard.as_mut() {
            let stage_changed = st.last_stage.as_deref() != Some(&stage);
            new_stage = stage_changed;

            let (delta, res, retro) = resolve_round_hp_and_result(
                st,
                &stage,
                stage_changed,
                tick_now,
                self_hp,
                &mut lobby_hp,
            );
            cur_hp_delta = delta;
            cur_result = res;
            cur_retro = retro;

            if stage_changed {
                st.last_stage = Some(stage.clone());
                st.stage_roll_count = 0;
                st.stage_leveled_up = false;
                st.prev_shop_tokens.clear();
                st.last_shop_tokens = shop_tokens.clone();
            } else if detect_real_roll(
                &shop_tokens,
                &st.last_shop_tokens,
                &st.prev_shop_tokens,
                gold,
                st.last_self_gold,
                tick_now,
                st.last_roll_at_ms,
                is_carousel,
            ) {
                st.stage_roll_count += 1;
                st.last_roll_at_ms = tick_now;
                st.prev_shop_tokens = std::mem::replace(&mut st.last_shop_tokens, shop_tokens.clone());
            } else if st.last_shop_tokens.is_empty() && shop_tokens.len() >= 3 {
                st.last_shop_tokens = shop_tokens.clone();
            }

            if let Some(g) = gold {
                st.last_self_gold = Some(g);
            }

            if let Some(lv) = level {
                if let Some(prev_lv) = st.last_self_level {
                    if lv > prev_lv {
                        st.stage_leveled_up = true;
                    }
                }
                st.last_self_level = Some(lv);
            }

            if let Some(hp) = self_hp {
                st.last_self_hp = Some(hp);
            }
            for entry in &lobby_hp {
                st.last_lobby_hp.insert(entry.name.clone(), entry.hp);
            }
            cur_rolls = st.stage_roll_count;
            cur_lv_up = st.stage_leveled_up;

            // Build compact change signature so unchanged ticks skip SQLite writes & frontend IPC events
            let lobby_sig: String = lobby_hp
                .iter()
                .map(|p| format!("{}:{}:{:?}", p.name, p.hp, p.hp_delta))
                .collect::<Vec<_>>()
                .join(",");
            let sig = format!(
                "{}|{}|{}|{:?}|{:?}|{:?}|{:?}|{}|{}|{}|{}",
                stage, cur_result, opponent, self_hp, cur_hp_delta, gold, level, xp_text, cur_rolls, cur_lv_up, lobby_sig
            );
            is_dirty = st.last_persisted_sig != sig;
            if is_dirty {
                st.last_persisted_sig = sig;
            }
        }
        (cur_hp_delta, cur_result, cur_retro, cur_rolls, cur_lv_up, is_dirty, new_stage)
    };

    // Retroactively settle previous PvP round if late combat damage landed right after stage rollover
    if let Some(patch) = retro_patch {
        hlog!(
            "RoundTracker: retroactive LOSS on {} (hp={}, delta={})",
            patch.stage,
            patch.self_hp,
            patch.hp_delta
        );
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::patch_round_outcome(
                &conn,
                &session_id,
                &patch.stage,
                "LOSS",
                Some(patch.self_hp),
                Some(patch.hp_delta),
                &patch.lobby_hp,
            );
        };
        let _ = app.emit("round-tracker-updated", &session_id);
    }

    // Only write to SQLite and notify WebViews when round telemetry actually changed
    if changed {
        if is_new_stage {
            hlog!(
                "RoundTracker: stage {} (result={}, hp={:?}, delta={:?}, gold={:?}, lv={:?}, opp='{}', lobby_hp={})",
                stage,
                result,
                self_hp,
                hp_delta,
                gold,
                level,
                opponent,
                lobby_hp.len()
            );
        }
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::upsert_match_round(
                &conn,
                &session_id,
                &stage,
                &result,
                &opponent,
                self_hp,
                hp_delta,
                gold,
                level,
                &xp_text,
                roll_count,
                leveled_up,
                &lobby_hp,
                tick_now,
            );
        };
        let _ = app.emit("round-tracker-updated", &session_id);
    }

    Ok(if return_session {
        get_active_session_from_db(app, &session_id)
    } else {
        None
    })
}

struct RetroactiveRoundPatch {
    stage: String,
    self_hp: i64,
    hp_delta: i64,
    lobby_hp: Vec<LobbyHpSnapshot>,
}

/// Update per-stage HP baselines on `st`, compute the round's true `hp_delta` and `result`
/// relative to `stage_start_hp` (not tick-to-tick `last_self_hp`), and detect late-arriving
/// combat damage from `prev_stage` within the first 6s of a new stage.
fn resolve_round_hp_and_result(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    now_ms_val: i64,
    self_hp: Option<i64>,
    lobby_hp: &mut [LobbyHpSnapshot],
) -> (Option<i64>, String, Option<RetroactiveRoundPatch>) {
    if stage_changed {
        st.prev_stage = st.last_stage.clone();
        st.prev_stage_start_hp = st.stage_start_hp;
        st.prev_stage_start_lobby_hp = st.stage_start_lobby_hp.clone();
        st.stage_entered_at_ms = now_ms_val;
        st.stage_start_hp = st.last_self_hp.or(self_hp);
        st.pending_hp_drop = None;
        st.pending_hp_heal = None;
        st.stage_start_lobby_hp = if !st.last_lobby_hp.is_empty() {
            st.last_lobby_hp.clone()
        } else {
            lobby_hp.iter().map(|e| (e.name.clone(), e.hp)).collect()
        };
    }

    if st.stage_start_hp.is_none() {
        if let Some(hp) = self_hp {
            st.stage_start_hp = Some(hp);
        }
    }
    for entry in lobby_hp.iter() {
        st.stage_start_lobby_hp.entry(entry.name.clone()).or_insert(entry.hp);
    }

    let elapsed_in_stage_ms = now_ms_val.saturating_sub(st.stage_entered_at_ms);
    let mut retro_patch: Option<RetroactiveRoundPatch> = None;
    let mut hold_unconfirmed_early_drop = false;

    // Combat projectiles or the 1.2s HP OCR cache can land 0.5-5s AFTER the stage badge flips
    // to the next round (or Carousel / PvE). Require confirmation >= 1300ms after first seeing
    // the drop (strictly past Swift's 1.2s Strip 4 cache) so a 1-frame OCR glitch returned twice
    // from cache can NEVER falsely patch `prev_stage` to LOSS.
    const HP_CONFIRM_MIN_MS: i64 = 1_300;
    if elapsed_in_stage_ms <= 8_000 {
        if let Some(prev_stage) = st.prev_stage.clone() {
            if !is_pve_stage(&prev_stage) && !is_carousel_stage(&prev_stage) {
                if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                    if cur < start {
                        match st.pending_hp_drop {
                            Some((pending_hp, first_ms))
                                if pending_hp == cur
                                    && now_ms_val.saturating_sub(first_ms) >= HP_CONFIRM_MIN_MS =>
                            {
                                let prev_delta = st
                                    .prev_stage_start_hp
                                    .map(|ps_start| cur - ps_start)
                                    .unwrap_or(cur - start);
                                let prev_lobby_hp: Vec<LobbyHpSnapshot> = lobby_hp
                                    .iter()
                                    .map(|e| {
                                        let d = st.prev_stage_start_lobby_hp.get(&e.name).map(|s| e.hp - *s);
                                        LobbyHpSnapshot {
                                            name: e.name.clone(),
                                            hp: e.hp,
                                            hp_delta: d,
                                            is_self: e.is_self,
                                            eliminated: e.eliminated,
                                        }
                                    })
                                    .collect();
                                retro_patch = Some(RetroactiveRoundPatch {
                                    stage: prev_stage,
                                    self_hp: cur,
                                    hp_delta: prev_delta,
                                    lobby_hp: prev_lobby_hp,
                                });
                                st.stage_start_hp = Some(cur);
                                st.pending_hp_drop = None;
                                for entry in lobby_hp.iter() {
                                    if let Some(s_hp) = st.stage_start_lobby_hp.get_mut(&entry.name) {
                                        if entry.hp < *s_hp {
                                            *s_hp = entry.hp;
                                        }
                                    }
                                }
                            }
                            Some((pending_hp, _)) if pending_hp == cur => {
                                // Still within 1.2s Swift cache window: hold off until an independent OCR confirms
                                hold_unconfirmed_early_drop = true;
                            }
                            _ => {
                                st.pending_hp_drop = Some((cur, now_ms_val));
                                hold_unconfirmed_early_drop = true;
                            }
                        }
                    } else {
                        st.pending_hp_drop = None;
                    }
                }
            }
        }
    } else {
        st.pending_hp_drop = None;
    }

    let is_pve = is_pve_stage(stage);
    let is_carousel = is_carousel_stage(stage);

    // Pre-combat healing augments (e.g. Tiny Titans +30, Metabolic Accelerator +2) during planning
    // raise the baseline only after >= 1300ms confirmation (strictly past Swift's 1.2s Strip 4 cache).
    if !is_pve && !is_carousel && elapsed_in_stage_ms <= 25_000 {
        if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
            if cur > start && cur <= start + 35 {
                match st.pending_hp_heal {
                    Some((pending_hp, first_ms))
                        if pending_hp == cur
                            && now_ms_val.saturating_sub(first_ms) >= HP_CONFIRM_MIN_MS =>
                    {
                        st.stage_start_hp = Some(cur);
                        st.pending_hp_heal = None;
                    }
                    Some((pending_hp, _)) if pending_hp == cur => {}
                    _ => {
                        st.pending_hp_heal = Some((cur, now_ms_val));
                    }
                }
            } else {
                st.pending_hp_heal = None;
            }
        }
    } else {
        st.pending_hp_heal = None;
    }

    for entry in lobby_hp.iter_mut() {
        entry.hp_delta = st.stage_start_lobby_hp.get(&entry.name).map(|start| entry.hp - *start);
    }

    let hp_delta = if hold_unconfirmed_early_drop {
        Some(0)
    } else {
        match (self_hp, st.stage_start_hp) {
            (Some(cur), Some(start)) => Some(cur - start),
            _ => None,
        }
    };

    let result = if is_pve {
        "PVE".to_string()
    } else if is_carousel {
        "CAROUSEL".to_string()
    } else if let Some(delta) = hp_delta {
        if delta < 0 {
            "LOSS".to_string()
        } else if elapsed_in_stage_ms >= 25_000 {
            "WIN".to_string()
        } else {
            // Still in planning phase: don't prematurely mark a PvP round WIN before combat
            "UNKNOWN".to_string()
        }
    } else {
        "UNKNOWN".to_string()
    };

    (hp_delta, result, retro_patch)
}

fn compute_placement(lobby_hp: &HashMap<String, i64>, self_short: &str) -> Option<i64> {
    if lobby_hp.is_empty() || self_short.is_empty() {
        return None;
    }
    let self_norm = norm_name(self_short);
    let self_hp = lobby_hp
        .iter()
        .find(|(k, _)| norm_name(k) == self_norm)
        .map(|(_, v)| *v)?;
    let higher = lobby_hp.values().filter(|&&hp| hp > self_hp).count();
    Some((higher as i64) + 1)
}

fn get_active_session_from_db(app: &AppHandle, session_id: &str) -> Option<MatchRoundSession> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().ok()?;
    db::get_round_session_by_id(&conn, session_id).ok().flatten()
}

pub fn get_active_session_id() -> Option<String> {
    ACTIVE_STATE
        .lock()
        .ok()
        .and_then(|g| g.as_ref().and_then(|s| s.session_id.clone()))
}

/// Spawn background round tracker that automatically records round telemetry while TFT is running.
pub fn spawn_round_tracker(app: AppHandle, running: Arc<AtomicBool>) {
    tauri::async_runtime::spawn(async move {
        hlog!("RoundTracker: background service started");
        while running.load(Ordering::Relaxed) {
            #[cfg(target_os = "macos")]
            let in_match = process_watcher::get_tft_game_window_id().is_some();
            #[cfg(not(target_os = "macos"))]
            let in_match = process_watcher::is_tft_process_running();

            if in_match {
                let _ = capture_round_tick_internal(&app, true, false, true).await;
                let burst_mode = ACTIVE_STATE
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| now_ms().saturating_sub(s.last_roll_at_ms) < 6000))
                    .unwrap_or(false);
                // 1000ms normal (non-shop .accurate HUD strips are independently throttled at 1.2-2.0s in Swift),
                // 250ms during roll-down burst (only .fast shop strip ~6.5ms runs on change, maxFrameAge=200ms).
                let sleep_ms = if burst_mode { 250 } else { 1000 };
                tokio::time::sleep(Duration::from_millis(sleep_ms)).await;
            } else {
                // If TFT match ended while a session was active, finalize it
                let active_sid = get_active_session_id();
                if active_sid.is_some() {
                    let _ = capture_round_tick_internal(&app, true, false, false).await;
                }
                tokio::time::sleep(Duration::from_secs(6)).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(text: &str, x: f64, y: f64) -> BoardOcrLine {
        BoardOcrLine {
            text: text.to_string(),
            x,
            y,
            w: 0.05,
            h: 0.03,
            confidence: 0.9,
        }
    }

    #[test]
    fn extract_stage_requires_token_boundaries() {
        // Should reject digit-dash-digit embedded inside a username or score
        assert_eq!(extract_stage(&[line("Player6-6", 0.45, 0.05)]), None);
        assert_eq!(extract_stage(&[line("12-34", 0.45, 0.05)]), None);
        assert_eq!(extract_stage(&[line("1-6", 0.45, 0.05)]), None); // Stage 1 only has 1-1..1-4

        // Should accept standalone stage tokens and prefixed labels
        assert_eq!(extract_stage(&[line("2-1", 0.42, 0.04)]), Some("2-1".into()));
        assert_eq!(extract_stage(&[line("Stage 3-2", 0.42, 0.04)]), Some("3-2".into()));
        assert_eq!(extract_stage(&[line("1-4", 0.42, 0.04)]), Some("1-4".into()));
    }

    #[test]
    fn confirm_stage_rejects_single_frame_late_glitch() {
        let mut st = ActiveTrackerState::default();
        // Single-frame "6-6" at match start must be rejected
        assert!(!confirm_stage_candidate(&mut st, "6-6"));
        // Normal early stage accepted immediately
        assert!(confirm_stage_candidate(&mut st, "1-3"));
        st.last_stage = Some("1-3".into());
        // Normal progression accepted immediately
        assert!(confirm_stage_candidate(&mut st, "1-4"));
        st.last_stage = Some("1-4".into());
        assert!(confirm_stage_candidate(&mut st, "2-1"));
        st.last_stage = Some("2-1".into());
        // Sudden 1-frame jump to 6-6 rejected
        assert!(!confirm_stage_candidate(&mut st, "6-6"));
        // Confirmed on 2nd consecutive tick (e.g. after long alt-tab)
        assert!(confirm_stage_candidate(&mut st, "6-6"));
    }

    #[test]
    fn extract_lobby_hp_emits_self_when_lobby_empty() {
        let lines = vec![line("88", 0.92, 0.35)];
        let prev = HashMap::new();
        let snaps = extract_lobby_hp(&lines, &[], "bear1", &prev);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].name, "bear1");
        assert_eq!(snaps[0].hp, 88);
        assert!(snaps[0].is_self);
    }

    #[test]
    fn pve_and_carousel_stage_classification() {
        assert!(is_pve_stage("1-2"));
        assert!(is_pve_stage("1-4"));
        assert!(is_pve_stage("2-7"));
        assert!(is_pve_stage("4-7"));
        assert!(!is_pve_stage("2-1"));
        assert!(!is_pve_stage("2-4"));

        assert!(is_carousel_stage("2-4"));
        assert!(is_carousel_stage("3-4"));
        assert!(is_carousel_stage("5-4"));
        assert!(!is_carousel_stage("1-4"));
        assert!(!is_carousel_stage("2-7"));
    }

    #[test]
    fn extract_opponent_ignores_short_name_substrings() {
        let lobby = vec!["ai#VN2".to_string(), "da#VN2".to_string(), "ProPlayer#VN2".to_string()];
        // "Quái" contains "ai" and "Người Đá" contains "da" — neither should match 2-char names
        assert_eq!(extract_opponent(&[line("Quai Vat", 0.5, 0.05)], &lobby, "self"), None);
        assert_eq!(extract_opponent(&[line("Nguoi Da", 0.5, 0.05)], &lobby, "self"), None);
        // Exact match for short name still works
        assert_eq!(extract_opponent(&[line("ai", 0.5, 0.05)], &lobby, "self"), Some("ai".into()));
        // Normal player name still matches
        assert_eq!(
            extract_opponent(&[line("vs ProPlayer", 0.5, 0.05)], &lobby, "self"),
            Some("ProPlayer".into())
        );
    }

    #[test]
    fn detect_real_roll_rejects_ocr_jitter_and_oscillation() {
        let shop_a: Vec<String> = ["ahri", "garen", "kaisa", "leesin", "yasuo"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        // 1-char OCR jitter on 2 slots must NOT count as a roll
        let jitter: Vec<String> = ["ahri", "garen", "kalsa", "ieesin", "yasuo"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert!(!detect_real_roll(&jitter, &shop_a, &[], Some(40), Some(40), 5000, 0, false));

        // Real 5-slot refresh with gold drop counts as a roll
        let shop_b: Vec<String> = ["akali", "caitlyn", "ezreal", "lux", "vi"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert!(detect_real_roll(&shop_b, &shop_a, &[], Some(38), Some(40), 5000, 0, false));

        // Oscillating back to shop_a (A -> B -> A flicker) must be rejected
        assert!(!detect_real_roll(&shop_a, &shop_b, &shop_a, Some(38), Some(38), 6500, 5000, false));
    }

    #[test]
    fn extract_lobby_hp_does_not_spike_self_to_unmatched_top_player() {
        let lobby = vec!["PlayDuo#2003".to_string(), "Xannie#1210".to_string(), "bear1#6969".to_string()];
        // PlayDuo's name failed OCR so 94 is unmatched at top; bear1's real HP is 23 below.
        let lines = vec![
            line("94", 0.92, 0.20),
            line("Xannie", 0.82, 0.35),
            line("55", 0.92, 0.35),
            line("23", 0.92, 0.50),
        ];
        let mut prev = HashMap::new();
        prev.insert("PlayDuo".to_string(), 94);
        prev.insert("Xannie".to_string(), 55);
        prev.insert("bear1".to_string(), 33);

        let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &prev);
        let self_snap = snaps.iter().find(|s| s.is_self).unwrap();
        assert_eq!(self_snap.hp, 23);
    }

    fn line_h(text: &str, x: f64, y: f64, h: f64) -> BoardOcrLine {
        BoardOcrLine {
            text: text.to_string(),
            x,
            y,
            w: 0.03,
            h,
            confidence: 0.95,
        }
    }

    #[test]
    fn extract_lobby_hp_uses_enlarged_self_font_and_ignores_damage_meter_and_level_badges() {
        let lobby = vec![
            "PlayerA#VN2".to_string(),
            "PlayerB#VN2".to_string(),
            "PlayerC#VN2".to_string(),
            "bear1#6969".to_string(),
        ];
        // PlayerA's name failed OCR so their 85 HP is unmatched and equals bear1's prev HP (85).
        // Meanwhile bear1 actually lost and dropped to 72 with TFT's enlarged bold font (h=0.028 vs 0.014).
        // Also include noise: Vietnam 18+ badge at y=0.08, Damage Meter "84" at x=0.80, and level badge "5" at x=0.985.
        let lines = vec![
            line_h("18", 0.89, 0.08, 0.025),
            line_h("84", 0.80, 0.35, 0.015),
            line_h("85", 0.95, 0.20, 0.014),
            line_h("5", 0.985, 0.21, 0.010),
            line_h("PlayerB", 0.89, 0.30, 0.014),
            line_h("80", 0.95, 0.30, 0.014),
            line_h("PlayerC", 0.89, 0.40, 0.014),
            line_h("76", 0.95, 0.40, 0.014),
            line_h("72", 0.935, 0.50, 0.028), // enlarged self HP
        ];
        let mut prev = HashMap::new();
        prev.insert("PlayerA".to_string(), 85);
        prev.insert("PlayerB".to_string(), 80);
        prev.insert("PlayerC".to_string(), 76);
        prev.insert("bear1".to_string(), 85);

        let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &prev);
        let self_snap = snaps.iter().find(|s| s.is_self).unwrap();
        assert_eq!(self_snap.hp, 72);
    }

    #[test]
    fn loss_persists_across_subsequent_ticks_in_same_stage() {
        let mut st = ActiveTrackerState::default();
        st.last_stage = Some("1-4".into());
        st.last_self_hp = Some(100);
        st.last_lobby_hp.insert("bear1".into(), 100);

        let snap = |hp: i64| {
            vec![LobbyHpSnapshot {
                name: "bear1".into(),
                hp,
                hp_delta: None,
                is_self: true,
                eliminated: hp <= 0,
            }]
        };

        // Tick 1: enter 2-1 planning at 100 HP (UNKNOWN until combat window, not prematurely WIN)
        let mut l1 = snap(100);
        let (d1, r1, retro1) = resolve_round_hp_and_result(&mut st, "2-1", true, 10_000, Some(100), &mut l1);
        st.last_stage = Some("2-1".into());
        st.last_self_hp = Some(100);
        st.last_lobby_hp.insert("bear1".into(), 100);
        assert_eq!(d1, Some(0));
        assert_eq!(r1, "UNKNOWN");
        assert!(retro1.is_none());

        // Tick 2: combat ends on 2-1, HP drops 100 -> 92
        let mut l2 = snap(92);
        let (d2, r2, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 50_000, Some(92), &mut l2);
        st.last_self_hp = Some(92);
        st.last_lobby_hp.insert("bear1".into(), 92);
        assert_eq!(d2, Some(-8));
        assert_eq!(r2, "LOSS");
        assert_eq!(l2[0].hp_delta, Some(-8));

        // Tick 3: 1s later, still on 2-1 at 92 HP — MUST stay LOSS with delta -8 (NOT overwritten to WIN!)
        let mut l3 = snap(92);
        let (d3, r3, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 51_000, Some(92), &mut l3);
        assert_eq!(d3, Some(-8));
        assert_eq!(r3, "LOSS");
        assert_eq!(l3[0].hp_delta, Some(-8));

        // Tick 4: transition to 2-2 at 92 HP — new baseline is 92, planning starts UNKNOWN
        let mut l4 = snap(92);
        let (d4, r4, retro4) = resolve_round_hp_and_result(&mut st, "2-2", true, 55_000, Some(92), &mut l4);
        st.last_stage = Some("2-2".into());
        assert_eq!(d4, Some(0));
        assert_eq!(r4, "UNKNOWN");
        assert!(retro4.is_none());

        // Tick 5: after planning/combat (>= 25s into 2-2) with 0 HP lost -> WIN
        let mut l5 = snap(92);
        let (d5, r5, _) = resolve_round_hp_and_result(&mut st, "2-2", false, 85_000, Some(92), &mut l5);
        assert_eq!(d5, Some(0));
        assert_eq!(r5, "WIN");
    }

    #[test]
    fn late_damage_after_stage_rollover_retroactively_patches_prev_pvp_round() {
        let mut st = ActiveTrackerState::default();
        st.last_stage = Some("2-3".into());
        st.stage_start_hp = Some(92);
        st.last_self_hp = Some(92);
        st.stage_start_lobby_hp.insert("bear1".into(), 92);
        st.last_lobby_hp.insert("bear1".into(), 92);

        let mut l1 = vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp: 92,
            hp_delta: None,
            is_self: true,
            eliminated: false,
        }];
        // Stage flips to 2-4 Carousel before HP OCR refreshes
        let (_, r1, retro1) = resolve_round_hp_and_result(&mut st, "2-4", true, 100_000, Some(92), &mut l1);
        st.last_stage = Some("2-4".into());
        assert_eq!(r1, "CAROUSEL");
        assert!(retro1.is_none());

        // 1.5s into 2-4, HP OCR first sees 84 -> held to guard against 1-frame OCR glitches
        let mut l2 = vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp: 84,
            hp_delta: None,
            is_self: true,
            eliminated: false,
        }];
        let (d2, r2, retro2) = resolve_round_hp_and_result(&mut st, "2-4", false, 101_500, Some(84), &mut l2);
        st.last_self_hp = Some(84);
        assert_eq!(r2, "CAROUSEL");
        assert_eq!(d2, Some(0));
        assert!(retro2.is_none());

        // 2.5s into 2-4 (only 1000ms later, still inside Swift's 1.2s cache) -> MUST STILL HOLD!
        let mut l2b = vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp: 84,
            hp_delta: None,
            is_self: true,
            eliminated: false,
        }];
        let (d2b, _, retro2b) = resolve_round_hp_and_result(&mut st, "2-4", false, 102_500, Some(84), &mut l2b);
        assert_eq!(d2b, Some(0));
        assert!(retro2b.is_none(), "must not confirm within 1.2s Swift OCR cache window");

        // 3.0s into 2-4 (1500ms after first seeing 84, strictly past 1.2s cache) -> retroactively patches 2-3 to LOSS (-8)!
        let mut l3 = vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp: 84,
            hp_delta: None,
            is_self: true,
            eliminated: false,
        }];
        let (d3, r3, retro3) = resolve_round_hp_and_result(&mut st, "2-4", false, 103_000, Some(84), &mut l3);
        assert_eq!(r3, "CAROUSEL");
        assert_eq!(d3, Some(0)); // 2-4 baseline advanced cleanly to 84
        let patch = retro3.expect("2-3 must be retroactively patched to LOSS after independent OCR confirmation");
        assert_eq!(patch.stage, "2-3");
        assert_eq!(patch.self_hp, 84);
        assert_eq!(patch.hp_delta, -8);
    }

    #[test]
    fn single_frame_ocr_glitch_does_not_cause_false_loss_or_retro_patch() {
        let mut st = ActiveTrackerState::default();
        st.last_stage = Some("2-1".into());
        st.stage_start_hp = Some(80);
        st.last_self_hp = Some(80);
        st.stage_start_lobby_hp.insert("bear1".into(), 80);
        st.last_lobby_hp.insert("bear1".into(), 80);

        let mk = |hp: i64| {
            vec![LobbyHpSnapshot {
                name: "bear1".into(),
                hp,
                hp_delta: None,
                is_self: true,
                eliminated: false,
            }]
        };

        // Enter 2-2 at 80 HP
        let mut l1 = mk(80);
        resolve_round_hp_and_result(&mut st, "2-2", true, 50_000, Some(80), &mut l1);
        st.last_stage = Some("2-2".into());

        // 1-frame downward glitch to 72 at 51.5s, even returned from cache at 52.5s -> must NOT patch 2-1 or mark 2-2 LOSS
        let mut l2 = mk(72);
        let (d2, r2, retro2) = resolve_round_hp_and_result(&mut st, "2-2", false, 51_500, Some(72), &mut l2);
        st.last_self_hp = Some(72);
        assert_eq!(d2, Some(0));
        assert_eq!(r2, "UNKNOWN");
        assert!(retro2.is_none());

        let mut l2b = mk(72);
        let (d2b, r2b, retro2b) = resolve_round_hp_and_result(&mut st, "2-2", false, 52_500, Some(72), &mut l2b);
        assert_eq!(d2b, Some(0));
        assert_eq!(r2b, "UNKNOWN");
        assert!(retro2b.is_none());

        // Next fresh OCR tick recovers to 80 HP -> stays UNKNOWN during planning
        let mut l3 = mk(80);
        let (d3, r3, retro3) = resolve_round_hp_and_result(&mut st, "2-2", false, 53_000, Some(80), &mut l3);
        st.last_self_hp = Some(80);
        assert_eq!(d3, Some(0));
        assert_eq!(r3, "UNKNOWN");
        assert!(retro3.is_none());

        // 1-frame upward glitch to 95 during planning (even cached 1s later) -> must NOT raise baseline to 95
        let mut l4 = mk(95);
        resolve_round_hp_and_result(&mut st, "2-2", false, 60_000, Some(95), &mut l4);
        st.last_self_hp = Some(95);
        let mut l4b = mk(95);
        resolve_round_hp_and_result(&mut st, "2-2", false, 61_000, Some(95), &mut l4b);
        // Next fresh tick back to 80 after 25s -> must STILL be WIN (0), NOT LOSS (-15)!
        let mut l5 = mk(80);
        let (d5, r5, _) = resolve_round_hp_and_result(&mut st, "2-2", false, 76_000, Some(80), &mut l5);
        assert_eq!(d5, Some(0));
        assert_eq!(r5, "WIN");
    }

    #[test]
    fn pre_combat_heal_augment_then_loss_still_records_loss() {
        let mut st = ActiveTrackerState::default();
        st.last_stage = Some("1-4".into());
        st.last_self_hp = Some(100);
        st.last_lobby_hp.insert("bear1".into(), 100);

        let mk = |hp: i64| {
            vec![LobbyHpSnapshot {
                name: "bear1".into(),
                hp,
                hp_delta: None,
                is_self: true,
                eliminated: false,
            }]
        };

        // Enter 2-1 at 100 HP
        let mut l1 = mk(100);
        resolve_round_hp_and_result(&mut st, "2-1", true, 10_000, Some(100), &mut l1);
        st.last_stage = Some("2-1".into());

        // Pick Tiny Titans (+30 HP) during 2-1 planning -> confirmed after >= 1.3s independent OCR
        let mut l2 = mk(130);
        resolve_round_hp_and_result(&mut st, "2-1", false, 18_000, Some(130), &mut l2);
        st.last_self_hp = Some(130);
        let mut l2b = mk(130);
        let (d2, r2, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 19_500, Some(130), &mut l2b);
        assert_eq!(d2, Some(0));
        assert_eq!(r2, "UNKNOWN");

        // Lose combat on 2-1 -> 122 HP (-8)
        let mut l3 = mk(122);
        let (d3, r3, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 55_000, Some(122), &mut l3);
        assert_eq!(d3, Some(-8));
        assert_eq!(r3, "LOSS");
    }

    #[test]
    fn extract_gold_xp_shop_and_hp_handle_non_16_9_and_punctuation() {
        // 16:10 MacBook (x=0.436) and 5:4 (x=0.422) gold badges
        assert_eq!(extract_gold(&[line("• 4", 0.436, 0.821)]), Some(4));
        assert_eq!(extract_gold(&[line("9 7,", 0.422, 0.821)]), Some(7));
        // 5:4 XP indicator at x=0.108
        assert_eq!(extract_xp(&[line("2/6", 0.108, 0.825)]), "2/6");
        // Shop excludes trait rows (y=0.916, 0.941) and strips leading cost digit ("1 Udyr")
        let shop = extract_shop_tokens(&[
            line("Draconic", 0.46, 0.916),
            line("Skirmisher", 0.46, 0.941),
            line("Vayne", 0.226, 0.970),
            line("1 Udyr", 0.462, 0.968),
            line("2 Senna", 0.568, 0.968),
        ]);
        assert_eq!(shop, vec!["senna", "udyr", "vayne"]);
        // Trailing comma on HP ("100,") and no 100 HP fabrication for unseen players
        let lobby = vec!["PlayerA#VN2".to_string(), "Unseen#VN2".to_string(), "bear1#6969".to_string()];
        let lines = vec![
            line_h("PlayerA", 0.89, 0.20, 0.014),
            line_h("100,", 0.95, 0.20, 0.014),
            line_h("88", 0.935, 0.45, 0.028),
        ];
        let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &HashMap::new());
        assert_eq!(snaps.len(), 2, "unseen player must not be fabricated as 100 HP");
        assert!(snaps.iter().any(|s| s.name == "PlayerA" && s.hp == 100));
        assert!(snaps.iter().any(|s| s.is_self && s.hp == 88));
    }

    #[test]
    fn enlarged_self_hp_works_with_two_players_and_ignores_left_augment_text() {
        let lobby = vec!["Enemy#VN2".to_string(), "bear1#6969".to_string()];
        // Unrelated augment card text at x=0.75 on same y as enlarged self HP (0.55) must not block self detection
        let lines = vec![
            line_h("Enemy", 0.90, 0.25, 0.012),
            line_h("44", 0.95, 0.25, 0.011),
            line_h("hoan chinh", 0.75, 0.55, 0.018),
            line_h("19", 0.935, 0.55, 0.020),
        ];
        let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &HashMap::new());
        let self_snap = snaps.iter().find(|s| s.is_self).unwrap();
        assert_eq!(self_snap.hp, 19);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn real_screenshot_extracts_enlarged_self_hp_98() {
        let img = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../docs/images/overlay-augments.jpg");
        if !img.exists() {
            return;
        }
        let payload = augment_scanner::capture_tft_board_ocr_with_mode(img.to_str(), Some("vi"), true);
        assert!(payload.ok, "OCR failed: {:?}", payload.error);
        let lobby = vec![
            "Style Of Me#VN2".to_string(),
            "cheese n chill#VN2".to_string(),
            "Hi Im Thuận#VN2".to_string(),
            "Vinxi#VN2".to_string(),
            "Shigetora#VN2".to_string(),
            "bear1#6969".to_string(),
        ];
        let snaps = extract_lobby_hp(&payload.lines, &lobby, "bear1", &HashMap::new());
        let self_snap = snaps.iter().find(|s| s.is_self).expect("self_snap missing");
        assert_eq!(self_snap.hp, 98, "expected enlarged self HP 98 from overlay-augments.jpg");
    }
}
