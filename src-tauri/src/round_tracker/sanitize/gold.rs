//! Gold OCR sanitizing and shop-roll detection.

use crate::round_tracker::ocr::{count_truly_new_tokens, parse_stage_parts};
use crate::round_tracker::ActiveTrackerState;

/// Gold went down by at least a reroll's cost (2g) between two readings.
pub(in crate::round_tracker) fn gold_dropped(cur_gold: Option<i64>, prev_gold: Option<i64>) -> bool {
    matches!((cur_gold, prev_gold), (Some(c), Some(p)) if p - c >= 2)
}

/// How long a gold drop that no roll has claimed yet still counts as "this shop change was paid":
/// gold OCR and the shop strip refresh on different ticks, so the drop often shows up one tick
/// before (or after) the new shop.
pub(in crate::round_tracker) const PAID_ROLL_GOLD_WINDOW_MS: i64 = 1_500;

/// A gold drop seen within the last `PAID_ROLL_GOLD_WINDOW_MS` that no counted roll has used yet.
pub(in crate::round_tracker) fn recent_unclaimed_gold_drop(now_ms_val: i64, last_gold_drop_at_ms: i64, last_roll_at_ms: i64) -> bool {
    last_gold_drop_at_ms > 0
        && last_gold_drop_at_ms > last_roll_at_ms
        && now_ms_val.saturating_sub(last_gold_drop_at_ms) <= PAID_ROLL_GOLD_WINDOW_MS
}

/// Suppress counting the automatic free round-start shop refresh as a roll when the stage badge
/// flips slightly before the new round's shop renders (only when gold did not drop by >= 2g).
pub(in crate::round_tracker) fn is_stage_start_free_refresh(elapsed_in_stage_ms: i64, gold_dropped: bool) -> bool {
    elapsed_in_stage_ms < 2_500 && !gold_dropped
}

/// Determine whether `shop_tokens` represents a real shop reroll vs `.fast` OCR flicker.
/// `gold_dropped`: a >= 2g gold drop accompanies this shop change (see `recent_unclaimed_gold_drop`).
pub(in crate::round_tracker) fn detect_real_roll(
    shop_tokens: &[String],
    last_shop_tokens: &[String],
    prev_shop_tokens: &[String],
    gold_dropped: bool,
    now_ms_val: i64,
    last_roll_at_ms: i64,
    is_carousel: bool,
) -> bool {
    let min_tokens = if gold_dropped { 2 } else { 3 };
    if is_carousel || shop_tokens.len() < min_tokens || last_shop_tokens.is_empty() {
        return false;
    }
    // Reject A -> B -> A oscillation caused by OCR jitter flickering between two readings
    // (only when gold did NOT drop — a paid >= 2g drop already confirms a real reroll even with duplicate shop units).
    if !gold_dropped
        && !prev_shop_tokens.is_empty()
        && count_truly_new_tokens(shop_tokens, prev_shop_tokens) <= 1
    {
        return false;
    }
    let truly_new = count_truly_new_tokens(shop_tokens, last_shop_tokens);
    let since_last_ms = now_ms_val.saturating_sub(last_roll_at_ms);

    if gold_dropped {
        // Paid reroll confirmed by gold drop >= 2g: 2+ genuinely new shop champions is enough
        truly_new >= 2 && since_last_ms >= 220
    } else {
        // Free reroll or throttled gold OCR: require >= 3 completely new champions + 550ms cooldown
        truly_new >= 3 && since_last_ms >= 550
    }
}

/// One tick of shop/roll bookkeeping: note gold drops, reset per-round roll state on a stage
/// change, absorb the free round-start refresh, count real rerolls, then advance `last_self_gold`.
/// `raw_gold` is the unsanitized reading, `eff_gold` the accepted one.
#[allow(clippy::too_many_arguments)]
pub(in crate::round_tracker) fn track_shop_rolls(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    tick_now: i64,
    raw_gold: Option<i64>,
    eff_gold: Option<i64>,
    shop_tokens: &[String],
    modal_covering_shop: bool,
    is_carousel: bool,
) {
    // If sanitize_self_gold is holding a >25g fast roll-down drop, still let detect_real_roll
    // and burst_mode see the gold drop so we don't miss rolls at the start of a roll-down.
    let roll_gold = if st.pending_gold_spike.is_some() && gold_dropped(raw_gold, st.last_self_gold) {
        raw_gold
    } else {
        eff_gold
    };
    // Compare with what this detector saw last tick, not `last_self_gold`: while a big drop waits
    // for confirmation `last_self_gold` stays at the old value, so every tick of that wait would
    // look like a fresh drop and pay for OCR flicker in the shop strip.
    if gold_dropped(roll_gold, st.last_roll_gold.or(st.last_self_gold)) {
        st.last_gold_drop_at_ms = tick_now;
    }
    if roll_gold.is_some() {
        st.last_roll_gold = roll_gold;
    }
    // Gold OCR and the shop strip refresh on different ticks: a drop seen up to 1.5s earlier
    // in this round that no counted roll has claimed yet still marks a shop change as paid.
    let paid_shop_change = recent_unclaimed_gold_drop(tick_now, st.last_gold_drop_at_ms, st.last_roll_at_ms)
        && st.last_gold_drop_at_ms >= st.stage_entered_at_ms;

    if stage_changed {
        st.last_stage = Some(stage.to_string());
        st.stage_roll_count = 0;
        st.stage_free_refresh_absorbed = false;
        st.stage_leveled_up = false;
        st.prev_shop_tokens.clear();
        st.last_shop_tokens = if modal_covering_shop {
            Vec::new()
        } else {
            shop_tokens.to_vec()
        };
    } else if modal_covering_shop {
        // Skip roll detection while an Augment or Item Anvil/Armory modal covers the shop bar.
        // The shop can refresh under the modal (round start on 3-2 / 4-2): drop the baseline
        // so the first shop seen after it closes is re-learned instead of counted as a roll.
        st.last_shop_tokens.clear();
        st.prev_shop_tokens.clear();
    } else if !st.stage_free_refresh_absorbed
        && is_stage_start_free_refresh(tick_now.saturating_sub(st.stage_entered_at_ms), paid_shop_change)
        && shop_tokens.len() >= 3
        && count_truly_new_tokens(shop_tokens, &st.last_shop_tokens) >= 2
    {
        // Absorb at most ONE automatic round-start shop refresh into baseline without counting a roll
        st.stage_free_refresh_absorbed = true;
        st.last_shop_tokens = shop_tokens.to_vec();
    } else if detect_real_roll(
        shop_tokens,
        &st.last_shop_tokens,
        &st.prev_shop_tokens,
        paid_shop_change,
        tick_now,
        st.last_roll_at_ms,
        is_carousel,
    ) {
        st.stage_roll_count += 1;
        st.last_roll_at_ms = tick_now;
        st.prev_shop_tokens = std::mem::replace(&mut st.last_shop_tokens, shop_tokens.to_vec());
    } else if st.last_shop_tokens.is_empty() && shop_tokens.len() >= 3 {
        st.last_shop_tokens = shop_tokens.to_vec();
    }

    if let Some(g) = eff_gold {
        st.last_self_gold = Some(g);
    }
}

/// A jump to 100g+ from under 65g, or to the 90s from 25g or less: no round pays that much at
/// once, but a coin icon or streak counter glued onto the digits reads exactly like it (seen live:
/// 2 -> 97 and 2 -> 194 on Stage 1-2, 20 -> 204 and 5 -> 204 on Stage 4-5).
fn looks_glued_gold(prev: i64, raw: i64) -> bool {
    (raw >= 100 && prev < 65) || ((90..100).contains(&raw) && prev <= 25)
}

/// Guard against 1-frame gold OCR spikes (e.g. coin icon glued onto "2" -> "92" or stray bench numbers).
/// Any sudden upward jump > 20g (Stage 1) or > 35g (Stage 2+) requires a 2nd reading >= 600ms later.
pub(in crate::round_tracker) fn sanitize_self_gold(
    st: &mut ActiveTrackerState,
    stage: &str,
    now_ms_val: i64,
    raw_gold: Option<i64>,
) -> Option<i64> {
    let raw = match raw_gold {
        Some(v) => v,
        None => {
            st.pending_gold_spike = None;
            return None;
        }
    };
    let is_stage1 = parse_stage_parts(stage).map(|(s, _)| s == 1).unwrap_or(false);
    let max_instant_gain = if is_stage1 { 20 } else { 35 };

    if let Some(prev) = st.last_self_gold {
        // The coin icon or the streak counter read as digits beside your gold: "9" or "19" in
        // front (2 -> 97, 2 -> 194), the streak behind (20 -> 204). The glued text is as still as
        // the gold itself, so waiting for a 2nd reading confirms it: never accept it.
        if raw - prev > max_instant_gain && looks_glued_gold(prev, raw) {
            st.pending_gold_spike = None;
            return Some(prev);
        }
        // Guard both sudden upward spikes (coin glued onto digit: 2 -> 92) AND sudden downward
        // 1-frame truncations (52 -> 5) unless sustained >= 600ms.
        let is_up_spike = raw - prev > max_instant_gain;
        let is_down_glitch = prev - raw > 25;
        if is_up_spike || is_down_glitch {
            match st.pending_gold_spike {
                Some((pending_val, first_ms))
                    if (is_down_glitch && pending_val < prev && raw <= pending_val + 3)
                        || (is_up_spike && pending_val > prev && raw >= pending_val - 3) =>
                {
                    if now_ms_val.saturating_sub(first_ms) >= 600 {
                        st.pending_gold_spike = None;
                        return Some(raw);
                    }
                    // Keep original first_ms so continuous roll-downs (50->22->16->10) confirm without livelock
                    st.pending_gold_spike = Some((raw, first_ms));
                    return Some(prev);
                }
                _ => {
                    st.pending_gold_spike = Some((raw, now_ms_val));
                    return Some(prev);
                }
            }
        }
    } else if is_stage1 && raw > 55 {
        // First gold reading on Stage 1 cannot plausibly be > 55g on a single unconfirmed tick
        match st.pending_gold_spike {
            Some((pending_val, first_ms))
                if (raw - pending_val).abs() <= 3
                    && now_ms_val.saturating_sub(first_ms) >= 600 =>
            {
                st.pending_gold_spike = None;
                return Some(raw);
            }
            Some((pending_val, _)) if (raw - pending_val).abs() <= 3 => {
                return None;
            }
            _ => {
                st.pending_gold_spike = Some((raw, now_ms_val));
                return None;
            }
        }
    }

    st.pending_gold_spike = None;
    Some(raw)
}
