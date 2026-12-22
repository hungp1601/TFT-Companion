//! Gold and win/loss streak counters.

use crate::augment_scanner::BoardOcrLine;

pub(in crate::round_tracker) fn extract_gold(lines: &[BoardOcrLine]) -> Option<i64> {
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
pub(in crate::round_tracker) fn extract_streak(lines: &[BoardOcrLine]) -> Option<u8> {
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
