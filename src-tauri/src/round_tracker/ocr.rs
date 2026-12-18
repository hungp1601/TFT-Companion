use std::collections::HashMap;

use crate::augment_scanner::BoardOcrLine;
use crate::db::LobbyHpSnapshot;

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

pub(super) fn norm_name(s: &str) -> String {
    s.chars()
        .flat_map(|c| c.to_lowercase())
        .map(fold_latin_char)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub(super) fn short_name(riot_id: &str) -> String {
    riot_id.split('#').next().unwrap_or(riot_id).trim().to_string()
}

pub(super) fn is_pve_stage(stage: &str) -> bool {
    let mut parts = stage.split('-');
    let s: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let r: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    s == 1 || r == 7
}

pub(super) fn is_carousel_stage(stage: &str) -> bool {
    let mut parts = stage.split('-');
    let s: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let r: i32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    s >= 2 && r == 4
}

pub(super) fn parse_stage_parts(stage: &str) -> Option<(i32, i32)> {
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

pub(super) fn stage_to_seq(stage: &str) -> Option<i32> {
    let (s, r) = parse_stage_parts(stage)?;
    if s == 1 {
        if r <= 4 { Some(r - 1) } else { None }
    } else {
        Some(4 + (s - 2) * 7 + (r - 1))
    }
}

pub(super) fn extract_stage(lines: &[BoardOcrLine]) -> Option<String> {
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

pub(super) fn extract_level(lines: &[BoardOcrLine]) -> Option<i64> {
    for line in lines {
        if line.y < 0.72 || line.x > 0.30 {
            continue;
        }
        let lower = line.text.to_lowercase();
        let after = ["level", "cấp", "cap", "lv"]
            .iter()
            .find_map(|kw| lower.find(kw).map(|idx| &lower[idx + kw.len()..]));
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

pub(super) fn extract_xp(lines: &[BoardOcrLine]) -> String {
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

fn is_ui_modal_shop_noise(norm: &str) -> bool {
    matches!(
        norm,
        "view"
            | "board"
            | "viewboard"
            | "hide"
            | "show"
            | "reroll"
            | "refresh"
            | "close"
            | "cancel"
            | "confirm"
            | "clear"
            | "copy"
            | "paste"
            | "save"
            | "settings"
            | "options"
            | "surrender"
            | "exit"
            | "continue"
            | "play"
            | "again"
            | "playagain"
            | "victory"
            | "defeat"
            | "lock"
            | "unlock"
            | "team"
            | "planner"
            | "teamplanner"
            | "xem"
            | "ban"
            | "dau"
            | "xembandau"
            | "doi"
            | "lai"
            | "doilai"
            | "dong"
            | "huy"
            | "luu"
            | "thoat"
            | "tiep"
            | "tuc"
            | "tieptuc"
            | "khoa"
            | "mokhoa"
            | "cai"
            | "dat"
            | "caidat"
            | "dauhang"
            | "thang"
            | "thua"
            | "chienthang"
            | "thatbai"
            | "lammoi"
    )
}

/// One champion name read off a shop card, with its OCR box (top-left origin, 0..1 of the game
/// window) so the overlay can mark that card.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct ShopSlot {
    pub token: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Vision sometimes reads two neighbouring cards as one line ("•1 Varus 91 Sett"): cut it at
/// the cost numbers between the names, each part placed by its share of the characters. Words
/// with no letter in them separate names; a name of two words ("Twisted Fate") stays whole.
fn split_merged_shop_line(line: &BoardOcrLine) -> Vec<BoardOcrLine> {
    let chars: Vec<char> = line.text.chars().collect();
    let total = chars.len().max(1) as f64;
    let mut parts: Vec<(usize, usize)> = Vec::new();
    let mut current: Option<(usize, usize)> = None;
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_whitespace() {
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len() && !chars[i].is_whitespace() {
            i += 1;
        }
        if chars[start..i].iter().any(|c| c.is_alphabetic()) {
            current = Some(current.map_or((start, i), |(s, _)| (s, i)));
        } else if let Some(part) = current.take() {
            parts.push(part);
        }
    }
    parts.extend(current);
    if parts.len() < 2 {
        return vec![line.clone()];
    }
    parts
        .into_iter()
        .map(|(s, e)| BoardOcrLine {
            text: chars[s..e].iter().collect(),
            x: line.x + line.w * s as f64 / total,
            w: line.w * (e - s) as f64 / total,
            ..line.clone()
        })
        .collect()
}

pub(super) fn extract_shop_slots(lines: &[BoardOcrLine]) -> Vec<ShopSlot> {
    let split: Vec<BoardOcrLine> = lines.iter().flat_map(split_merged_shop_line).collect();
    let lines = split.as_slice();
    // Shop champion names sit along the very bottom strip (y >= 0.940, x: 0.20..0.88).
    // Keep only the lowest row within 0.025 of `max_y` so 16:10/windowed shops at y~0.942-0.949
    // are captured while trait rows above remain excluded.
    let candidates: Vec<&BoardOcrLine> = lines
        .iter()
        .filter(|l| {
            l.y >= 0.940
                && l.x >= 0.20
                && l.x <= 0.88
                && l.confidence >= 0.45
                && l.text.split_whitespace().count() <= 3
        })
        .collect();
    let max_y = candidates.iter().map(|l| l.y).fold(0.0_f64, f64::max);
    let mut slots: Vec<ShopSlot> = candidates
        .into_iter()
        .filter(|l| l.y >= max_y - 0.025)
        .map(|l| {
            let mut n = norm_name(&l.text);
            if n.len() >= 4
                && n.as_bytes()[0].is_ascii_digit()
                && n.as_bytes()[1].is_ascii_alphabetic()
            {
                n = n[1..].to_string();
            }
            // The card's cost can be read onto the end of the name ("Varus 0 1" -> "varus01");
            // champion names have no digits.
            let name_len = n.trim_end_matches(|c: char| c.is_ascii_digit()).len();
            if name_len >= 3 {
                n.truncate(name_len);
            }
            ShopSlot { token: n, x: l.x, y: l.y, w: l.w, h: l.h }
        })
        .filter(|s| {
            // Characters, not bytes: "э4" is 3 bytes of noise.
            s.token.chars().count() >= 3
                && !s.token.chars().all(|c| c.is_ascii_digit())
                && !is_ui_modal_shop_noise(&s.token)
        })
        .collect();
    slots.sort_by(|a, b| a.x.total_cmp(&b.x));
    slots
}

#[cfg(test)]
pub(super) fn extract_shop_tokens(lines: &[BoardOcrLine]) -> Vec<String> {
    shop_tokens(&extract_shop_slots(lines))
}

/// The distinct champion names in the shop, sorted: what roll detection compares tick to tick.
pub(super) fn shop_tokens(slots: &[ShopSlot]) -> Vec<String> {
    let mut tokens: Vec<String> = slots.iter().map(|s| s.token.clone()).collect();
    tokens.sort();
    tokens.dedup();
    tokens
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
pub(super) fn tokens_similar(a: &str, b: &str) -> bool {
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
pub(super) fn score_lobby_name_match(nn: &str, pn: &str) -> Option<usize> {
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

pub(super) fn count_truly_new_tokens(current: &[String], baseline: &[String]) -> usize {
    current
        .iter()
        .filter(|t| !baseline.iter().any(|b| tokens_similar(t, b)))
        .count()
}

pub(super) fn extract_gold(lines: &[BoardOcrLine]) -> Option<i64> {
    gold_reading(lines).map(|(_, v)| v)
}

/// The gold value and the index of the OCR line it was read from.
fn gold_reading(lines: &[BoardOcrLine]) -> Option<(usize, i64)> {
    // Gold counter sits right above the Shop bar near bottom-center (x: 0.39..0.56, y: 0.79..0.87)
    // across 16:9 (x~0.44..0.51), 16:10 MacBook (x~0.436), and 5:4/4:3 (x~0.422).
    // Tightening y to 0.79..0.87 excludes floating combat numbers above the bench (y~0.76..0.78)
    // and shop cost/trait rows below (y>=0.88).
    // Vision OCR often prefixes the gold coin icon as "• 39", "0 39", "9 7" or suffixes punctuation.
    let mut best: Option<(f64, usize, i64)> = None;
    for (idx, line) in lines.iter().enumerate() {
        if line.y < 0.79 || line.y > 0.87 || line.x < 0.39 || line.x > 0.53 || line.confidence < 0.40 {
            continue;
        }
        let trimmed = line.text.trim();
        if trimmed.contains('%') || trimmed.contains('/') {
            continue;
        }
        // Allow a 1-char coin-icon prefix (e.g. "• 39", "0 39", "O 39", "G 39"), or a merged
        // "Gold Streak" line like "42 3" (where gold sits to the left of the streak counter).
        // Reject multi-letter words (e.g. "Lv 4", "Gold 10").
        let toks: Vec<&str> = trimmed.split_whitespace().collect();
        if toks.is_empty() || toks.len() > 2 {
            continue;
        }
        let mut has_coin_prefix = false;
        let mut cand_tok = toks[0];
        if toks.len() == 2 {
            let p0 = toks[0].trim_matches(|c: char| matches!(c, '.' | ',' | ':' | ';' | '•' | '*'));
            let p1 = toks[1].trim_matches(|c: char| matches!(c, '.' | ',' | ':' | ';' | '•' | '*'));
            if toks[0].chars().count() == 1 {
                has_coin_prefix = true;
                cand_tok = p1;
            } else if p0.len() >= 2
                && p0.chars().all(|c| c.is_ascii_digit())
                && !p1.is_empty()
                && p1.chars().all(|c| c.is_ascii_digit())
            {
                // Merged "42 3" (gold on left, streak on right): take gold (left token)
                cand_tok = p0;
            } else {
                continue;
            }
        }
        let mut last_tok = cand_tok
            .trim_matches(|c: char| matches!(c, '.' | ',' | ':' | ';' | '•' | '*'));
        // Also recover coin icon glued directly onto digits without space (e.g. "O39", "G5")
        if toks.len() == 1 && last_tok.len() >= 2 {
            let mut chars = last_tok.chars();
            if let Some(first) = chars.next() {
                let rest = chars.as_str();
                if matches!(first, 'O' | 'o' | 'G' | 'g' | 'C' | 'c' | 'Q' | 'q')
                    && !rest.is_empty()
                    && rest.chars().all(|c| c.is_ascii_digit())
                {
                    last_tok = rest;
                    has_coin_prefix = true;
                }
            }
        }
        if !last_tok.is_empty() && last_tok.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(val) = last_tok.parse::<i64>() {
                if (0..=500).contains(&val) {
                    // Prefer coin-prefixed gold readings over bare adjacent numbers (e.g. streak counters on 16:10 / 5:4)
                    let mut dist = (line.x - 0.47).abs();
                    if has_coin_prefix {
                        dist -= 0.035;
                    }
                    if best.map(|(d, _, _)| dist < d).unwrap_or(true) {
                        best = Some((dist, idx, val));
                    }
                }
            }
        }
    }
    best.map(|(_, idx, v)| (idx, v))
}

/// The win/loss streak counter printed right of the gold counter (the flame icon's colour, i.e.
/// win or loss, is not readable here: the round history decides that).
pub(super) fn extract_streak(lines: &[BoardOcrLine]) -> Option<u8> {
    let (gold_idx, _) = gold_reading(lines)?;
    let gold = &lines[gold_idx];
    let parse = |tok: &str| -> Option<u8> {
        let t = tok.trim_matches(|c: char| !c.is_ascii_digit());
        if t.is_empty() || t.len() > 2 || !t.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        t.parse::<u8>().ok().filter(|v| (1..=20).contains(v))
    };
    // Merged "42 3": gold on the left, streak on the right.
    let toks: Vec<&str> = gold.text.split_whitespace().collect();
    if toks.len() == 2 && toks[0].len() >= 2 && toks[0].chars().all(|c| c.is_ascii_digit()) {
        return parse(toks[1]);
    }
    let mut best: Option<(f64, u8)> = None;
    for (idx, line) in lines.iter().enumerate() {
        if idx == gold_idx || line.confidence < 0.40 || (line.y - gold.y).abs() > 0.02 {
            continue;
        }
        let dx = line.x - gold.x;
        if !(0.015..=0.15).contains(&dx) {
            continue;
        }
        let text = line.text.trim();
        if text.contains('%') || text.contains('/') || text.split_whitespace().count() > 2 {
            continue;
        }
        // Allow a 1-char flame-icon prefix ("• 3", "♦ 3"), like the gold coin.
        let tok = text.split_whitespace().last().unwrap_or("");
        if let Some(v) = parse(tok) {
            if best.map(|(d, _)| dx < d).unwrap_or(true) {
                best = Some((dx, v));
            }
        }
    }
    best.map(|(_, v)| v)
}

/// Detect whether the top-center HUD shows a scouting/spectating arena banner (even if Vision OCR
/// splits the player name and "'s Arena" / "Đấu trường của" onto separate lines).
pub(super) fn is_scouting_frame(lines: &[BoardOcrLine]) -> bool {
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

pub(super) fn extract_opponent(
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

pub(super) fn parse_ocr_hp_token(raw: &str) -> Option<i64> {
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

#[derive(Debug, Clone)]
struct HpCandidate {
    x: f64,
    y: f64,
    h: f64,
    hp: i64,
}

#[cfg(test)]
pub(super) fn extract_lobby_hp(
    lines: &[BoardOcrLine],
    lobby_players: &[String],
    self_short: &str,
    prev_lobby_hp: &HashMap<String, i64>,
) -> Vec<LobbyHpSnapshot> {
    extract_lobby_hp_for_stage(lines, lobby_players, self_short, prev_lobby_hp, None)
}

#[cfg(test)]
pub(super) fn extract_lobby_hp_for_stage(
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
pub(super) fn extract_lobby_hp_reading(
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

    if sidebar.is_empty() {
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
