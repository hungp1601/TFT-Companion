//! Stage readings: when a new Stage-Round is trusted, and when it means a new match.

use super::ocr::{norm_name, parse_stage_parts, short_name, stage_to_seq};
use super::ActiveTrackerState;

/// A suspicious stage reading must hold this long (and on >= 2 ticks) before it is accepted:
/// past the Swift stage strip's 0.35s result reuse, so the 2nd reading is a fresh OCR.
pub(super) const STAGE_CONFIRM_MS: i64 = 1_500;
/// Going back to Stage 1 from Stage 2+ ends the match and starts a new session, so it needs longer.
pub(super) const STAGE_ROLLOVER_CONFIRM_MS: i64 = 4_000;
/// No real round is shorter than this (planning alone is ~30s): advancing sooner is more likely a
/// misread (e.g. "3-5" read as "3-6") than a new round, so it needs confirmation too.
pub(super) const MIN_STAGE_DWELL_MS: i64 = 12_000;
/// Going back this many rounds or more (e.g. 3-2 -> 2-4) cannot happen inside one match: the
/// previous match ended and a new one is already past Stage 1 (its Stage 1 was never read).
pub(super) const NEW_MATCH_BACKWARD_ROUNDS: i32 = 3;
/// A mid-game backward jump is a riskier signal than a jump to Stage 1 (a "3" misread as "2"
/// looks the same), so it must hold even longer without a single real reading in between.
pub(super) const STAGE_BACKWARD_ROLLOVER_CONFIRM_MS: i64 = 8_000;

/// Moving from `prev` to `cand` means a new match started: back to Stage 1 from Stage 2+, or
/// back at least `NEW_MATCH_BACKWARD_ROUNDS` rounds.
pub(super) fn is_new_match_jump(prev: &str, cand: &str) -> bool {
    let (Some((prev_s, _)), Some((cand_s, _))) = (parse_stage_parts(prev), parse_stage_parts(cand)) else {
        return false;
    };
    if prev_s >= 2 && cand_s == 1 {
        return true;
    }
    match (stage_to_seq(prev), stage_to_seq(cand)) {
        (Some(p), Some(c)) => prev_s >= 2 && p - c >= NEW_MATCH_BACKWARD_ROUNDS,
        _ => false,
    }
}

/// The lobby roster changed to a different match: both rosters know at least 3 opponents and
/// fewer than half of them are shared (ignoring yourself).
pub(super) fn is_different_lobby(old: &[String], new: &[String], self_short: &str) -> bool {
    let self_norm = norm_name(self_short);
    let opponents = |list: &[String]| -> Vec<String> {
        list.iter()
            .map(|p| norm_name(&short_name(p)))
            .filter(|n| !n.is_empty() && *n != self_norm)
            .collect()
    };
    let old_opp = opponents(old);
    let new_opp = opponents(new);
    if old_opp.len() < 3 || new_opp.len() < 3 {
        return false;
    }
    let shared = new_opp.iter().filter(|n| old_opp.contains(n)).count();
    shared * 2 < old_opp.len().min(new_opp.len())
}

pub(super) fn confirm_stage_candidate(st: &mut ActiveTrackerState, candidate: &str, now_ms_val: i64) -> bool {
    let Some(cand_seq) = stage_to_seq(candidate) else {
        return false;
    };
    let cand_stage_num = parse_stage_parts(candidate).map(|(s, _)| s);
    let is_rollover = st
        .last_stage
        .as_deref()
        .map(|prev| is_new_match_jump(prev, candidate))
        .unwrap_or(false);
    let to_stage_one = is_rollover && cand_stage_num == Some(1);
    let needs_confirm = match st.last_stage.as_deref().and_then(stage_to_seq) {
        None => {
            // Early game (Stage 1 or 2) is accepted immediately; mid/late game start (Stage 3+)
            // requires confirmation to reject 1-frame OCR noise like "6-6".
            cand_stage_num.map(|s| s >= 3).unwrap_or(true)
        }
        Some(prev_seq) => {
            let delta = cand_seq - prev_seq;
            let dwell_ms = now_ms_val.saturating_sub(st.stage_entered_at_ms);
            // Same stage, or normal forward progress (+1 / +2 across carousel) after a plausible
            // round length, is immediate; anything else (backward, > 2-round skip, too early) waits.
            !(0..=2).contains(&delta) || (delta > 0 && dwell_ms < MIN_STAGE_DWELL_MS)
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
        st.pending_stage_first_ms = now_ms_val;
    }

    let need_ms = if to_stage_one {
        STAGE_ROLLOVER_CONFIRM_MS
    } else if is_rollover {
        STAGE_BACKWARD_ROLLOVER_CONFIRM_MS
    } else {
        STAGE_CONFIRM_MS
    };
    if st.pending_stage_hits >= 2 && now_ms_val.saturating_sub(st.pending_stage_first_ms) >= need_ms {
        st.pending_stage = None;
        st.pending_stage_hits = 0;
        true
    } else {
        false
    }
}
