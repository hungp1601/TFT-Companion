use tauri::{AppHandle, Emitter, Manager};

use crate::augment_scanner::{AugmentScanPayload, DetectedAugmentSlot};
use crate::db::{self, RoundAugmentChoice, RoundAugmentOption};
use crate::{hlog, overlay, process_watcher, AppState};

use super::ocr::stage_to_seq;
use super::{now_ms, ActiveTrackerState, ACTIVE_STATE};

#[derive(Debug, Clone)]
pub(super) struct AugmentSlotAnchor {
    pub(super) slot_index: usize,
    pub(super) anchor_x: f64,
    pub(super) anchor_y: f64,
    pub(super) api_name: String,
    pub(super) name_vi: String,
    pub(super) name_en: String,
}

#[derive(Debug, Default, Clone)]
pub(super) struct PendingAugmentRound {
    pub(super) stage: String,
    pub(super) stage_provisional: bool,
    pub(super) opened_at_ms: i64,
    pub(super) suspended_by_focus_loss: bool,
    pub(super) choice: RoundAugmentChoice,
    pub(super) last_anchors: Vec<AugmentSlotAnchor>,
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
pub(super) fn merge_augment_offer_slots(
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
pub(super) fn prune_unconfirmed_augment_offers(choice: &mut RoundAugmentChoice) -> bool {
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

/// Infer which augment card the player clicked based on cursor position right as the selection closes.
pub(super) fn infer_picked_augment_from_cursor<'a>(
    anchors: &'a [AugmentSlotAnchor],
    cursor_xy: (i32, i32),
    win_rect: (i32, i32, i32, i32),
) -> Option<&'a AugmentSlotAnchor> {
    let (wx, wy, ww, wh) = win_rect;
    if ww <= 100 || wh <= 100 || anchors.is_empty() {
        return None;
    }
    let nx = (cursor_xy.0 - wx) as f64 / ww as f64;
    let ny = (cursor_xy.1 - wy) as f64 / wh as f64;
    // Only infer a pick if the cursor is inside the augment cards band on screen
    // (cap bottom at 0.75 to exclude Reroll buttons ~0.76-0.80 and "View Board" button ~0.79-0.85).
    if !(0.08..=0.92).contains(&nx) || !(0.18..=0.75).contains(&ny) {
        return None;
    }
    anchors
        .iter()
        .filter(|a| {
            // anchor_y from Swift is the bottom badge (~0.68..0.75); allow clicking anywhere
            // on the card above it (icon/title around ny ~ 0.25..0.55) up to the card bottom edge.
            let max_ny = if a.anchor_y >= 0.60 {
                (a.anchor_y + 0.03).min(0.75)
            } else {
                (a.anchor_y + 0.22).min(0.75)
            };
            (nx - a.anchor_x).abs() <= 0.16
                && ny >= (a.anchor_y - 0.50).max(0.18)
                && ny <= max_ny
        })
        .min_by(|a, b| {
            let da = (nx - a.anchor_x).abs();
            let db = (nx - b.anchor_x).abs();
            da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
        })
}

/// Migrate a just-opened (<= 5s) augment offer recorded on `prev_stage` onto the immediately
/// following `new_stage`, or a provisional offer recorded before the first confirmed stage (<= 15s)
/// onto the first confirmed stage, without moving old Alt-Tabbed modals.
pub(super) fn try_migrate_pending_augment(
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
pub(super) fn update_augment_slot_anchors(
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
/// restores the previously finalized `RoundAugmentChoice` so reroll history is preserved
/// and clears any false cursor pick from clicking the "View Board" button.
/// Returns `(pending, cleared_stale_pick)`.
pub(super) fn restore_or_init_pending_augment<'a>(
    st: &'a mut ActiveTrackerState,
    stage: &str,
    stage_provisional: bool,
    now: i64,
) -> (&'a mut PendingAugmentRound, bool) {
    let reuse_active = st
        .active_augment_round
        .as_ref()
        .map(|p| p.stage == stage)
        .unwrap_or(false);
    if reuse_active {
        let p = st.active_augment_round.as_mut().unwrap();
        p.suspended_by_focus_loss = false;
        return (p, false);
    }

    let mut restored_choice = RoundAugmentChoice::default();
    let mut cleared_stale_pick = false;
    if let Some((prev_stage, prev_choice)) = st.last_finalized_augment.as_ref() {
        if prev_stage == stage {
            restored_choice = prev_choice.clone();
            if restored_choice.picked_source.as_deref() == Some("cursor") {
                restored_choice.picked_api_name = None;
                restored_choice.picked_name_vi = None;
                restored_choice.picked_name_en = None;
                restored_choice.picked_source = None;
                cleared_stale_pick = true;
            }
        }
    }

    st.active_augment_round = Some(PendingAugmentRound {
        stage: stage.to_string(),
        stage_provisional,
        opened_at_ms: now,
        suspended_by_focus_loss: false,
        choice: restored_choice,
        last_anchors: Vec::new(),
    });
    (st.active_augment_round.as_mut().unwrap(), cleared_stale_pick)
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
        let stage = st.last_stage.clone().unwrap_or_else(|| "2-1".to_string());
        let (pending, cleared_stale_pick) =
            restore_or_init_pending_augment(st, &stage, stage_provisional, now);

        let changed = merge_augment_offer_slots(&mut pending.choice, &payload.slots)
            || cleared_stale_pick;
        update_augment_slot_anchors(&mut pending.last_anchors, &payload.slots);

        let snap = if changed {
            Some(pending.choice.clone())
        } else {
            None
        };
        (sid, st.started_at, need_upsert, stage, snap)
    };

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
        }
    }
}

/// Finalize the active augment selection when the augment cards disappear, inferring the picked
/// augment from cursor position inside the TFT window when possible.
pub fn finalize_augment_selection(app: &AppHandle) {
    // Only infer a pick from cursor when the TFT game itself (not HexForge Dashboard/Overlay)
    // is actually focused, preventing bogus cursor picks when timer auto-picks on another monitor.
    let tft_focused = overlay::is_tft_game_focused();
    let cursor = if tft_focused {
        overlay::get_cursor_screen_pos()
    } else {
        None
    };
    let win_rect = process_watcher::get_tft_window_rect()
        .map(|r| (r.x, r.y, r.width, r.height));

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
        if pending.choice.picked_api_name.is_none() && !pending.suspended_by_focus_loss {
            if let (Some(cxy), Some(rect)) = (cursor, win_rect) {
                if let Some(picked) =
                    infer_picked_augment_from_cursor(&pending.last_anchors, cxy, rect)
                {
                    pending.choice.picked_api_name = Some(picked.api_name.clone());
                    pending.choice.picked_name_vi = Some(picked.name_vi.clone());
                    pending.choice.picked_name_en = Some(picked.name_en.clone());
                    pending.choice.picked_source = Some("cursor".to_string());
                }
            }
        }
        prune_unconfirmed_augment_offers(&mut pending.choice);
        st.last_finalized_augment = Some((pending.stage.clone(), pending.choice.clone()));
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
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::upsert_round_augment_choice(&conn, &session_id, &stage, &choice, now_ms());
        }
        let _ = app.emit("round-tracker-updated", &session_id);
    }
}
