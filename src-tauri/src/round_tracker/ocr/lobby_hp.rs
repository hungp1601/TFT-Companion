//! HP of the eight players in the sidebar.

use std::collections::HashMap;

use crate::augment_scanner::BoardOcrLine;
use crate::db::LobbyHpSnapshot;

use super::{norm_name, parse_stage_parts, score_lobby_name_match, short_name};

pub(in crate::round_tracker) fn parse_ocr_hp_token(raw: &str) -> Option<i64> {
    let t = raw.trim().trim_matches(|c: char| matches!(c, '.' | ',' | ':' | ';'));
    if t.is_empty() || t.len() > 3 {
        return None;
    }
    if t.chars().all(|c| c.is_ascii_digit()) {
        return t.parse::<i64>().ok().filter(|&hp| (0..=135).contains(&hp));
    }
    // Recover common Vision OCR digit confusions on HP badges (e.g. "10O", "I00", "l00" -> 100)
    // ONLY when at least one character is already an ASCII digit (so real words like "OIL" are never parsed).
    if t.chars().any(|c| c.is_ascii_digit()) {
        let fixed: String = t
            .chars()
            .map(|c| match c {
                'O' | 'o' => '0',
                'I' | 'l' | '|' => '1',
                _ => c,
            })
            .collect();
        if fixed.chars().all(|c| c.is_ascii_digit()) {
            return fixed.parse::<i64>().ok().filter(|&hp| (0..=135).contains(&hp));
        }
    }
    None
}

/// Largest HP an opponent can regain between two reads (healing augments top out around +30).
const MAX_OPPONENT_HEAL: i64 = 35;

/// Left edge of your own HP number; the opponents' numbers start at x >= 0.95.
const SELF_HP_COLUMN: (f64, f64) = (0.925, 0.945);

#[derive(Debug, Clone)]
struct HpCandidate {
    x: f64,
    y: f64,
    h: f64,
    hp: i64,
}

/// A unit's info panel is open over the sidebar. Its numbers are the unit's stats, never HP (seen
/// live: Malzahar's 69 magic resist, then a spell cost of 10, became the player's HP). Only that
/// panel shows percentages and "current / max" bars there; one such line could be a misread name.
fn unit_panel_covers_sidebar(sidebar: &[&BoardOcrLine]) -> bool {
    let is_stat = |text: &str| {
        let digit_before = |sep: char| {
            text.split(sep)
                .rev()
                .skip(1)
                .any(|part| part.trim_end().ends_with(|c: char| c.is_ascii_digit()))
        };
        digit_before('%') || (digit_before('/') && !text.chars().any(char::is_alphabetic))
    };
    sidebar.iter().filter(|l| l.x >= 0.85 && is_stat(l.text.trim())).count() >= 2
}

#[cfg(test)]
pub(in crate::round_tracker) fn extract_lobby_hp(
    lines: &[BoardOcrLine],
    lobby_players: &[String],
    self_short: &str,
    prev_lobby_hp: &HashMap<String, i64>,
) -> Vec<LobbyHpSnapshot> {
    extract_lobby_hp_for_stage(lines, lobby_players, self_short, prev_lobby_hp, None)
}

#[cfg(test)]
pub(in crate::round_tracker) fn extract_lobby_hp_for_stage(
    lines: &[BoardOcrLine],
    lobby_players: &[String],
    self_short: &str,
    prev_lobby_hp: &HashMap<String, i64>,
    stage: Option<&str>,
) -> Vec<LobbyHpSnapshot> {
    extract_lobby_hp_reading(lines, lobby_players, self_short, prev_lobby_hp, stage).0
}

/// Lobby HP snapshot for this frame, whether YOUR HP was actually read from it, and the names of
/// every row whose HP was read. Rows not read this frame (yours included) carry their previous
/// value, so the snapshot alone cannot tell a fresh reading from a stale one (e.g. a row that lost
/// its HP digits after elimination).
pub(in crate::round_tracker) fn extract_lobby_hp_reading(
    lines: &[BoardOcrLine],
    lobby_players: &[String],
    self_short: &str,
    prev_lobby_hp: &HashMap<String, i64>,
    stage: Option<&str>,
) -> (Vec<LobbyHpSnapshot>, bool, Vec<String>) {
    let is_stage1 = stage
        .and_then(parse_stage_parts)
        .map(|(s, _)| s == 1)
        .unwrap_or(false);
    let max_self_drop: i64 = if is_stage1 { 20 } else { 45 };
    // Right sidebar holds the 8 tactician portraits + names + HP (x >= 0.74, y: 0.13..0.90).
    // Raising y floor to 0.13 excludes the top-right 18+ warning / HUD buttons.
    let sidebar: Vec<&BoardOcrLine> = lines
        .iter()
        .filter(|l| l.x >= 0.74 && l.y >= 0.13 && l.y <= 0.90)
        .collect();

    if sidebar.is_empty() || unit_panel_covers_sidebar(&sidebar) {
        return (Vec::new(), false, Vec::new());
    }

    let mut hp_lines: Vec<HpCandidate> = Vec::new();
    let mut name_lines: Vec<(f64, f64, String)> = Vec::new();
    let mut matched: HashMap<String, i64> = HashMap::new();

    for l in &sidebar {
        let t = l.text.trim();
        if let Some(hp) = parse_ocr_hp_token(t) {
            // Standalone HP numbers sit on the far right (x >= 0.88), excluding the
            // Damage Meter (x ~ 0.75..0.85), player name column, and tiny portrait level badges (x >= 0.975, <= 10).
            if l.x < 0.88 {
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
        // Handle merged "PlayerName 73" on a single OCR line
        let parts: Vec<&str> = t.split_whitespace().collect();
        if parts.len() >= 2 {
            if let Some(last) = parts.last() {
                if let Some(hp) = parse_ocr_hp_token(last) {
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
        if t.len() >= 2 {
            name_lines.push((l.x, l.y, t.to_string()));
        }
    }

    if hp_lines.is_empty() {
        return (Vec::new(), false, Vec::new());
    }

    let self_norm = norm_name(self_short);
    // Canonicalize self key to match `lobby_players` casing so `matched.get(&name)` never misses due to case mismatch.
    let canonical_self = if !self_norm.is_empty() {
        lobby_players
            .iter()
            .map(|p| short_name(p))
            .find(|n| norm_name(n) == self_norm)
            .unwrap_or_else(|| self_short.to_string())
    } else {
        String::new()
    };
    let prev_self_lookup = || -> Option<i64> {
        prev_lobby_hp
            .get(&canonical_self)
            .or_else(|| prev_lobby_hp.get(self_short))
            .or_else(|| {
                if self_norm.is_empty() {
                    None
                } else {
                    prev_lobby_hp
                        .iter()
                        .find(|(k, _)| norm_name(k) == self_norm)
                        .map(|(_, v)| v)
                }
            })
            .copied()
    };
    let mut used_hp_indices = std::collections::HashSet::new();

    // 1. Identify YOUR OWN row FIRST using TFT's visual layout:
    // TFT renders your own row in the right sidebar with an enlarged bold HP font (~1.6x-2.2x taller
    // than every other player's HP) and NO name text next to it. Reserving it before matching
    // neighbor names prevents adjacent players from stealing your HP and stops other unmatched
    // players from hijacking your HP when you lose a round.
    if !canonical_self.is_empty() && hp_lines.len() >= 2 {
        let mut heights: Vec<f64> = hp_lines.iter().map(|c| c.h).collect();
        heights.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let ref_h = if heights.len() == 2 {
            heights[0]
        } else {
            heights[heights.len() / 2]
        };
        if ref_h > 0.001 {
            let prev_self = prev_self_lookup();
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
                        // On Stage 1 PvE, dropping below 55 HP from >= 75 is physically impossible (rejects 100->7/10).
                        // On Stage 2+, do NOT hard-drop out-of-window enlarged self HP (prevents deadlock after
                        // Alt-Tab > 45 HP loss or a bad mid-game initial read); sanitize_self_hp confirms after 1.3s.
                        if is_stage1 {
                            c.hp <= prev + 35 && prev - c.hp <= max_self_drop
                        } else {
                            true
                        }
                    } else if is_stage1 {
                        c.hp >= 50
                    } else {
                        true
                    }
                })
                .max_by(|(_, a), (_, b)| {
                    if let Some(prev) = prev_self {
                        let a_in = a.hp <= prev + 35 && prev - a.hp <= max_self_drop;
                        let b_in = b.hp <= prev + 35 && prev - b.hp <= max_self_drop;
                        // Prefer in-window candidates first, then closest to previous HP
                        a_in.cmp(&b_in)
                            .then_with(|| (prev - b.hp).abs().cmp(&(prev - a.hp).abs()))
                            .then_with(|| a.h.partial_cmp(&b.h).unwrap_or(std::cmp::Ordering::Equal))
                    } else {
                        a.h.partial_cmp(&b.h).unwrap_or(std::cmp::Ordering::Equal)
                    }
                });

            if let Some((idx, cand)) = enlarged_self {
                used_hp_indices.insert(idx);
                matched.insert(canonical_self.clone(), cand.hp);
            }
        }
    }

    // 1b. Small windows: the opponents' tiny HP numbers often go unread, which leaves nothing to
    // compare font sizes with. Your number also sits further left than theirs, on a row without a
    // name. The Damage Meter is the only view that names you: there your HP is above that name and
    // the numbers below it are damage.
    if !canonical_self.is_empty() && !matched.contains_key(&canonical_self) {
        let own_name_y = name_lines
            .iter()
            .filter(|(nx, _, n)| *nx >= SELF_HP_COLUMN.0 - 0.04 && norm_name(n) == self_norm)
            .map(|(_, ny, _)| *ny)
            .reduce(f64::min);
        let has_name = |c: &HpCandidate| {
            name_lines
                .iter()
                .any(|(nx, ny, _)| *nx >= 0.82 && *nx < c.x && (*ny - c.y).abs() <= 0.025)
        };
        let named_column = hp_lines.iter().filter(|c| has_name(c)).map(|c| c.x).reduce(f64::min);
        let prev_self = prev_self_lookup();
        let mut own = hp_lines.iter().enumerate().filter(|(idx, c)| {
            !used_hp_indices.contains(idx)
                && c.x >= SELF_HP_COLUMN.0
                && c.x <= SELF_HP_COLUMN.1
                && !has_name(c)
                && named_column.map_or(true, |x| c.x <= x - 0.006)
                && own_name_y.map_or(true, |y| c.y < y)
                && (!is_stage1 || prev_self.map_or(c.hp >= 50, |p| c.hp <= p + 35 && p - c.hp <= max_self_drop))
        });
        // Two such numbers cannot both be yours: leave it to the checks below.
        if let (Some((idx, cand)), None) = (own.next(), own.next()) {
            let hp = cand.hp;
            used_hp_indices.insert(idx);
            matched.insert(canonical_self.clone(), hp);
        }
    }

    // 2. Match named lobby players to their closest unused HP line vertically
    for (nx, ny, raw_name) in &name_lines {
        let nn = norm_name(raw_name);
        if nn.len() < 2 {
            continue;
        }
        let best_player = lobby_players
            .iter()
            .filter_map(|p| {
                let disp = short_name(p);
                if matched.contains_key(&disp) {
                    return None;
                }
                let pn = norm_name(&disp);
                score_lobby_name_match(&nn, &pn).map(|score| (score, disp))
            })
            .min_by_key(|(score, _)| *score);
        let display = match best_player {
            Some((_, d)) => d,
            None => continue,
        };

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
    // `synthetic_self`: your 0 HP was carried, not read (your row has no digits once you are out).
    let mut synthetic_self = false;
    if !canonical_self.is_empty() && !matched.contains_key(&canonical_self) {
        let unmatched_hps: Vec<(usize, i64, f64)> = hp_lines
            .iter()
            .enumerate()
            .filter(|(idx, _)| !used_hp_indices.contains(idx))
            .map(|(idx, c)| (idx, c.hp, c.h))
            .collect();

        // With most of the sidebar on screen (>= 3 HP numbers) your enlarged row is normally found
        // in step 1. Reaching this fallback at low HP while every leftover number is *lower* is
        // the usual sign that your row lost its HP digits (eliminated) and the leftover belongs
        // to an opponent whose name OCR missed: adopting it would keep you "alive" a round longer.
        let sidebar_visible = hp_lines.len() >= 3;
        let suspicious_low_drop =
            |hp: i64, prev: i64| !is_stage1 && sidebar_visible && prev <= 20 && hp > 0 && hp < prev;
        // A leftover number equal to the last HP of an opponent whose name was not read this frame
        // (and further from yours) is that opponent's: e.g. you surrendered at 100 HP, your row
        // lost its digits, and the 88 left over belongs to a player whose name OCR missed.
        let owned_by_unread_opponent = |hp: i64, prev_self: i64| {
            lobby_players.iter().any(|p| {
                let name = short_name(p);
                if norm_name(&name) == self_norm || matched.contains_key(&name) {
                    return false;
                }
                prev_lobby_hp
                    .get(&name)
                    .map(|&opp| (hp - opp).abs() <= 2 && (hp - opp).abs() < (hp - prev_self).abs())
                    .unwrap_or(false)
            })
        };

        if let Some(prev_self) = prev_self_lookup() {
            if !is_stage1 && prev_self == 0 {
                // Eliminated player spectating the lobby cannot resurrect to a surviving player's HP
                matched.insert(canonical_self.clone(), 0);
                synthetic_self = true;
            } else if unmatched_hps.len() == 1 {
                let (idx, hp, h) = unmatched_hps[0];
                // If an Esc menu / tooltip occluded almost the entire multi-player sidebar leaving only 1 small
                // opponent HP line, do NOT adopt it as self unless it is enlarged or matches prev_self closely.
                let occluded_single_line =
                    lobby_players.len() >= 2 && hp_lines.len() == 1 && h < 0.018 && (hp - prev_self).abs() > 2;
                if !occluded_single_line
                    && !suspicious_low_drop(hp, prev_self)
                    && !owned_by_unread_opponent(hp, prev_self)
                    && hp <= prev_self + 35
                    && prev_self - hp <= max_self_drop
                {
                    used_hp_indices.insert(idx);
                    matched.insert(canonical_self.clone(), hp);
                }
            } else {
                let best_sane = unmatched_hps
                    .iter()
                    .copied()
                    .filter(|&(_, hp, _)| hp <= prev_self + 6 && prev_self - hp <= max_self_drop.min(35))
                    .filter(|&(_, hp, _)| !suspicious_low_drop(hp, prev_self))
                    .filter(|&(_, hp, _)| !owned_by_unread_opponent(hp, prev_self))
                    .min_by_key(|&(_, hp, _)| {
                        let up_penalty = if hp > prev_self { 100 } else { 0 };
                        up_penalty + (prev_self - hp).abs()
                    });

                if let Some((idx, hp, _)) = best_sane {
                    used_hp_indices.insert(idx);
                    matched.insert(canonical_self.clone(), hp);
                }
            }
        } else if let Some((idx, hp, _)) = unmatched_hps
            .iter()
            .copied()
            .filter(|&(_, hp, _)| if is_stage1 { hp >= 50 } else { hp >= 10 })
            .max_by_key(|&(_, hp, _)| hp)
            .or_else(|| if is_stage1 { None } else { unmatched_hps.first().copied() })
        {
            used_hp_indices.insert(idx);
            matched.insert(canonical_self.clone(), hp);
        }
    }

    // 4. Pair remaining unmatched lobby players (e.g. CJK/symbol/occluded names) with remaining
    //    unused sidebar HP lines when the counts match 1-to-1 (full sidebar visible).
    // Your own row is settled by steps 1 and 3 only: a number step 3 refused (an unnamed
    // opponent's HP after you were eliminated / surrendered) must not come back here as yours.
    // A player already out (0 HP) has no HP digits left, so they never own a leftover number: the
    // leftovers then belong to rows outside the roster (streamer-mode players shown by tactician name).
    let mut rem_players: Vec<String> = lobby_players
        .iter()
        .map(|p| short_name(p))
        .filter(|n| !n.is_empty() && !matched.contains_key(n))
        .filter(|n| self_norm.is_empty() || norm_name(n) != self_norm)
        .filter(|n| is_stage1 || prev_lobby_hp.get(n).copied() != Some(0))
        .collect();
    let mut rem_hps: Vec<(usize, i64, f64)> = hp_lines
        .iter()
        .enumerate()
        .filter(|(idx, _)| !used_hp_indices.contains(idx))
        .map(|(idx, c)| (idx, c.hp, c.y))
        .collect();
    if !rem_players.is_empty() && rem_players.len() == rem_hps.len() {
        // First pair players who already have a previous HP to their closest sane unused HP line.
        // Nothing ties these numbers to the player, so one above their last HP is never theirs
        // (it was another row's, e.g. 22 -> 95), and a player with a previous HP but no sane
        // number stays unpaired rather than taking whatever is left.
        let mut still_unpaired = Vec::new();
        for name in rem_players.drain(..) {
            if let Some(&prev) = prev_lobby_hp.get(&name) {
                if let Some((pos, &(idx, hp, _))) = rem_hps
                    .iter()
                    .enumerate()
                    .filter(|(_, &(_, hp, _))| hp <= prev && prev - hp <= 45)
                    .min_by_key(|(_, &(_, hp, _))| (prev - hp).abs())
                {
                    rem_hps.remove(pos);
                    used_hp_indices.insert(idx);
                    matched.insert(name, hp);
                }
                continue;
            }
            still_unpaired.push(name);
        }
        // Pair any remaining players (no prev HP yet, e.g. Stage 1 / 2-1) top-to-bottom.
        rem_hps.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal));
        for (name, (idx, hp, _)) in still_unpaired.into_iter().zip(rem_hps.into_iter()) {
            used_hp_indices.insert(idx);
            matched.insert(name, hp);
        }
    }

    if matched.is_empty() {
        return (Vec::new(), false, Vec::new());
    }
    let self_read = !canonical_self.is_empty() && matched.contains_key(&canonical_self);
    let read_names: Vec<String> = matched
        .keys()
        .filter(|n| !(synthetic_self && **n == canonical_self))
        .cloned()
        .collect();

    let mut snapshots: Vec<LobbyHpSnapshot> = lobby_players
        .iter()
        .filter_map(|p| {
            let name = short_name(p);
            let is_self = !self_norm.is_empty() && norm_name(&name) == self_norm;
            let raw_hp = matched.get(&name).copied();
            let prev_hp = prev_lobby_hp.get(&name).copied();
            let hp = match (raw_hp, prev_hp) {
                (Some(cur), Some(prev)) => {
                    // Reject single-tick OCR truncation like 100 -> 10 / 95 -> 9 / 75 -> 7 or Stage 1 impossible drops,
                    // while allowing real eliminations (cur == 0) and missed-round multi-turn HP drops (e.g. 80 -> 25).
                    let is_digit_trunc =
                        prev >= 45 && cur > 0 && cur < 10 && (prev / 10 == cur || prev % 10 == cur);
                    // The largest heal in the game (Tiny Titans-style augments) is ~30: a bigger rise
                    // is a neighbouring row's number read next to this name.
                    let impossible_rise = !is_self && !is_stage1 && prev > 0 && cur > prev + MAX_OPPONENT_HEAL;
                    if (is_stage1 && prev >= 80 && cur < 50)
                        || (prev >= 90 && cur > 0 && cur <= 15)
                        || is_digit_trunc
                        || impossible_rise
                    {
                        prev
                    } else {
                        cur
                    }
                }
                (Some(cur), None) => cur,
                (None, Some(prev)) => prev,
                // On Stage 1 (PvE), every player in the authoritative lobby starts at 100 HP.
                // On Stage 2+ (e.g. mid-game join), never fabricate 100 HP for unobserved players.
                (None, None) => {
                    if is_stage1 && lobby_players.len() >= 2 {
                        100
                    } else {
                        return None;
                    }
                }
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
    if snapshots.is_empty() && !canonical_self.is_empty() {
        if let Some(&hp) = matched.get(&canonical_self) {
            let hp_delta = prev_self_lookup().map(|prev| hp - prev);
            snapshots.push(LobbyHpSnapshot {
                name: canonical_self,
                hp,
                hp_delta,
                is_self: true,
                eliminated: hp <= 0,
            });
        }
    }

    snapshots.sort_by(|a, b| b.hp.cmp(&a.hp).then_with(|| a.name.cmp(&b.name)));
    (snapshots, self_read, read_names)
}
