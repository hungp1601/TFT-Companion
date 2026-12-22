//! Which augment card was picked, from the cursor and clicks.

use super::*;

/// Infer which augment card the player clicked based on cursor position right as the selection closes.
pub(in crate::round_tracker) fn infer_picked_augment_from_cursor<'a>(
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
pub(in crate::round_tracker) fn infer_pick_from_clicks<'a>(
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

pub(super) fn reset_cursor_track(now: i64) {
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
pub(super) fn ensure_cursor_sampler() {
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
pub(super) fn take_clicks() -> Vec<(i32, i32)> {
    let mut g = CURSOR_TRACK.lock().unwrap_or_else(|e| e.into_inner());
    g.take().map(|t| t.clicks).unwrap_or_default()
}
