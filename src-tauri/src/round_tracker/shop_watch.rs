//! Fast shop reads while the overlay marks pinned-comp champions.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use super::is_tft_in_match;
use super::ocr::{self, extract_shop_slots};
use crate::{augment_scanner, hlog, process_watcher};

/// The overlay marks pinned-comp champions on the shop cards: `spawn_shop_watcher` reads the shop
/// strip on its own fast cadence so the marks follow fast rolls.
pub(super) static SHOP_WATCH: AtomicBool = AtomicBool::new(false);

/// Shop strip reads while the overlay marks the shop. A read takes the latest frame of a live
/// stream (at most 12 fps, pushed only when it changes); a read with no new frame returns the
/// last answer at once and Vision runs only once the strip changed and holds still, so asking
/// often costs almost nothing and picks up each frame soon after it lands.
const SHOP_WATCH_INTERVAL_MS: u64 = 50;
/// While the stream starts, or after it failed (window moved, capture refused).
const SHOP_WATCH_RETRY_MS: u64 = 300;
const SHOP_WATCH_IDLE_MS: u64 = 500;
/// An unchanged shop is sent again this often, well inside the overlay's 1.2s stale timeout.
const SHOP_RESEND_MS: u64 = 500;
/// How long failed reads keep the last marks up before the overlay may drop them.
const SHOP_FAIL_GRACE_MS: u64 = 2000;

pub(super) fn spawn_shop_watcher(app: AppHandle, running: Arc<AtomicBool>) {
    tauri::async_runtime::spawn(async move {
        let mut hold = ShopHold::default();
        let mut sent = ShopSent::default();
        let mut logged: Option<Vec<String>> = None;
        let mut streaming = false;
        let mut last_seq: i64 = -1;
        let mut last_slots: Vec<ocr::ShopSlot> = Vec::new();
        // Since when reads fail, and why (logged once per reason).
        let mut failing_since: Option<std::time::Instant> = None;
        let mut fail_reason = String::new();
        while running.load(Ordering::Relaxed) {
            let wanted = SHOP_WATCH.load(Ordering::Relaxed);
            let in_match = wanted && is_tft_in_match();
            let on_screen = in_match && process_watcher::is_tft_game_window_on_screen();
            if !on_screen {
                if streaming {
                    streaming = false;
                    hlog!("ShopWatch: paused (watch={}, in_match={}, on_screen={})", wanted, in_match, on_screen);
                    // Say so, rather than leave the overlay to time out on marks it still shows.
                    if sent.has_marks() {
                        let _ = app.emit_to("overlay", "shop-visible", &Vec::<ocr::ShopSlot>::new());
                    }
                    sent = ShopSent::default();
                    logged = None;
                    last_seq = -1;
                    last_slots.clear();
                    failing_since = None;
                    let _ = tokio::task::spawn_blocking(augment_scanner::stop_tft_shop_stream).await;
                }
                tokio::time::sleep(Duration::from_millis(SHOP_WATCH_IDLE_MS)).await;
                continue;
            }
            streaming = true;
            let started = std::time::Instant::now();
            let req_seq = last_seq;
            let payload = tokio::task::spawn_blocking(move || {
                augment_scanner::capture_tft_shop_ocr_since(req_seq)
            })
            .await
            .ok();
            let took_ms = started.elapsed().as_millis() as u64;
            let payload = match payload {
                Some(p) if p.ok => p,
                other => {
                    let reason = other.and_then(|p| p.error).unwrap_or_else(|| "capture task failed".into());
                    if reason != fail_reason {
                        hlog!("ShopWatch: read failed: {}", reason);
                        fail_reason = reason;
                    }
                    last_seq = -1;
                    // A short hiccup (the stream restarting, a capture refused once) keeps the
                    // marks the shop last had; only a longer one lets them go.
                    let since = *failing_since.get_or_insert_with(std::time::Instant::now);
                    if since.elapsed() < Duration::from_millis(SHOP_FAIL_GRACE_MS) {
                        sent.resend_last(&app, std::time::Instant::now());
                    }
                    tokio::time::sleep(Duration::from_millis(SHOP_WATCH_RETRY_MS)).await;
                    continue;
                }
            };
            failing_since = None;
            fail_reason.clear();
            if let Some(seq) = payload.seq {
                last_seq = seq;
            }
            let slots = if augment_scanner::is_overlay_cards_shown() {
                hold.reset();
                Vec::new()
            } else if payload.unchanged {
                if let Some(pending) = hold.confirm_pending() {
                    last_slots = pending.clone();
                    pending
                } else {
                    last_slots.clone()
                }
            } else {
                match hold.accept(extract_shop_slots(&payload.lines)) {
                    Some(slots) => {
                        last_slots = slots.clone();
                        slots
                    }
                    None => {
                        tokio::time::sleep(Duration::from_millis(SHOP_WATCH_INTERVAL_MS.saturating_sub(took_ms).max(20))).await;
                        continue;
                    }
                }
            };
            if !payload.unchanged {
                let tokens: Vec<String> = slots.iter().map(|s| s.token.clone()).collect();
                if logged.as_ref() != Some(&tokens) {
                    // What the overlay is told, and the raw names row it came from: enough to tell a
                    // misread (raw) from a dropped or held read (tokens) when a mark goes missing.
                    let raw: Vec<&str> = payload.lines.iter().filter(|l| l.y >= 0.965).map(|l| l.text.as_str()).collect();
                    hlog!("ShopWatch: shop {:?} raw {:?} ({}ms)", tokens, raw, took_ms);
                    logged = Some(tokens);
                }
            }
            if sent.should_send(&slots, std::time::Instant::now()) {
                let _ = app.emit_to("overlay", "shop-visible", &slots);
            }
            tokio::time::sleep(Duration::from_millis(SHOP_WATCH_INTERVAL_MS.saturating_sub(took_ms).max(20))).await;
        }
    });
}

/// Holds back a shop read that only loses names until the next read says the same, so a
/// frame caught mid-animation does not wipe marks for a moment. New names apply at once.
#[derive(Default)]
pub(crate) struct ShopHold {
    shown: Vec<String>,
    pending: Option<(Vec<String>, Vec<ocr::ShopSlot>)>,
}

impl ShopHold {
    pub(crate) fn accept(&mut self, slots: Vec<ocr::ShopSlot>) -> Option<Vec<ocr::ShopSlot>> {
        let tokens: Vec<String> = slots.iter().map(|s| s.token.clone()).collect();
        let only_lost = tokens.len() < self.shown.len() && tokens.iter().all(|t| self.shown.contains(t));
        if only_lost && self.pending.as_ref().map(|(t, _)| t) != Some(&tokens) {
            self.pending = Some((tokens, slots));
            return None;
        }
        self.pending = None;
        self.shown = tokens;
        Some(slots)
    }

    fn confirm_pending(&mut self) -> Option<Vec<ocr::ShopSlot>> {
        let (tokens, slots) = self.pending.take()?;
        self.shown = tokens;
        Some(slots)
    }

    fn reset(&mut self) {
        self.shown.clear();
        self.pending = None;
    }
}

/// Sends a changed shop at once and an unchanged one only every `SHOP_RESEND_MS` (it was read
/// ~20 times a second, and the overlay only needs to hear it is still there).
#[derive(Default)]
pub(crate) struct ShopSent {
    last: Option<(Vec<ocr::ShopSlot>, std::time::Instant)>,
}

impl ShopSent {
    pub(crate) fn should_send(&mut self, slots: &[ocr::ShopSlot], now: std::time::Instant) -> bool {
        if let Some((last, at)) = &self.last {
            if last.as_slice() == slots && now.duration_since(*at) < Duration::from_millis(SHOP_RESEND_MS) {
                return false;
            }
        }
        self.last = Some((slots.to_vec(), now));
        true
    }

    fn has_marks(&self) -> bool {
        self.last.as_ref().is_some_and(|(slots, _)| !slots.is_empty())
    }

    /// Re-send the last shop (when due) while reads fail for a moment.
    fn resend_last(&mut self, app: &AppHandle, now: std::time::Instant) {
        let Some((slots, _)) = self.last.clone() else { return };
        if self.should_send(&slots, now) {
            let _ = app.emit_to("overlay", "shop-visible", &slots);
        }
    }
}

pub fn set_shop_watch(enabled: bool) {
    SHOP_WATCH.store(enabled, Ordering::Relaxed);
}
