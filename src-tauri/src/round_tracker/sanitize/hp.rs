//! Self-HP OCR sanitizing: glitch confirmation, big-drop / late-rise holds, 0-HP restore.

use crate::round_tracker::ocr::{is_carousel_stage, parse_stage_parts};
use crate::round_tracker::ActiveTrackerState;

/// Largest HP loss one round can plausibly deal on `stage` (stage damage + surviving units).
/// Losing more at once is either a misread or a surrender (all HP gone at any time).
pub(in crate::round_tracker) fn max_plausible_round_loss(stage: &str) -> i64 {
    parse_stage_parts(stage)
        .map(|(s, _)| (s as i64).max(2) * 10)
        .unwrap_or(40)
}

/// A loss bigger than `max_plausible_round_loss` must hold this long before it is accepted: long
/// enough to outlast a misread (seen live: 55 -> 0 read on the 4-4 carousel), short enough to
/// still catch a surrender.
pub(in crate::round_tracker) const BIG_HP_DROP_CONFIRM_MS: i64 = 20_000;
/// A 0-HP reading that turned out wrong is undone after the restoring value holds this long.
pub(in crate::round_tracker) const HP_RESTORE_CONFIRM_MS: i64 = 3_000;

/// Damage from the previous round can still land this long after the stage badge flips.
pub(in crate::round_tracker) const LATE_DAMAGE_WINDOW_MS: i64 = 8_000;
/// If your HP has not been read yet this round (an info panel covered it), a loss first seen
/// within this long is still the previous round's: planning lasts ~30s and deals no damage.
pub(in crate::round_tracker) const UNSEEN_HP_WINDOW_MS: i64 = 25_000;

/// Accepted 0 HP: what you had before, and when.
#[derive(Debug, Clone)]
pub(in crate::round_tracker) struct ZeroHpRecord {
    pub(in crate::round_tracker) hp_before: i64,
    pub(in crate::round_tracker) at_ms: i64,
    pub(in crate::round_tracker) stage: String,
}

/// A big HP drop waiting for confirmation, with the level you had when it was first read.
#[derive(Debug, Clone, Copy)]
pub(in crate::round_tracker) struct PendingHpDrop {
    pub(in crate::round_tracker) value: i64,
    pub(in crate::round_tracker) first_ms: i64,
    pub(in crate::round_tracker) level: Option<i64>,
}

/// You did something only a player still in the match can do since `since_ms`: rolled the shop
/// or levelled up past `level_then`. A surrendered / eliminated player only spectates.
fn alive_since(st: &ActiveTrackerState, since_ms: i64, level_then: Option<i64>) -> bool {
    let rolled = st.last_roll_at_ms > since_ms;
    let levelled = matches!((st.last_self_level, level_then), (Some(now), Some(then)) if now > then);
    rolled || levelled
}

/// Guard against 1-frame HP OCR glitches (e.g. "100" truncated to "10", stray "7" on Stage 1,
/// or "39" truncated to "9" on Stage 5) before updating `st.last_self_hp`, `st.last_lobby_hp`, or SQLite.
///
/// HP cannot change on a carousel, and a loss too big for one round (a surrender takes all of
/// it at once) waits `BIG_HP_DROP_CONFIRM_MS` unless you play on meanwhile. An accepted 0 is
/// undone when you are seen alive again (`hp_restored_since` tells the caller to repair rounds).
pub(in crate::round_tracker) fn sanitize_self_hp(
    st: &mut ActiveTrackerState,
    stage: &str,
    now_ms_val: i64,
    raw_hp: Option<i64>,
) -> Option<i64> {
    let prev = st.last_self_hp;
    let is_stage1 = parse_stage_parts(stage).map(|(s, _)| s == 1).unwrap_or(false);

    // Once eliminated (0 HP) on Stage 2+, a player spectating the lobby can never heal back above
    // 0, unless the 0 itself was a misread: then undo it.
    if let (Some(0), Some(raw)) = (prev, raw_hp) {
        if !is_stage1 && raw > 0 {
            st.pending_hp_jump = None;
            return Some(restore_or_hold_zero(st, now_ms_val, raw));
        }
    }
    if raw_hp == Some(0) || prev != Some(0) {
        st.pending_hp_restore = None;
    }

    let out = sanitize_self_hp_inner(st, stage, now_ms_val, raw_hp);
    if out == Some(0) {
        if let Some(before) = prev.filter(|&p| p > 0) {
            st.zero_hp = Some(ZeroHpRecord {
                hp_before: before,
                at_ms: now_ms_val,
                stage: stage.to_string(),
            });
        }
    }
    out
}

/// At 0 HP with a reading above 0: restore it when the 0 was a misread (the reading is your HP
/// from before the 0, or you rolled the shop since), held `HP_RESTORE_CONFIRM_MS`; otherwise 0.
fn restore_or_hold_zero(st: &mut ActiveTrackerState, now_ms_val: i64, raw: i64) -> i64 {
    let Some(zero) = st.zero_hp.clone() else {
        return 0;
    };
    let back_to_before = (raw - zero.hp_before).abs() <= 2;
    if !back_to_before && !alive_since(st, zero.at_ms, None) {
        st.pending_hp_restore = None;
        return 0;
    }
    match st.pending_hp_restore {
        Some((value, first_ms)) if (raw - value).abs() <= 2 => {
            if now_ms_val.saturating_sub(first_ms) < HP_RESTORE_CONFIRM_MS {
                return 0;
            }
            st.pending_hp_restore = None;
            st.zero_hp = None;
            st.hp_restored_since = Some(zero.stage);
            if st.stage_start_hp == Some(0) {
                st.stage_start_hp = Some(raw);
            }
            raw
        }
        _ => {
            st.pending_hp_restore = Some((raw, now_ms_val));
            0
        }
    }
}

fn sanitize_self_hp_inner(
    st: &mut ActiveTrackerState,
    stage: &str,
    now_ms_val: i64,
    raw_hp: Option<i64>,
) -> Option<i64> {
    let raw = match raw_hp {
        Some(v) => v,
        None => {
            if let Some((_, first_ms)) = st.pending_hp_jump {
                if now_ms_val.saturating_sub(first_ms) > 3_000 {
                    st.pending_hp_jump = None;
                }
            }
            return None;
        }
    };
    let is_stage1 = parse_stage_parts(stage).map(|(s, _)| s == 1).unwrap_or(false);
    let Some(prev) = st.last_self_hp else {
        // First reading on Stage 1: ignore obvious tiny noise (< 50) unless confirmed
        if is_stage1 && raw < 50 {
            return None;
        }
        return Some(raw);
    };

    // No combat on a carousel: past the previous round's late damage, your HP cannot change
    // there and any different reading is a misread of the rearranged sidebar.
    let elapsed_in_stage_ms = if st.last_stage.as_deref() == Some(stage) {
        now_ms_val.saturating_sub(st.stage_entered_at_ms)
    } else {
        0
    };
    if !is_stage1
        && is_carousel_stage(stage)
        && elapsed_in_stage_ms > LATE_DAMAGE_WINDOW_MS
        && raw != prev
    {
        st.pending_hp_jump = None;
        return Some(prev);
    }

    // More than one round can take: a misread, or a surrender. Wait long enough to tell them
    // apart; playing on (rolling, levelling) in the meantime proves it was a misread.
    if !is_stage1 && prev - raw > max_plausible_round_loss(stage) {
        st.pending_hp_jump = None;
        match st.pending_hp_drop {
            Some(p) if (raw - p.value).abs() <= 2 && !alive_since(st, p.first_ms, p.level) => {
                if now_ms_val.saturating_sub(p.first_ms) >= BIG_HP_DROP_CONFIRM_MS {
                    st.pending_hp_drop = None;
                    return Some(raw);
                }
            }
            _ => {
                st.pending_hp_drop = Some(PendingHpDrop {
                    value: raw,
                    first_ms: now_ms_val,
                    level: st.last_self_level,
                });
            }
        }
        return Some(prev);
    }
    st.pending_hp_drop = None;

    // Physically impossible in Stage 1 PvE to drop from >= 75 HP down to < 55 HP
    if is_stage1 && prev >= 75 && raw < 55 {
        st.pending_hp_jump = None;
        return Some(prev);
    }

    // Stage 3+ outside augment rounds has no real heal bigger than a few HP. A large rise there is
    // almost always another sidebar number adopted as self HP — e.g. once your own row loses its HP
    // digits on elimination (seen live: 8 -> 38 on 5-2, recorded as WIN +30). Only accept it if the
    // same reading holds for >= 20s; any normal reading in between resets the wait.
    const LATE_RISE_MAX: i64 = 12;
    const LATE_RISE_CONFIRM_MS: i64 = 20_000;
    const LATE_RISE_LOW_HP: i64 = 15;
    let late_non_augment = parse_stage_parts(stage).map(|(s, _)| s >= 3).unwrap_or(false)
        && !matches!(stage, "3-2" | "4-2");
    if late_non_augment && raw > prev + LATE_RISE_MAX {
        match st.pending_hp_rise {
            // From low HP (<= 15) a big rise is never real: you are almost certainly dead and
            // the number belongs to someone else, however long it stays on screen.
            Some((pending_val, first_ms)) if (raw - pending_val).abs() <= 2 && prev > LATE_RISE_LOW_HP => {
                if now_ms_val.saturating_sub(first_ms) >= LATE_RISE_CONFIRM_MS {
                    st.pending_hp_rise = None;
                    st.pending_hp_jump = None;
                    return Some(raw);
                }
            }
            Some((pending_val, _)) if (raw - pending_val).abs() <= 2 => {}
            _ => st.pending_hp_rise = Some((raw, now_ms_val)),
        }
        return Some(prev);
    }
    st.pending_hp_rise = None;

    // Require independent confirmation >= 1300ms apart (strictly past Swift's 1.2s Strip 4 cache)
    // for ANY HP change (drop or heal) so a 1-frame OCR glitch of any size can NEVER poison state or SQLite.
    if raw != prev {
        const HP_JUMP_CONFIRM_MS: i64 = 1_300;
        const HP_JUMP_STALE_MS: i64 = 5_000;
        match st.pending_hp_jump {
            Some((pending_val, first_ms))
                if (raw - pending_val).abs() <= 2
                    && now_ms_val.saturating_sub(first_ms) >= HP_JUMP_CONFIRM_MS
                    && now_ms_val.saturating_sub(first_ms) <= HP_JUMP_STALE_MS =>
            {
                st.pending_hp_jump = None;
                return Some(raw);
            }
            Some((pending_val, first_ms))
                if (raw - pending_val).abs() <= 2
                    && now_ms_val.saturating_sub(first_ms) < HP_JUMP_CONFIRM_MS =>
            {
                return Some(prev);
            }
            _ => {
                st.pending_hp_jump = Some((raw, now_ms_val));
                return Some(prev);
            }
        }
    }

    st.pending_hp_jump = None;
    Some(raw)
}
