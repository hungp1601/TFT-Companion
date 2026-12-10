//! Player level OCR sanitizing.

use crate::round_tracker::ActiveTrackerState;

/// Any level rise must be read again this long after the first reading (past the Swift level
/// strip's 1.2s result reuse, so it is an independent OCR) before it is accepted.
pub(in crate::round_tracker) const LEVEL_CONFIRM_MS: i64 = 1_300;
/// Level never really drops: a steady reading exactly 1 below for this long means the accepted
/// level was a misread (5 <-> 6) and is corrected.
pub(in crate::round_tracker) const LEVEL_DROP_CONFIRM_MS: i64 = 5_000;

/// Guard against 1-frame level OCR drops (e.g. tooltip/modal occlusion reading Lv 6 -> Lv 1 -> Lv 6
/// which would falsely set `leveled_up = true`), 1-frame upward misreads (Lv 5 -> Lv 6, Lv 3 -> Lv 8),
/// and an accepted +1 misread that would otherwise stick for the rest of the match.
pub(in crate::round_tracker) fn sanitize_self_level(
    st: &mut ActiveTrackerState,
    now_ms_val: i64,
    raw_level: Option<i64>,
) -> Option<i64> {
    let raw = match raw_level {
        Some(v) if (1..=10).contains(&v) => v,
        _ => return None,
    };
    let Some(prev) = st.last_self_level else {
        st.pending_level_jump = None;
        return Some(raw);
    };
    if raw == prev {
        st.pending_level_jump = None;
        return Some(prev);
    }
    let need_ms = if raw > prev {
        LEVEL_CONFIRM_MS
    } else if raw == prev - 1 {
        LEVEL_DROP_CONFIRM_MS
    } else {
        // A bigger drop is occlusion/noise (Lv 6 -> Lv 1), never a correction.
        st.pending_level_jump = None;
        return Some(prev);
    };
    match st.pending_level_jump {
        Some((val, first_ms)) if val == raw => {
            if now_ms_val.saturating_sub(first_ms) >= need_ms {
                st.pending_level_jump = None;
                Some(raw)
            } else {
                Some(prev)
            }
        }
        _ => {
            st.pending_level_jump = Some((raw, now_ms_val));
            Some(prev)
        }
    }
}
