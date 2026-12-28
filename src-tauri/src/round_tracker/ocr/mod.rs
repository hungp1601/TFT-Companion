mod gold;
mod lobby_hp;
mod shop;

pub(in crate::round_tracker) use gold::*;
pub(in crate::round_tracker) use lobby_hp::*;
pub use shop::ShopSlot;
pub(in crate::round_tracker) use shop::*;

use crate::augment_scanner::BoardOcrLine;
use crate::language::{is_short_name, LANGUAGES};

fn fold_latin_char(c: char) -> char {
    match c {
        'à' | 'á' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ằ' | 'ắ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ầ' | 'ấ' | 'ẩ' | 'ẫ' | 'ậ' => 'a',
        'è' | 'é' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ề' | 'ế' | 'ể' | 'ễ' | 'ệ' => 'e',
        'ì' | 'í' | 'ỉ' | 'ĩ' | 'ị' => 'i',
        'ò' | 'ó' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ồ' | 'ố' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ờ' | 'ớ' | 'ở' | 'ỡ' | 'ợ' => 'o',
        'ù' | 'ú' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ừ' | 'ứ' | 'ử' | 'ữ' | 'ự' => 'u',
        'ỳ' | 'ý' | 'ỷ' | 'ỹ' | 'ỵ' => 'y',
        'đ' => 'd',
        'ñ' => 'n',
        'ç' => 'c',
        _ => c,
    }
}

pub(in crate::round_tracker) fn norm_name(s: &str) -> String {
    s.chars()
        .flat_map(|c| c.to_lowercase())
        .map(fold_latin_char)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub(in crate::round_tracker) fn short_name(riot_id: &str) -> String {
    riot_id.split('#').next().unwrap_or(riot_id).trim().to_string()
}

pub(in crate::round_tracker) fn is_pve_stage(stage: &str) -> bool {
    let mut parts = stage.split('-');
    let s: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let r: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    s == 1 || r == 7
}

pub(in crate::round_tracker) fn is_carousel_stage(stage: &str) -> bool {
    let mut parts = stage.split('-');
    let s: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let r: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    s >= 2 && r == 4
}

pub(in crate::round_tracker) fn parse_stage_parts(stage: &str) -> Option<(i32, i32)> {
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

pub(crate) fn stage_to_seq(stage: &str) -> Option<i32> {
    let (s, r) = parse_stage_parts(stage)?;
    if s == 1 {
        if r <= 4 { Some(r - 1) } else { None }
    } else {
        Some(4 + (s - 2) * 7 + (r - 1))
    }
}

pub(in crate::round_tracker) fn extract_stage(lines: &[BoardOcrLine]) -> Option<String> {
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

pub(in crate::round_tracker) fn extract_level(lines: &[BoardOcrLine]) -> Option<i64> {
    for line in lines {
        if line.y < 0.72 || line.x > 0.30 {
            continue;
        }
        let lower = line.text.to_lowercase();
        // Some languages put the number first: "4레벨"
        for (before, _) in LANGUAGES.iter().flat_map(|l| l.level_after).filter_map(|kw| lower.split_once(*kw)) {
            let before = before.trim_end();
            let digits = &before[before.trim_end_matches(|c: char| c.is_ascii_digit()).len()..];
            if let Some(lv) = digits.parse::<i64>().ok().filter(|lv| (1..=10).contains(lv)) {
                return Some(lv);
            }
        }
        let after = LANGUAGES
            .iter()
            .flat_map(|l| l.level_before)
            .find_map(|kw| lower.find(*kw).map(|idx| &lower[idx + kw.len()..]));
        if let Some(rest) = after {
            // Take only the first contiguous digit token after the keyword so merged lines
            // like "Cấp 4 2/48" or "Lv. 6 8/24" don't concatenate XP digits onto the level.
            let digits: String = rest
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(lv) = digits.parse::<i64>() {
                if (1..=10).contains(&lv) {
                    return Some(lv);
                }
            }
        }
    }
    None
}

pub(in crate::round_tracker) fn extract_xp(lines: &[BoardOcrLine]) -> String {
    // XP indicator sits next to "Cấp X" near bottom-left (x: 0.08..0.36, y: 0.75..0.89), e.g. "8/10"
    for line in lines {
        if line.y < 0.75 || line.y > 0.89 || line.x < 0.08 || line.x > 0.36 {
            continue;
        }
        let cleaned = line.text.trim();
        if let Some((a, b)) = cleaned.split_once('/') {
            // Take only the contiguous digit run immediately adjacent to '/' so merged lines
            // like "Cấp 4 2/48" parse as "2/48" instead of "42/48".
            let ca_rev: String = a
                .trim_end()
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            let ca: String = ca_rev.chars().rev().collect();
            let cb: String = b
                .trim_start()
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let (Ok(na), Ok(nb)) = (ca.parse::<i64>(), cb.parse::<i64>()) {
                if (0..=120).contains(&na) && (2..=120).contains(&nb) && na <= nb {
                    return format!("{}/{}", na, nb);
                }
            }
        }
    }
    String::new()
}

fn bounded_levenshtein(ac: &[char], bc: &[char], max_dist: usize) -> Option<usize> {
    if ac.len().abs_diff(bc.len()) > max_dist {
        return None;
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
            return None;
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    let dist = prev[bc.len()];
    if dist <= max_dist { Some(dist) } else { None }
}

/// Bounded Levenshtein similarity check so 1-2 char `.fast` OCR jitter (e.g. "kaisa" vs "kalsa")
/// is recognized as the same champion rather than a reroll.
pub(in crate::round_tracker) fn tokens_similar(a: &str, b: &str) -> bool {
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
    bounded_levenshtein(&ac, &bc, max_dist).is_some()
}

/// Score how well an OCR'd sidebar name (`nn`) matches an authoritative lobby player (`pn`).
/// Lower score is better; `None` means no match. Handles exact matches, substrings,
/// sidebar ellipsis truncation + OCR typos, and Vietnamese/Latin OCR character confusions.
pub(in crate::round_tracker) fn score_lobby_name_match(nn: &str, pn: &str) -> Option<usize> {
    if nn.is_empty() || pn.is_empty() {
        return None;
    }
    if nn == pn {
        return Some(0);
    }
    if nn.contains(pn) || (nn.chars().count() >= 3 && pn.contains(nn)) {
        return Some(1);
    }
    let nc: Vec<char> = nn.chars().collect();
    let pc: Vec<char> = pn.chars().collect();
    let nlen = nc.len();
    let plen = pc.len();
    if nlen >= 4 && plen >= 4 {
        let max_dist = if nlen.max(plen) <= 5 {
            1
        } else if nlen.max(plen) <= 9 {
            2
        } else {
            3
        };
        if let Some(d) = bounded_levenshtein(&nc, &pc, max_dist) {
            return Some(2 + d);
        }
        // Handle truncated sidebar names (e.g. "SuperLongPlayerName" -> "SuperL0ngP...")
        if plen > nlen {
            let prefix_max = if nlen <= 6 { 1 } else { 2 };
            if let Some(d) = bounded_levenshtein(&nc, &pc[..nlen], prefix_max) {
                return Some(5 + d);
            }
        }
    }
    None
}

/// Whether two shop names are one champion read twice. Some scripts have names too short
/// for the usual leeway: one syllable apart is another champion ("세나" and "세트", "나서스" and "카서스").
fn shop_names_similar(a: &str, b: &str) -> bool {
    if !a.chars().chain(b.chars()).any(is_short_name) {
        return tokens_similar(a, b);
    }
    let (ac, bc): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    a == b || (ac.len().min(bc.len()) >= 4 && bounded_levenshtein(&ac, &bc, 1).is_some())
}

pub(in crate::round_tracker) fn count_truly_new_tokens(current: &[String], baseline: &[String]) -> usize {
    current
        .iter()
        .filter(|t| !baseline.iter().any(|b| shop_names_similar(t, b)))
        .count()
}

/// Detect whether the top-center HUD shows a scouting/spectating arena banner (even if Vision OCR
/// splits the player name and "'s Arena" / "Đấu trường của" onto separate lines).
pub(in crate::round_tracker) fn is_scouting_frame(lines: &[BoardOcrLine]) -> bool {
    lines.iter().any(|line| {
        if line.y > 0.20 || line.x < 0.15 || line.x > 0.85 {
            return false;
        }
        let lower_folded: String = line
            .text
            .chars()
            .flat_map(|c| c.to_lowercase())
            .map(fold_latin_char)
            .collect();
        lower_folded.contains("arena")
            || lower_folded.contains("san dau")
            || lower_folded.contains("ban dau")
            || lower_folded.contains("dau truong")
            || lower_folded.contains("viewing")
            || lower_folded.contains("spectat")
            || lower_folded.contains("'s board")
    })
}

pub(in crate::round_tracker) fn extract_opponent(
    lines: &[BoardOcrLine],
    lobby_players: &[String],
    self_short: &str,
) -> Option<String> {
    if is_scouting_frame(lines) {
        return None;
    }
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
