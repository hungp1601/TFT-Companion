//! The player's win/loss streak, for the overlay's roll reminder on 2-6 and 3-6.
//!
//! The counter next to the gold is read by OCR, but its flame colour (win or loss) is not: the
//! direction comes from the recorded round results.

use std::collections::HashMap;

use super::ocr::stage_to_seq;

/// An OCR read of the streak counter older than this is not trusted.
pub(super) const OCR_STREAK_TTL_MS: i64 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StreakKind {
    Win,
    Loss,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct Streak {
    pub kind: StreakKind,
    pub count: u8,
}

/// Keep a round's latest result. A frame where your HP could not be read gives `UNKNOWN`: it must
/// not erase a win or loss already seen, or the streak would stop at that round.
pub(super) fn record_result(results: &mut HashMap<String, String>, stage: &str, result: &str) {
    if result != "UNKNOWN" || !results.contains_key(stage) {
        results.insert(stage.to_string(), result.to_string());
    }
}

/// Walk the rounds newest first. PvE, carousel and eliminated rounds neither add to nor break a
/// streak. The newest round may still be undecided (planning phase): skip it. An undecided
/// round further back stops the count, since its outcome is unknown.
pub(super) fn streak_from_results(results: &HashMap<String, String>) -> Option<Streak> {
    let mut rounds: Vec<(i32, &str)> = results
        .iter()
        .filter_map(|(stage, result)| stage_to_seq(stage).map(|seq| (seq, result.as_str())))
        .collect();
    rounds.sort_by_key(|a| std::cmp::Reverse(a.0));

    let mut kind: Option<StreakKind> = None;
    let mut count: u8 = 0;
    for (i, (_, result)) in rounds.iter().enumerate() {
        let this = match *result {
            "WIN" => StreakKind::Win,
            "LOSS" => StreakKind::Loss,
            "UNKNOWN" if i == 0 => continue,
            "UNKNOWN" => break,
            _ => continue,
        };
        match kind {
            None => kind = Some(this),
            Some(k) if k != this => break,
            _ => {}
        }
        count = count.saturating_add(1);
    }
    kind.map(|kind| Streak { kind, count })
}

/// The direction from the round history; the count from the game's own counter when it was read
/// recently, since a round the tracker missed would otherwise shorten the streak.
pub(super) fn current_streak(
    results: &HashMap<String, String>,
    ocr: Option<(u8, i64)>,
    now_ms: i64,
) -> Option<Streak> {
    let mut streak = streak_from_results(results)?;
    if let Some((count, at)) = ocr {
        if now_ms.saturating_sub(at) <= OCR_STREAK_TTL_MS {
            streak.count = count;
        }
    }
    Some(streak)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unread_frame_does_not_erase_a_known_result() {
        let mut results = HashMap::new();
        for (stage, result) in [("2-2", "WIN"), ("2-3", "UNKNOWN"), ("2-3", "WIN"), ("2-3", "UNKNOWN"), ("2-5", "UNKNOWN")] {
            record_result(&mut results, stage, result);
        }
        assert_eq!(streak_from_results(&results), Some(Streak { kind: StreakKind::Win, count: 2 }));
        record_result(&mut results, "2-3", "LOSS");
        assert_eq!(streak_from_results(&results), Some(Streak { kind: StreakKind::Loss, count: 1 }));
    }

    fn results(rows: &[(&str, &str)]) -> HashMap<String, String> {
        rows.iter().map(|(s, r)| (s.to_string(), r.to_string())).collect()
    }

    #[test]
    fn counts_wins_across_pve_and_carousel() {
        let r = results(&[
            ("1-3", "PVE"),
            ("2-1", "WIN"),
            ("2-2", "WIN"),
            ("2-3", "WIN"),
            ("2-4", "CAROUSEL"),
            ("2-5", "WIN"),
            ("2-6", "UNKNOWN"),
        ]);
        assert_eq!(streak_from_results(&r), Some(Streak { kind: StreakKind::Win, count: 4 }));
    }

    #[test]
    fn a_win_ends_a_loss_streak() {
        let r = results(&[("2-1", "LOSS"), ("2-2", "WIN"), ("2-3", "LOSS"), ("2-5", "LOSS"), ("2-6", "LOSS")]);
        assert_eq!(streak_from_results(&r), Some(Streak { kind: StreakKind::Loss, count: 3 }));
    }

    #[test]
    fn an_unknown_round_in_the_past_stops_the_count() {
        let r = results(&[("2-1", "WIN"), ("2-2", "UNKNOWN"), ("2-3", "WIN"), ("2-5", "WIN")]);
        assert_eq!(streak_from_results(&r), Some(Streak { kind: StreakKind::Win, count: 2 }));
    }

    #[test]
    fn no_pvp_round_means_no_streak() {
        let r = results(&[("1-2", "PVE"), ("1-3", "PVE"), ("1-4", "PVE"), ("2-1", "UNKNOWN")]);
        assert_eq!(streak_from_results(&r), None);
    }

    #[test]
    fn a_fresh_ocr_count_overrides_the_history_count() {
        let r = results(&[("2-3", "LOSS"), ("2-5", "LOSS")]);
        let fresh = current_streak(&r, Some((4, 50_000)), 55_000);
        assert_eq!(fresh, Some(Streak { kind: StreakKind::Loss, count: 4 }));
        let stale = current_streak(&r, Some((4, 30_000)), 55_000);
        assert_eq!(stale, Some(Streak { kind: StreakKind::Loss, count: 2 }));
    }
}
