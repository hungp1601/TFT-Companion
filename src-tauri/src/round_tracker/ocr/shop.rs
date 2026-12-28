//! Champion names on the shop cards.

use crate::augment_scanner::BoardOcrLine;

use super::{is_hangul, norm_name};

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
            // Korean: buy XP, refresh, lock, sell, shop, gold, choose one
            | "구매"
            | "경험치"
            | "경험치구매"
            | "새로고침"
            | "잠금"
            | "판매"
            | "상점"
            | "골드"
            | "하나선택"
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

pub(in crate::round_tracker) fn extract_shop_slots(lines: &[BoardOcrLine]) -> Vec<ShopSlot> {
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
                // Vision gives most Korean names it reads right only 0.3
                && (l.confidence >= 0.45 || (l.confidence >= 0.25 && l.text.chars().any(is_hangul)))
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
            if n.chars().any(is_hangul) {
                n = n.trim_start_matches(|c: char| c.is_ascii_digit()).to_string();
            }
            ShopSlot { token: n, x: l.x, y: l.y, w: l.w, h: l.h }
        })
        .filter(|s| {
            // Characters, not bytes: "э4" is 3 bytes of noise. A Korean name can be one syllable.
            (s.token.chars().count() >= 3 || (!s.token.is_empty() && s.token.chars().all(is_hangul)))
                && !s.token.chars().all(|c| c.is_ascii_digit())
                && !is_ui_modal_shop_noise(&s.token)
        })
        .collect();
    slots.sort_by(|a, b| a.x.total_cmp(&b.x));
    slots
}

#[cfg(test)]
pub(in crate::round_tracker) fn extract_shop_tokens(lines: &[BoardOcrLine]) -> Vec<String> {
    shop_tokens(&extract_shop_slots(lines))
}

/// The distinct champion names in the shop, sorted: what roll detection compares tick to tick.
pub(in crate::round_tracker) fn shop_tokens(slots: &[ShopSlot]) -> Vec<String> {
    let mut tokens: Vec<String> = slots.iter().map(|s| s.token.clone()).collect();
    tokens.sort();
    tokens.dedup();
    tokens
}
