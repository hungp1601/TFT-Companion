use crate::db::LobbyHpSnapshot;

use super::ocr::{
    count_truly_new_tokens, is_carousel_stage, is_pve_stage, norm_name, parse_stage_parts,
    stage_to_seq,
};
use super::ActiveTrackerState;

/// Gold went down by at least a reroll's cost (2g) between two readings.
pub(super) fn gold_dropped(cur_gold: Option<i64>, prev_gold: Option<i64>) -> bool {
    matches!((cur_gold, prev_gold), (Some(c), Some(p)) if p - c >= 2)
}

/// How long a gold drop that no roll has claimed yet still counts as "this shop change was paid":
/// gold OCR and the shop strip refresh on different ticks, so the drop often shows up one tick
/// before (or after) the new shop.
pub(super) const PAID_ROLL_GOLD_WINDOW_MS: i64 = 1_500;

/// A gold drop seen within the last `PAID_ROLL_GOLD_WINDOW_MS` that no counted roll has used yet.
pub(super) fn recent_unclaimed_gold_drop(now_ms_val: i64, last_gold_drop_at_ms: i64, last_roll_at_ms: i64) -> bool {
    last_gold_drop_at_ms > 0
        && last_gold_drop_at_ms > last_roll_at_ms
        && now_ms_val.saturating_sub(last_gold_drop_at_ms) <= PAID_ROLL_GOLD_WINDOW_MS
}

/// Suppress counting the automatic free round-start shop refresh as a roll when the stage badge
/// flips slightly before the new round's shop renders (only when gold did not drop by >= 2g).
pub(super) fn is_stage_start_free_refresh(elapsed_in_stage_ms: i64, gold_dropped: bool) -> bool {
    elapsed_in_stage_ms < 2_500 && !gold_dropped
}

/// Determine whether `shop_tokens` represents a real shop reroll vs `.fast` OCR flicker.
/// `gold_dropped`: a >= 2g gold drop accompanies this shop change (see `recent_unclaimed_gold_drop`).
pub(super) fn detect_real_roll(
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
pub(super) fn track_shop_rolls(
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

/// Guard against 1-frame gold OCR spikes (e.g. coin icon glued onto "2" -> "92" or stray bench numbers).
/// Any sudden upward jump > 20g (Stage 1) or > 35g (Stage 2+) requires a 2nd reading >= 600ms later.
pub(super) fn sanitize_self_gold(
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

/// Guard against 1-frame HP OCR glitches (e.g. "100" truncated to "10", stray "7" on Stage 1,
/// or "39" truncated to "9" on Stage 5) before updating `st.last_self_hp`, `st.last_lobby_hp`, or SQLite.
pub(super) fn sanitize_self_hp(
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

    // Once eliminated (0 HP) on Stage 2+, a player spectating the lobby can never heal back above 0.
    if !is_stage1 && prev == 0 && raw > 0 {
        st.pending_hp_jump = None;
        return Some(0);
    }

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

/// Any level rise must be read again this long after the first reading (past the Swift level
/// strip's 1.2s result reuse, so it is an independent OCR) before it is accepted.
pub(super) const LEVEL_CONFIRM_MS: i64 = 1_300;
/// Level never really drops: a steady reading exactly 1 below for this long means the accepted
/// level was a misread (5 <-> 6) and is corrected.
pub(super) const LEVEL_DROP_CONFIRM_MS: i64 = 5_000;

/// Guard against 1-frame level OCR drops (e.g. tooltip/modal occlusion reading Lv 6 -> Lv 1 -> Lv 6
/// which would falsely set `leveled_up = true`), 1-frame upward misreads (Lv 5 -> Lv 6, Lv 3 -> Lv 8),
/// and an accepted +1 misread that would otherwise stick for the rest of the match.
pub(super) fn sanitize_self_level(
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

pub(super) struct RetroactiveRoundPatch {
    pub(super) stage: String,
    /// Result to stamp on `stage` ("LOSS" for PvP / death rounds, "PVE" keeps a PvE round's result).
    pub(super) result: &'static str,
    pub(super) self_hp: i64,
    pub(super) hp_delta: i64,
    pub(super) lobby_hp: Vec<LobbyHpSnapshot>,
}

/// Result of applying one tick's self-HP reading to the tracker state.
pub(super) struct SelfHpTick {
    /// Accepted (sanitized) self HP for this tick.
    pub(super) self_hp: Option<i64>,
    pub(super) hp_delta: Option<i64>,
    pub(super) result: String,
    pub(super) retro: Option<RetroactiveRoundPatch>,
}

/// One tick of self-HP handling, exactly as the live tracker runs it: sanitize the raw OCR value
/// (Live API values are exact and skip it), remember the last round HP was really read
/// (`hp_read_this_frame`: not a stale value carried over from the previous frame), write the
/// accepted value into the self lobby row, resolve the round result, then advance `last_self_hp`.
/// The caller still owns `st.last_stage` (updated after roll detection).
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_self_hp_tick(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    now_ms_val: i64,
    raw_hp: Option<i64>,
    hp_exact: bool,
    hp_read_this_frame: bool,
    lobby_hp: &mut [LobbyHpSnapshot],
) -> SelfHpTick {
    let self_hp = if hp_exact {
        raw_hp
    } else {
        sanitize_self_hp(st, stage, now_ms_val, raw_hp)
    };
    if let (true, Some(raw), Some(eff)) = (hp_read_this_frame, raw_hp, self_hp) {
        if eff > 0 && (raw - eff).abs() <= 2 {
            st.last_alive_stage = Some(stage.to_string());
        }
    }
    if let Some(hp) = self_hp {
        if let Some(self_entry) = lobby_hp.iter_mut().find(|x| x.is_self) {
            self_entry.hp = hp;
            self_entry.eliminated = hp <= 0;
        }
    }
    let (hp_delta, result, retro) =
        resolve_round_hp_and_result(st, stage, stage_changed, now_ms_val, self_hp, lobby_hp);
    if let Some(hp) = self_hp {
        st.last_self_hp = Some(hp);
    }
    SelfHpTick {
        self_hp,
        hp_delta,
        result,
        retro,
    }
}

/// Update per-stage HP baselines on `st`, compute the round's true `hp_delta` and `result`
/// relative to `stage_start_hp` (not tick-to-tick `last_self_hp`), and detect late-arriving
/// damage from `prev_stage` within the first 8s of a new stage.
///
/// `self_hp` must already be confirmed: `sanitize_self_hp` only lets an HP change through after
/// an independent >= 1300ms re-read, and the Live Client API value is exact.
pub(super) fn resolve_round_hp_and_result(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    now_ms_val: i64,
    self_hp: Option<i64>,
    lobby_hp: &mut [LobbyHpSnapshot],
) -> (Option<i64>, String, Option<RetroactiveRoundPatch>) {
    if stage_changed {
        let is_adjacent_transition = match (
            st.last_stage.as_deref().and_then(stage_to_seq),
            stage_to_seq(stage),
        ) {
            (Some(a), Some(b)) => b == a + 1,
            _ => false,
        };
        let jumped_from_gap = st.last_stage.is_some() && !is_adjacent_transition;
        st.prev_stage = st.last_stage.clone();
        st.prev_stage_start_hp = st.stage_start_hp;
        st.prev_stage_start_lobby_hp = st.stage_start_lobby_hp.clone();
        st.stage_entered_at_ms = now_ms_val;
        st.stage_jumped_from_gap = jumped_from_gap;
        st.stage_start_hp = if jumped_from_gap {
            self_hp.or(st.last_self_hp)
        } else {
            st.last_self_hp.or(self_hp)
        };
        st.stage_start_lobby_hp = if jumped_from_gap && !lobby_hp.is_empty() {
            lobby_hp.iter().map(|e| (e.name.clone(), e.hp)).collect()
        } else if !st.last_lobby_hp.is_empty() {
            st.last_lobby_hp.clone()
        } else {
            lobby_hp.iter().map(|e| (e.name.clone(), e.hp)).collect()
        };
    }

    if st.stage_start_hp.is_none() {
        if let Some(hp) = self_hp {
            st.stage_start_hp = Some(hp);
        }
    }
    for entry in lobby_hp.iter() {
        st.stage_start_lobby_hp.entry(entry.name.clone()).or_insert(entry.hp);
    }

    let elapsed_in_stage_ms = now_ms_val.saturating_sub(st.stage_entered_at_ms);
    let mut retro_patch: Option<RetroactiveRoundPatch> = None;

    // Damage from the previous round (combat projectiles, a lost PvE round, or the 1.2s HP OCR
    // cache plus the 1.3s sanitize confirmation) can land a few seconds AFTER the stage badge
    // flips to the next round. Settle it on the round it belongs to.
    if elapsed_in_stage_ms <= 8_000 {
        // After an Alt-Tab / non-adjacent stage jump (e.g. 2-2 -> 2-5), or a garbled mid-game
        // first-frame HP read (e.g. 10 -> 85), rebase this stage's starting HP on the first confirmed reading.
        if st.stage_jumped_from_gap {
            if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                if cur != start {
                    st.stage_start_hp = Some(cur);
                    for entry in lobby_hp.iter() {
                        st.stage_start_lobby_hp.insert(entry.name.clone(), entry.hp);
                    }
                    st.stage_jumped_from_gap = false;
                }
            }
        } else if st.prev_stage.is_none() && elapsed_in_stage_ms <= 6_000 {
            if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                if cur > start + 35 {
                    st.stage_start_hp = Some(cur);
                }
            }
        }
        if let Some(prev_stage) = st.prev_stage.clone() {
            let is_adjacent = match (stage_to_seq(&prev_stage), stage_to_seq(stage)) {
                (Some(a), Some(b)) => b == a + 1,
                _ => false,
            };
            // Carousel never deals damage; a lost PvP *or PvE* round does.
            if is_adjacent && !is_carousel_stage(&prev_stage) {
                if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                    if cur < start {
                        let prev_delta = st
                            .prev_stage_start_hp
                            .map(|ps_start| cur - ps_start)
                            .unwrap_or(cur - start);
                        let prev_lobby_hp: Vec<LobbyHpSnapshot> = lobby_hp
                            .iter()
                            .map(|e| {
                                let d = st.prev_stage_start_lobby_hp.get(&e.name).map(|s| e.hp - *s);
                                LobbyHpSnapshot {
                                    name: e.name.clone(),
                                    hp: e.hp,
                                    hp_delta: d,
                                    is_self: e.is_self,
                                    eliminated: e.eliminated,
                                }
                            })
                            .collect();
                        retro_patch = Some(RetroactiveRoundPatch {
                            stage: prev_stage.clone(),
                            result: if is_pve_stage(&prev_stage) { "PVE" } else { "LOSS" },
                            self_hp: cur,
                            hp_delta: prev_delta,
                            lobby_hp: prev_lobby_hp,
                        });
                        st.stage_start_hp = Some(cur);
                        for entry in lobby_hp.iter() {
                            if let Some(s_hp) = st.stage_start_lobby_hp.get_mut(&entry.name) {
                                if entry.hp < *s_hp {
                                    *s_hp = entry.hp;
                                }
                            }
                        }
                    }
                }
            }
        }
    } else {
        st.stage_jumped_from_gap = false;
    }

    let is_pve = is_pve_stage(stage);
    let is_carousel = is_carousel_stage(stage);
    // Augment stages (2-1, 3-2, 4-2) have ~40s planning; standard PvP rounds have ~30s planning.
    // Wait an extra 10s into combat before stamping WIN so late-combat losses are less likely to
    // stick as WIN if the player alt-tabs mid-fight.
    let planning_window_ms: i64 = if matches!(stage, "2-1" | "3-2" | "4-2") {
        42_000
    } else {
        32_000
    };
    let win_window_ms = planning_window_ms + 10_000;

    // Pre-combat healing augments (e.g. Tiny Titans +30, Metabolic Accelerator +2) during planning
    // raise the baseline.
    if !is_pve && !is_carousel && elapsed_in_stage_ms <= planning_window_ms {
        if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
            if cur > start && cur <= start + 35 {
                st.stage_start_hp = Some(cur);
            }
        }
    }

    for entry in lobby_hp.iter_mut() {
        entry.hp_delta = st.stage_start_lobby_hp.get(&entry.name).map(|start| entry.hp - *start);
    }

    // Entered this round already at 0 HP (Stage 2+): the player is out and only spectating.
    let is_stage1 = parse_stage_parts(stage).map(|(s, _)| s == 1).unwrap_or(false);
    let spectating_dead = !is_stage1 && st.stage_start_hp == Some(0) && self_hp.unwrap_or(0) == 0;

    let hp_delta = if spectating_dead {
        Some(0)
    } else {
        match (self_hp, st.stage_start_hp) {
            (Some(cur), Some(start)) => Some(cur - start),
            _ => None,
        }
    };

    let result = if spectating_dead {
        "ELIMINATED".to_string()
    } else if is_pve {
        "PVE".to_string()
    } else if is_carousel {
        "CAROUSEL".to_string()
    } else if let Some(delta) = hp_delta {
        if delta < 0 {
            "LOSS".to_string()
        } else if elapsed_in_stage_ms >= win_window_ms {
            "WIN".to_string()
        } else {
            // Still in planning or early combat: don't prematurely mark a PvP round WIN
            "UNKNOWN".to_string()
        }
    } else {
        "UNKNOWN".to_string()
    };

    (hp_delta, result, retro_patch)
}

/// An opponent's row counts as dead once it has gone this long without its HP being read while
/// other rows still were. A player who died last round stops being read a whole planning phase
/// (~30s) before the session ends; a living player is read every few seconds.
pub(super) const OPPONENT_STALE_READ_MS: i64 = 15_000;

/// Was this opponent still standing at `at_ms`? A dead player's sidebar row loses its HP digits,
/// so its last value never reaches 0: judge by when the row was last read instead. A row still
/// read after `at_ms` was alive then; one last read within `OPPONENT_STALE_READ_MS` before it is
/// presumed alive if its HP was > 0. Rows with no read history fall back to HP > 0.
pub(super) fn opponent_alive_at(st: &ActiveTrackerState, name: &str, hp: i64, at_ms: Option<i64>) -> bool {
    match (at_ms, st.lobby_last_read_ms.get(name)) {
        (Some(at), Some(&read_ms)) => read_ms > at || (hp > 0 && at - read_ms <= OPPONENT_STALE_READ_MS),
        _ => hp > 0,
    }
}

/// Latest sidebar read of any row (yours included): screens without the sidebar (placement
/// popup, victory screen) must not make everyone look dead.
fn latest_sidebar_read_ms(st: &ActiveTrackerState) -> Option<i64> {
    st.lobby_last_read_ms.values().copied().max()
}

/// When your own HP was last really read from the sidebar.
fn self_last_read_ms(st: &ActiveTrackerState) -> Option<i64> {
    let self_norm = norm_name(&st.self_short_name);
    if self_norm.is_empty() {
        return None;
    }
    st.lobby_last_read_ms
        .iter()
        .filter(|(n, _)| norm_name(n) == self_norm)
        .map(|(_, &ms)| ms)
        .max()
}

/// Opponent still standing at the end of the session (see `opponent_alive_at`).
pub(super) fn opponent_presumed_alive(st: &ActiveTrackerState, name: &str, hp: i64) -> bool {
    opponent_alive_at(st, name, hp, latest_sidebar_read_ms(st))
}

/// Opponents standing at `at_ms`, or `None` when no opponent HP was ever recorded.
fn opponents_alive_at(st: &ActiveTrackerState, at_ms: Option<i64>) -> Option<i64> {
    let self_norm = norm_name(&st.self_short_name);
    let is_self = |name: &str| !self_norm.is_empty() && norm_name(name) == self_norm;
    let mut any = false;
    let mut alive = 0;
    for (name, &hp) in &st.last_lobby_hp {
        if is_self(name) {
            continue;
        }
        any = true;
        if opponent_alive_at(st, name, hp, at_ms) {
            alive += 1;
        }
    }
    any.then_some(alive)
}

/// The rest of the sidebar was still read this long after your own row stopped being read:
/// the OCR works, only your row is gone (eliminated / surrendered), whatever HP it last showed.
pub(super) const SELF_ROW_GONE_MS: i64 = 60_000;

/// Spectated to the end of the match (no "left game" in TFT.log): your own HP was not read for
/// at least 3 rounds while the stage kept advancing, and either the last real HP was already low
/// or the other rows kept being read long after yours vanished (a surrender at high HP). Never
/// when every opponent is already out: then you won and your row was simply not read.
pub(super) fn looks_eliminated_while_spectating(st: &ActiveTrackerState) -> bool {
    let (Some(alive), Some(last)) = (
        st.last_alive_stage.as_deref().and_then(stage_to_seq),
        st.last_stage.as_deref().and_then(stage_to_seq),
    ) else {
        return false;
    };
    if last - alive < 3 || opponents_alive_at(st, latest_sidebar_read_ms(st)) == Some(0) {
        return false;
    }
    let low_hp = st.last_self_hp.map(|hp| hp <= 40).unwrap_or(false);
    let self_norm = norm_name(&st.self_short_name);
    let others_latest = st
        .lobby_last_read_ms
        .iter()
        .filter(|(n, _)| self_norm.is_empty() || norm_name(n) != self_norm)
        .map(|(_, &ms)| ms)
        .max();
    let self_row_gone = matches!(
        (self_last_read_ms(st), others_latest),
        (Some(me), Some(others)) if others - me >= SELF_ROW_GONE_MS
    );
    low_hp || self_row_gone
}

/// Final placement + death-round patch for a session whose local player was eliminated
/// (left the match early per TFT.log, or last confirmed HP was 0).
///
/// TFT shows the "you placed #N" screen the instant HP hits 0 and most players leave within
/// ~1-2s, before the HP OCR (>= 1.3s confirmation) can ever read 0 — so the round you died on
/// stays recorded with stale HP / WIN. Patch it to LOSS at 0 HP. When 0 HP was already confirmed
/// (player kept spectating) the death round is already recorded and is left untouched.
pub(super) fn resolve_elimination(st: &ActiveTrackerState) -> (Option<i64>, Option<RetroactiveRoundPatch>) {
    let self_norm = norm_name(&st.self_short_name);
    let is_self = |name: &str| !self_norm.is_empty() && norm_name(name) == self_norm;

    // Eliminated with N opponents still standing when you went out => placed N + 1 (never 1st).
    // Judged at your last own-HP read, not at session end: a spectator who stayed on would
    // otherwise only count the players still alive at the very end.
    let died_at = self_last_read_ms(st).or_else(|| latest_sidebar_read_ms(st));
    let placement = opponents_alive_at(st, died_at).map(|alive| (alive + 1).clamp(2, 8));

    let already_recorded = st.last_self_hp == Some(0);
    // You die at the end of the last round in which your own HP was still read; any later
    // rounds were spectated. Fall back to the last tracked round.
    let death_stage = st.last_alive_stage.as_ref().or(st.last_stage.as_ref());
    let is_last_stage = death_stage == st.last_stage.as_ref();
    let patch = match (death_stage, already_recorded) {
        (Some(stage), false) if parse_stage_parts(stage).map(|(s, _)| s >= 2).unwrap_or(false) => {
            // HP held on entry to the death round (sanitize keeps the last real value)
            let start_hp = if is_last_stage {
                st.stage_start_hp.or(st.last_self_hp)
            } else {
                st.last_self_hp
            }
            .unwrap_or(0)
            .max(0);
            let lobby_hp: Vec<LobbyHpSnapshot> = st
                .last_lobby_hp
                .iter()
                .map(|(name, hp)| {
                    let self_row = is_self(name);
                    let hp = if self_row { 0 } else { *hp };
                    LobbyHpSnapshot {
                        name: name.clone(),
                        hp,
                        hp_delta: st.stage_start_lobby_hp.get(name).map(|s| hp - *s),
                        is_self: self_row,
                        eliminated: hp <= 0,
                    }
                })
                .collect();
            // End-of-session lobby HP describes the last round, not an earlier death round:
            // leave that round's own lobby snapshot untouched (empty = keep).
            let mut lobby_hp = if is_last_stage { lobby_hp } else { Vec::new() };
            lobby_hp.sort_by(|a, b| b.hp.cmp(&a.hp).then_with(|| a.name.cmp(&b.name)));
            Some(RetroactiveRoundPatch {
                stage: stage.clone(),
                result: "LOSS",
                self_hp: 0,
                hp_delta: -start_hp,
                lobby_hp,
            })
        }
        _ => None,
    };
    (placement, patch)
}
