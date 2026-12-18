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

/// The card the player clicked: the last click (oldest first in `clicks`) that landed on a card.
/// Clicks only on buttons (Reroll, View Board) or none at all (the timer ran out and the game
/// picked at random) give `None`: the pick is then read from the board icon, or from Riot match
/// history after the game. Where the cursor merely rests says nothing about the pick.
pub(super) fn infer_pick_from_clicks<'a>(
    anchors: &'a [AugmentSlotAnchor],
    clicks: &[(i32, i32)],
    win_rect: (i32, i32, i32, i32),
) -> Option<&'a AugmentSlotAnchor> {
    clicks
        .iter()
        .rev()
        .find_map(|&c| infer_picked_augment_from_cursor(anchors, c, win_rect))
}

/// Mouse activity recorded while an augment offer is open.
#[derive(Debug, Default)]
struct CursorTrack {
    opened_at_ms: i64,
    /// Recent (at_ms, x, y) cursor samples, only while TFT is focused: where a press between
    /// two samples happened.
    samples: VecDeque<(i64, i32, i32)>,
    clicks: Vec<(i32, i32)>,
    was_pressed: bool,
    last_down_ms: i64,
}

static CURSOR_TRACK: Mutex<Option<CursorTrack>> = Mutex::new(None);
static CURSOR_SAMPLER_RUNNING: AtomicBool = AtomicBool::new(false);
const CURSOR_SAMPLE_MS: u64 = 30;
const SAMPLES_KEEP: usize = 16;

fn reset_cursor_track(now: i64) {
    let mut g = CURSOR_TRACK.lock().unwrap_or_else(|e| e.into_inner());
    *g = Some(CursorTrack {
        opened_at_ms: now,
        // A press already held when the offer opened is not a click on it.
        was_pressed: true,
        last_down_ms: now,
        ..Default::default()
    });
}

fn sample_cursor_once(now: i64) {
    let Some((x, y)) = overlay::get_cursor_screen_pos() else {
        return;
    };
    let (pressed, secs_since_down) = overlay::left_mouse_state();
    let mut g = CURSOR_TRACK.lock().unwrap_or_else(|e| e.into_inner());
    let t = g.get_or_insert_with(|| CursorTrack {
        opened_at_ms: now,
        was_pressed: true,
        last_down_ms: now,
        ..Default::default()
    });
    t.samples.push_back((now, x, y));
    while t.samples.len() > SAMPLES_KEEP {
        t.samples.pop_front();
    }
    let mut click_at: Option<i64> = None;
    if pressed && !t.was_pressed {
        click_at = Some(now);
    } else if let Some(secs) = secs_since_down {
        // A click that went down and up between two samples.
        let down_ms = now - (secs * 1000.0) as i64;
        if down_ms > t.last_down_ms + 5
            && down_ms >= t.opened_at_ms
            && now - down_ms <= 4 * CURSOR_SAMPLE_MS as i64
        {
            click_at = Some(down_ms);
        }
    }
    t.was_pressed = pressed;
    if let Some(at) = click_at {
        t.last_down_ms = t.last_down_ms.max(at);
        // Position of the sample closest to the press.
        let pos = t
            .samples
            .iter()
            .min_by_key(|(ts, _, _)| (ts - at).abs())
            .map(|&(_, sx, sy)| (sx, sy))
            .unwrap_or((x, y));
        t.clicks.push(pos);
    }
}

/// Sample the cursor and left button every 30ms while an augment offer is pending, so the pick
/// is read from the click itself: by the time the scanner sees the modal close (~0.5s later) the
/// cursor has usually moved on.
fn ensure_cursor_sampler() {
    if CURSOR_SAMPLER_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| loop {
        let mut tick: u32 = 0;
        let mut focused = false;
        while has_pending_augment_selection() {
            if tick % 6 == 0 {
                focused = overlay::is_tft_game_focused();
            }
            tick = tick.wrapping_add(1);
            if focused {
                sample_cursor_once(now_ms());
            }
            std::thread::sleep(std::time::Duration::from_millis(CURSOR_SAMPLE_MS));
        }
        CURSOR_SAMPLER_RUNNING.store(false, Ordering::SeqCst);
        // An offer may have opened between the last check and the store above.
        if !has_pending_augment_selection() || CURSOR_SAMPLER_RUNNING.swap(true, Ordering::SeqCst) {
            return;
        }
    });
}

/// Take the clicks recorded for the offer that is closing.
fn take_clicks() -> Vec<(i32, i32)> {
    let mut g = CURSOR_TRACK.lock().unwrap_or_else(|e| e.into_inner());
    g.take().map(|t| t.clicks).unwrap_or_default()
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
/// restores the previously finalized `RoundAugmentChoice` so reroll history and the pick are
/// preserved.
pub(super) fn restore_or_init_pending_augment<'a>(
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
pub(super) fn offer_stage_for(last_stage: &str) -> &str {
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

/// The cards of an offer that just closed, waiting for the picked one's icon to show up in the
/// strip at the top-left corner of the board.
#[derive(Debug, Clone)]
pub(super) struct AugmentIconCheck {
    stage: String,
    /// (api_name, icon url)
    candidates: Vec<(String, String)>,
    /// Our picks before this round, in order: (api_name, icon url) when known.
    earlier: Vec<Option<(String, String)>>,
    /// Pick read on the previous strip: a pick is only taken when two reads in a row agree.
    last_read: Option<String>,
    deadline_ms: i64,
}

/// One of our augment rounds this match and the pick, when known.
#[derive(Debug, Clone)]
pub(super) struct OwnAugment {
    stage: String,
    pick: Option<(String, String)>,
}

/// The pick and its icon, only when it is known for sure (read from the board icon or seen
/// clicked): a guess from the cursor position must not decide whose board a strip is.
fn picked_with_icon(choice: &RoundAugmentChoice) -> Option<(String, String)> {
    if !matches!(choice.picked_source.as_deref(), Some("icon") | Some("click")) {
        return None;
    }
    let api = choice.picked_api_name.as_deref()?;
    let opt = choice
        .offered
        .iter()
        .find(|o| o.api_name.eq_ignore_ascii_case(api))?;
    (!opt.icon.trim().is_empty()).then(|| (opt.api_name.clone(), opt.icon.clone()))
}

pub(super) fn record_own_augment(history: &mut Vec<OwnAugment>, stage: &str, choice: &RoundAugmentChoice) {
    let pick = picked_with_icon(choice);
    match history.iter_mut().find(|h| h.stage == stage) {
        Some(h) => h.pick = pick,
        None => history.push(OwnAugment {
            stage: stage.to_string(),
            pick,
        }),
    }
}

/// How long after the offer closes the strip is checked: the pick shows up within seconds, and
/// stopping before combat keeps an opponent's strip (when you play on their board) out of it.
const ICON_CHECK_WINDOW_MS: i64 = 25_000;

impl AugmentIconCheck {
    fn for_choice(
        stage: &str,
        choice: &RoundAugmentChoice,
        history: &[OwnAugment],
        now: i64,
    ) -> Option<Self> {
        let earlier: Vec<Option<(String, String)>> = history
            .iter()
            .take_while(|h| h.stage != stage)
            .map(|h| h.pick.clone())
            .collect();
        let candidates: Vec<(String, String)> = choice
            .offered
            .iter()
            .filter(|o| !o.icon.trim().is_empty())
            .map(|o| (o.api_name.clone(), o.icon.clone()))
            .collect();
        (!candidates.is_empty()).then(|| Self {
            stage: stage.to_string(),
            candidates,
            earlier,
            last_read: None,
            deadline_ms: now + ICON_CHECK_WINDOW_MS,
        })
    }
}

static ICON_IMAGES: Mutex<Option<std::collections::HashMap<String, image::RgbImage>>> =
    Mutex::new(None);

/// Load an augment icon from the local asset cache (the same files the `hexasset` protocol
/// serves), downloading it into the cache when missing.
async fn load_augment_icon(url: &str) -> Option<image::RgbImage> {
    if let Some(img) = ICON_IMAGES
        .lock()
        .ok()
        .and_then(|g| g.as_ref().and_then(|m| m.get(url).cloned()))
    {
        return Some(img);
    }
    let rel = url.split("/cdn/").nth(1)?.trim_start_matches('/');
    if rel.is_empty() || rel.contains("..") {
        return None;
    }
    let local = crate::app_data_dir().join("assets").join(rel);
    let bytes = match tokio::fs::read(&local).await {
        Ok(b) => b,
        Err(_) => {
            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(5))
                .build()
                .ok()?;
            let resp = client
                .get(format!("https://ddragon.leagueoflegends.com/cdn/{}", rel))
                .send()
                .await
                .ok()?;
            if !resp.status().is_success() {
                return None;
            }
            let b = resp.bytes().await.ok()?.to_vec();
            if let Some(parent) = local.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            let _ = tokio::fs::write(&local, &b).await;
            b
        }
    };
    let img = image::load_from_memory(&bytes).ok()?.to_rgb8();
    if let Ok(mut g) = ICON_IMAGES.lock() {
        let m = g.get_or_insert_with(Default::default);
        if m.len() > 64 {
            m.clear();
        }
        m.insert(url.to_string(), img.clone());
    }
    Some(img)
}

/// Read the picked augment from the icon strip on the board (newest icon, rightmost) and record
/// it with source "icon". This also catches picks the game made itself when the timer ran out,
/// and corrects a wrong click/cursor guess.
pub(super) async fn verify_pick_from_icon_strip(app: &AppHandle, strip_b64: &str, now: i64) {
    let check = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let Some(st) = guard.as_mut() else { return };
        // While the offer is open the newest icon is still last round's.
        if st.active_augment_round.is_some() {
            return;
        }
        match st.augment_icon_check.as_ref() {
            Some(c) if now <= c.deadline_ms => c.clone(),
            Some(_) => {
                st.augment_icon_check = None;
                return;
            }
            None => return,
        }
    };
    let Some(strip) = augment_icon::decode_strip(strip_b64) else {
        return;
    };
    let icons = augment_icon::locate_augment_icons(&strip);
    let Some(newest) = icons.last() else {
        return;
    };
    // While scouting, the strip is the scouted player's: it must hold our earlier picks in order
    // (or, with none known, one icon per augment round we have had).
    let mut earlier = Vec::with_capacity(check.earlier.len());
    for e in &check.earlier {
        earlier.push(match e {
            Some((api, url)) => load_augment_icon(url).await.map(|img| (api.clone(), img)),
            None => None,
        });
    }
    let Some(confirmed_earlier) = augment_icon::earlier_icons_match(&strip, &icons, &earlier) else {
        return;
    };
    let mut candidates = Vec::with_capacity(check.candidates.len());
    for (api, url) in &check.candidates {
        if let Some(img) = load_augment_icon(url).await {
            candidates.push((api.clone(), img));
        }
    }
    let Some((api, score)) = augment_icon::match_augment_icon(&strip, newest, &candidates) else {
        return;
    };

    let updated = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let Some(st) = guard.as_mut() else { return };
        // Same pick on two reads in a row (~1s apart), so one frame of a board switch is not enough.
        match st.augment_icon_check.as_mut() {
            Some(c) if c.stage == check.stage => {
                if c.last_read.as_deref() != Some(api.as_str()) {
                    c.last_read = Some(api.clone());
                    return;
                }
            }
            _ => return,
        }
        st.augment_icon_check = None;
        let Some(sid) = st.session_id.clone() else { return };
        let Some((stage, choice)) = st.last_finalized_augment.as_mut() else {
            return;
        };
        if *stage != check.stage {
            return;
        }
        // With no earlier pick to prove this is our board (first augment, or earlier picks
        // unknown), a scouted board could show a card we were offered too: keep a pick we saw
        // the player click, and let match history settle it after the game.
        if confirmed_earlier == 0
            && choice.picked_source.as_deref() == Some("click")
            && !choice
                .picked_api_name
                .as_deref()
                .is_some_and(|p| p.eq_ignore_ascii_case(&api))
        {
            hlog!(
                "RoundTracker: board icon on {} reads {} but the click picked {:?}; keeping the click (board not proven ours)",
                stage,
                api,
                choice.picked_api_name
            );
            return;
        }
        let Some(opt) = choice
            .offered
            .iter()
            .find(|o| o.api_name.eq_ignore_ascii_case(&api))
            .cloned()
        else {
            return;
        };
        let previous = (choice.picked_api_name.clone(), choice.picked_source.clone());
        choice.picked_api_name = Some(opt.api_name.clone());
        choice.picked_name_vi = Some(opt.name_vi.clone());
        choice.picked_name_en = Some(opt.name_en.clone());
        choice.picked_source = Some("icon".to_string());
        let stage_now = stage.clone();
        let choice_now = choice.clone();
        record_own_augment(&mut st.augment_history, &stage_now, &choice_now);
        (sid, stage_now, choice_now, previous)
    };
    let (session_id, stage, choice, (prev_pick, prev_source)) = updated;
    hlog!(
        "RoundTracker: augment pick on {} read from board icon: {} (score {:.2}, {} icons, {} earlier confirmed; was {:?} via {:?})",
        stage,
        api,
        score,
        icons.len(),
        confirmed_earlier,
        prev_pick,
        prev_source
    );
    let state = app.state::<AppState>();
    if let Ok(conn) = state.db.lock() {
        let _ = db::upsert_round_augment_choice(&conn, &session_id, &stage, &choice, now);
    }
    let _ = app.emit("round-tracker-updated", &session_id);
}
