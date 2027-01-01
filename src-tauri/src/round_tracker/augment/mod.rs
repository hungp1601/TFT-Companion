mod cursor;
mod icon_check;

pub(in crate::round_tracker) use cursor::*;
pub(in crate::round_tracker) use icon_check::*;

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};

use crate::augment_scanner::{AugmentScanPayload, DetectedAugmentSlot};
use crate::db::{self, RoundAugmentChoice, RoundAugmentOption};
use crate::{hlog, overlay, process_watcher, AppState};

use super::augment_icon;
use super::ocr::stage_to_seq;
use super::{now_ms, ActiveTrackerState, ACTIVE_STATE};

#[derive(Debug, Clone)]
pub(in crate::round_tracker) struct AugmentSlotAnchor {
    pub(in crate::round_tracker) slot_index: usize,
    pub(in crate::round_tracker) anchor_x: f64,
    pub(in crate::round_tracker) anchor_y: f64,
    pub(in crate::round_tracker) api_name: String,
    pub(in crate::round_tracker) name_vi: String,
    pub(in crate::round_tracker) name_en: String,
    pub(in crate::round_tracker) name_ko: String,
}

#[derive(Debug, Default, Clone)]
pub(in crate::round_tracker) struct PendingAugmentRound {
    pub(in crate::round_tracker) stage: String,
    pub(in crate::round_tracker) stage_provisional: bool,
    pub(in crate::round_tracker) opened_at_ms: i64,
    pub(in crate::round_tracker) suspended_by_focus_loss: bool,
    pub(in crate::round_tracker) choice: RoundAugmentChoice,
    pub(in crate::round_tracker) last_anchors: Vec<AugmentSlotAnchor>,
}

fn default_slot_anchor_x(slot_index: usize) -> f64 {
    match slot_index {
        0 => 0.27,
        1 => 0.50,
        _ => 0.73,
    }
}

/// Map a scanned augment card to its canonical 0/1/2 column using `anchor_x` when available,
/// so dropping 1 of the 3 cards on a single OCR frame does not shift rerolls into the wrong slot.
fn canonical_augment_slot_index(slot: &DetectedAugmentSlot) -> usize {
    if let Some(ax) = slot.anchor_x {
        if ax < 0.38 {
            0
        } else if ax <= 0.62 {
            1
        } else {
            2
        }
    } else {
        slot.index.min(2)
    }
}

/// Merge a newly scanned augment offering into `choice`, tracking initial offers vs per-slot rerolls.
/// Returns `true` if `choice` changed.
pub(in crate::round_tracker) fn merge_augment_offer_slots(
    choice: &mut RoundAugmentChoice,
    slots: &[DetectedAugmentSlot],
) -> bool {
    let mut changed = false;
    let mut current_final_slots = Vec::with_capacity(slots.len());
    // Card each column showed on the previous scan, to spot 1-frame OCR misreads (see below).
    let prev_in_column: Vec<(usize, String)> = choice
        .final_slots
        .iter()
        .filter_map(|api| {
            choice
                .offered
                .iter()
                .find(|o| o.api_name.eq_ignore_ascii_case(api))
                .map(|o| (o.slot_index, o.api_name.clone()))
        })
        .collect();
    let mut phantoms: Vec<String> = Vec::new();

    for slot in slots {
        // Ignore unmatched OCR noise slots so a single garbled card never creates a phantom reroll.
        let Some(api_name) = slot
            .matched_api_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
        else {
            continue;
        };
        let slot_idx = canonical_augment_slot_index(slot);
        current_final_slots.push(api_name.clone());

        let recorded = choice
            .offered
            .iter()
            .find(|o| o.api_name.eq_ignore_ascii_case(&api_name))
            .map(|o| (o.slot_index, o.roll_step));
        // A real reroll never brings the old card back. If this column returns to a card it
        // showed earlier, whatever it showed in between was a misread (fuzzy-matched garbled
        // text during the card flip) — drop it so it never appears as an offered augment.
        if let Some((rec_slot, rec_step)) = recorded {
            if rec_slot == slot_idx {
                if let Some((_, shown)) = prev_in_column.iter().find(|(c, _)| *c == slot_idx) {
                    let shown_later = choice.offered.iter().any(|o| {
                        o.api_name.eq_ignore_ascii_case(shown)
                            && o.slot_index == slot_idx
                            && o.roll_step > rec_step
                    });
                    if !shown.eq_ignore_ascii_case(&api_name) && shown_later {
                        phantoms.push(shown.clone());
                    }
                }
            }
        }
        if recorded.is_none() {
            let prev_in_slot = choice
                .offered
                .iter()
                .filter(|o| o.slot_index == slot_idx)
                .count();
            choice.offered.push(RoundAugmentOption {
                api_name,
                name_vi: if slot.name_vi.is_empty() {
                    slot.name_en.clone()
                } else {
                    slot.name_vi.clone()
                },
                name_en: if slot.name_en.is_empty() {
                    slot.name_vi.clone()
                } else {
                    slot.name_en.clone()
                },
                name_ko: if slot.name_ko.is_empty() {
                    slot.name_en.clone()
                } else {
                    slot.name_ko.clone()
                },
                icon: slot.icon.clone(),
                rarity: slot.rarity.clone(),
                tier: slot.tier.clone(),
                slot_index: slot_idx,
                rerolled: prev_in_slot > 0,
                roll_step: prev_in_slot,
            });
            changed = true;
        }
    }

    if !phantoms.is_empty() {
        let picked = choice.picked_api_name.clone().unwrap_or_default();
        let before = choice.offered.len();
        choice.offered.retain(|o| {
            o.api_name.eq_ignore_ascii_case(&picked)
                || !phantoms.iter().any(|p| p.eq_ignore_ascii_case(&o.api_name))
        });
        if choice.offered.len() != before {
            renumber_augment_rolls(choice);
            changed = true;
        }
    }

    if !current_final_slots.is_empty() && choice.final_slots != current_final_slots {
        choice.final_slots = current_final_slots;
        changed = true;
    }

    changed
}

/// Recompute `roll_step` / `rerolled` per column after options were removed.
fn renumber_augment_rolls(choice: &mut RoundAugmentChoice) {
    for col in 0..3 {
        let mut idxs: Vec<usize> = (0..choice.offered.len())
            .filter(|&i| choice.offered[i].slot_index == col)
            .collect();
        idxs.sort_by_key(|&i| choice.offered[i].roll_step);
        for (step, i) in idxs.into_iter().enumerate() {
            choice.offered[i].roll_step = step;
            choice.offered[i].rerolled = step > 0;
        }
    }
}

/// On close, keep per column only what can be real: the initial card, the card shown last
/// (the one on screen when the modal closed) and the picked card. Anything else in a column
/// with more than two entries came from a misread that never got corrected on screen.
/// Returns `true` if `choice` changed.
pub(in crate::round_tracker) fn prune_unconfirmed_augment_offers(choice: &mut RoundAugmentChoice) -> bool {
    let picked = choice.picked_api_name.clone().unwrap_or_default();
    let before = choice.offered.len();
    let mut keep = vec![true; choice.offered.len()];
    for col in 0..3 {
        let idxs: Vec<usize> = (0..choice.offered.len())
            .filter(|&i| choice.offered[i].slot_index == col)
            .collect();
        if idxs.len() <= 2 {
            continue;
        }
        let first = idxs.iter().copied().min_by_key(|&i| choice.offered[i].roll_step);
        let last_shown = idxs
            .iter()
            .copied()
            .find(|&i| {
                choice
                    .final_slots
                    .iter()
                    .any(|f| f.eq_ignore_ascii_case(&choice.offered[i].api_name))
            })
            // Last scan dropped this column: fall back to its newest card
            .or_else(|| idxs.iter().copied().max_by_key(|&i| choice.offered[i].roll_step));
        for &i in &idxs {
            let o = &choice.offered[i];
            keep[i] = Some(i) == first
                || Some(i) == last_shown
                || o.api_name.eq_ignore_ascii_case(&picked);
        }
    }
    let mut it = keep.into_iter();
    choice.offered.retain(|_| it.next().unwrap_or(true));
    if choice.offered.len() != before {
        renumber_augment_rolls(choice);
        true
    } else {
        false
    }
}

/// Migrate a just-opened (<= 5s) augment offer recorded on `prev_stage` onto the immediately
/// following `new_stage`, or a provisional offer recorded before the first confirmed stage (<= 15s)
/// onto the first confirmed stage, without moving old Alt-Tabbed modals.
pub(in crate::round_tracker) fn try_migrate_pending_augment(
    st: &mut ActiveTrackerState,
    prev_stage: Option<&str>,
    new_stage: &str,
    now_ms_val: i64,
) -> Option<(String, String, RoundAugmentChoice)> {
    let pending = st.active_augment_round.as_mut()?;
    if pending.stage_provisional {
        pending.stage_provisional = false;
        if pending.stage == new_stage || now_ms_val.saturating_sub(pending.opened_at_ms) > 15_000 {
            return None;
        }
        let from_stage = std::mem::replace(&mut pending.stage, new_stage.to_string());
        return Some((from_stage, new_stage.to_string(), pending.choice.clone()));
    }
    let prev_stage = prev_stage?;
    if pending.stage != prev_stage {
        return None;
    }
    let is_adjacent = match (stage_to_seq(prev_stage), stage_to_seq(new_stage)) {
        (Some(a), Some(b)) => b == a + 1,
        _ => false,
    };
    if !is_adjacent || now_ms_val.saturating_sub(pending.opened_at_ms) > 5_000 {
        return None;
    }
    pending.stage = new_stage.to_string();
    Some((
        prev_stage.to_string(),
        new_stage.to_string(),
        pending.choice.clone(),
    ))
}

/// Update per-slot anchors using only matched augments and canonical 0/1/2 column indices,
/// preserving anchors for other slots if a single OCR frame drops one card.
pub(in crate::round_tracker) fn update_augment_slot_anchors(
    anchors: &mut Vec<AugmentSlotAnchor>,
    slots: &[DetectedAugmentSlot],
) {
    for s in slots {
        let Some(api) = s
            .matched_api_name
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
        else {
            continue;
        };
        let slot_idx = canonical_augment_slot_index(s);
        let entry = AugmentSlotAnchor {
            slot_index: slot_idx,
            anchor_x: s.anchor_x.unwrap_or_else(|| default_slot_anchor_x(slot_idx)),
            anchor_y: s.anchor_y.unwrap_or(0.50),
            api_name: api,
            name_vi: if s.name_vi.is_empty() {
                s.name_en.clone()
            } else {
                s.name_vi.clone()
            },
            name_en: if s.name_en.is_empty() {
                s.name_vi.clone()
            } else {
                s.name_en.clone()
            },
            name_ko: if s.name_ko.is_empty() {
                s.name_en.clone()
            } else {
                s.name_ko.clone()
            },
        };
        if let Some(existing) = anchors.iter_mut().find(|a| a.slot_index == slot_idx) {
            *existing = entry;
        } else {
            anchors.push(entry);
        }
    }
}

/// Restore or initialize the active augment round for `stage`.
/// If the player toggled "View Board" and reopened the augment modal on the same stage,
/// restores the previously finalized `RoundAugmentChoice` so reroll history and the pick are
/// preserved.
pub(in crate::round_tracker) fn restore_or_init_pending_augment<'a>(
    st: &'a mut ActiveTrackerState,
    stage: &str,
    stage_provisional: bool,
    now: i64,
) -> &'a mut PendingAugmentRound {
    let reuse_active = st
        .active_augment_round
        .as_ref()
        .map(|p| p.stage == stage)
        .unwrap_or(false);
    if reuse_active {
        let p = st.active_augment_round.as_mut().unwrap();
        p.suspended_by_focus_loss = false;
        return p;
    }

    let restored_choice = st
        .last_finalized_augment
        .as_ref()
        .filter(|(prev_stage, _)| prev_stage == stage)
        .map(|(_, c)| c.clone())
        .unwrap_or_default();

    reset_cursor_track(now);
    st.active_augment_round = Some(PendingAugmentRound {
        stage: stage.to_string(),
        stage_provisional,
        opened_at_ms: now,
        suspended_by_focus_loss: false,
        choice: restored_choice,
        last_anchors: Vec::new(),
    });
    st.active_augment_round.as_mut().unwrap()
}

/// The round an augment offer seen on `last_stage` belongs to. The choice opens as 2-1, 3-2 and
/// 4-2 begin, often before the new stage badge is read: the offer then lands on 1-4, 3-1 or 4-1,
/// which never offer augments, and stays there with no pick (seen live on 3-1 and 4-1).
pub(in crate::round_tracker) fn offer_stage_for(last_stage: &str) -> &str {
    match last_stage {
        "1-3" | "1-4" => "2-1",
        "3-1" => "3-2",
        "4-1" => "4-2",
        other => other,
    }
}

/// Record offered/rerolled augments detected by `augment_scanner` onto the current round.
pub fn record_augment_offer(app: &AppHandle, payload: &AugmentScanPayload) {
    if payload.kind != "augment" || payload.slots.is_empty() {
        return;
    }
    let now = now_ms();
    // Outside a match (Alt+A over a tier list, a dashboard scan) there is no round to attach the
    // offer to: never open a session for it, or it shows up as a ghost match in round history.
    let in_match = super::is_tft_in_match();
    let (session_id, started_at, need_session_upsert, stage, choice_snapshot) = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() && !in_match {
            return;
        }
        let st = guard.get_or_insert_with(|| ActiveTrackerState {
            session_id: Some(format!("sess_{}", now)),
            started_at: now,
            ..Default::default()
        });
        let sid = st
            .session_id
            .get_or_insert_with(|| format!("sess_{}", now))
            .clone();
        let need_upsert = !st.session_persisted;
        let stage_provisional = st.last_stage.is_none();
        let stage = st
            .last_stage
            .as_deref()
            .map(offer_stage_for)
            .unwrap_or("2-1")
            .to_string();
        let pending = restore_or_init_pending_augment(st, &stage, stage_provisional, now);

        let changed = merge_augment_offer_slots(&mut pending.choice, &payload.slots);
        update_augment_slot_anchors(&mut pending.last_anchors, &payload.slots);

        let snap = if changed {
            Some(pending.choice.clone())
        } else {
            None
        };
        (sid, st.started_at, need_upsert, stage, snap)
    };
    ensure_cursor_sampler();

    let state = app.state::<AppState>();
    let mut persisted_session = false;
    if need_session_upsert || choice_snapshot.is_some() {
        if let Ok(conn) = state.db.lock() {
            if need_session_upsert {
                persisted_session = db::upsert_round_session(&conn, &session_id, "", started_at, &[]).is_ok();
            }
            if let Some(ref choice) = choice_snapshot {
                hlog!(
                    "RoundTracker: augment offer on {} ({} total seen, final={:?})",
                    stage,
                    choice.offered.len(),
                    choice.final_slots
                );
                let _ = db::upsert_round_augment_choice(&conn, &session_id, &stage, choice, now);
            }
        }
    }
    if persisted_session {
        if let Ok(mut guard) = ACTIVE_STATE.lock() {
            if let Some(st) = guard.as_mut() {
                if st.session_id.as_deref() == Some(session_id.as_str()) {
                    st.session_persisted = true;
                }
            }
        }
    }
    if choice_snapshot.is_some() {
        let _ = app.emit("round-tracker-updated", &session_id);
    }
}

/// Returns true if an augment offering is still awaiting finalization (e.g. after an Alt-Tab).
pub fn has_pending_augment_selection() -> bool {
    ACTIVE_STATE
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.active_augment_round.is_some()))
        .unwrap_or(false)
}

/// Mark the pending augment round as suspended due to Alt-Tab / Space switch so returning
/// after the modal already closed does not infer a bogus cursor pick.
pub fn mark_augment_focus_lost() {
    if let Ok(mut guard) = ACTIVE_STATE.lock() {
        if let Some(st) = guard.as_mut() {
            if let Some(pending) = st.active_augment_round.as_mut() {
                pending.suspended_by_focus_loss = true;
            }
        }
    }
}

/// Drop pending augment state without cursor inference (e.g. when TFT process exits).
pub fn discard_pending_augment_selection() {
    if let Ok(mut guard) = ACTIVE_STATE.lock() {
        if let Some(st) = guard.as_mut() {
            st.active_augment_round = None;
            st.last_finalized_augment = None;
            st.augment_icon_check = None;
            st.augment_history.clear();
        }
    }
}

/// Whether an augment pick icon check is currently waiting for a board icon strip.
pub(in crate::round_tracker) fn needs_augment_icon_check() -> bool {
    ACTIVE_STATE
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.augment_icon_check.is_some()))
        .unwrap_or(false)
}

/// Finalize the active augment selection when the augment cards disappear, taking the pick from
/// the card the player clicked (see `infer_pick_from_clicks`).
pub fn finalize_augment_selection(app: &AppHandle) {
    let win_rect = process_watcher::get_tft_window_rect()
        .map(|r| (r.x, r.y, r.width, r.height));
    let clicks = take_clicks();
    let mut no_pick_reason: Option<String> = None;

    let finalized: Option<(String, String, RoundAugmentChoice)> = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let st = match guard.as_mut() {
            Some(s) => s,
            None => return,
        };
        let Some(mut pending) = st.active_augment_round.take() else {
            return;
        };
        let Some(sid) = st.session_id.clone() else {
            return;
        };
        if pending.choice.picked_api_name.is_none() {
            match win_rect {
                Some(rect) => match infer_pick_from_clicks(&pending.last_anchors, &clicks, rect) {
                    Some(picked) => {
                        pending.choice.picked_api_name = Some(picked.api_name.clone());
                        pending.choice.picked_name_vi = Some(picked.name_vi.clone());
                        pending.choice.picked_name_en = Some(picked.name_en.clone());
                        pending.choice.picked_name_ko = Some(picked.name_ko.clone());
                        pending.choice.picked_source = Some("click".to_string());
                    }
                    None => {
                        no_pick_reason = Some(format!(
                            "clicks={:?} rect={:?} suspended={} anchors={}",
                            clicks,
                            rect,
                            pending.suspended_by_focus_loss,
                            pending.last_anchors.len()
                        ));
                    }
                },
                None => no_pick_reason = Some("no TFT window rect".to_string()),
            }
        }
        prune_unconfirmed_augment_offers(&mut pending.choice);
        st.last_finalized_augment = Some((pending.stage.clone(), pending.choice.clone()));
        record_own_augment(&mut st.augment_history, &pending.stage, &pending.choice);
        st.augment_icon_check = AugmentIconCheck::for_choice(
            &pending.stage,
            &pending.choice,
            &st.augment_history,
            now_ms(),
        );
        Some((sid, pending.stage, pending.choice))
    };

    if let Some((session_id, stage, choice)) = finalized {
        hlog!(
            "RoundTracker: finalized augment selection on {} (offered={}, picked={:?}, source={:?})",
            stage,
            choice.offered.len(),
            choice.picked_api_name,
            choice.picked_source
        );
        if let Some(reason) = no_pick_reason {
            hlog!("RoundTracker: augment pick not inferred ({})", reason);
        }
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::upsert_round_augment_choice(&conn, &session_id, &stage, &choice, now_ms());
        }
        let _ = app.emit("round-tracker-updated", &session_id);
    }
}
