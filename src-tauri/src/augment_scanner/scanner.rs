use crate::hlog;
use crate::meta_data::{
    find_related_comps, find_related_units, get_or_load_meta_cache, match_augment_cached,
    match_item_cached, MetaCacheSnapshot,
};
use crate::process_watcher;
use rusqlite::Connection;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use super::heuristics::infer_qualitative_tier_and_category;
use super::{
    get_scan_y_offset, is_auto_scan_enabled, scan_in_process, set_auto_scan_enabled,
    AugmentScanPayload, DetectedAugmentSlot, OVERLAY_CARDS_SHOWN,
};

/// Last enriched scan, keyed by the meta snapshot it was matched against and the exact Swift slot
/// output. While cards stay on screen the auto-scanner polls every 180ms and Swift returns identical
/// slots (band cache), so dictionary matching + comp lookup would otherwise redo the same work.
#[cfg(target_os = "macos")]
struct EnrichMemo {
    meta: Arc<MetaCacheSnapshot>,
    key: String,
    kind: String,
    slots: Vec<DetectedAugmentSlot>,
}

#[cfg(target_os = "macos")]
static ENRICH_MEMO: Mutex<Option<EnrichMemo>> = Mutex::new(None);

#[cfg(target_os = "macos")]
fn enrich_memo_key(swift_out: &super::SwiftScanOutput) -> String {
    let mut key = format!("{}", swift_out.is_bottom_armory);
    for s in &swift_out.slots {
        key.push_str(&format!(
            "|{}:{}:{}:{:?}:{:?}",
            s.index,
            s.confidence.to_bits(),
            s.text,
            s.anchor_x.map(f64::to_bits),
            s.anchor_y.map(f64::to_bits)
        ));
    }
    key
}

/// Run a single OCR scan (either against live TFT window or a provided test image path)
/// and enrich results with CommunityDragon names, Curated Tiers, and MetaTFT related comps.
pub fn run_augment_scan(
    db: &Mutex<Connection>,
    image_path: Option<&str>,
    lang: Option<&str>,
) -> AugmentScanPayload {
    run_augment_scan_opts(db, image_path, lang, false, None)
}

fn run_augment_scan_opts(
    db: &Mutex<Connection>,
    image_path: Option<&str>,
    lang: Option<&str>,
    fast_gate: bool,
    prev_hash: Option<&str>,
) -> AugmentScanPayload {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (db, image_path, lang, fast_gate, prev_hash);
        return AugmentScanPayload {
            ok: false,
            error: Some("In-process Vision OCR scanner is macOS-only".into()),
            kind: "augment".into(),
            is_augment_screen: false,
            skipped_unchanged: false,
            header_hash: String::new(),
            header_text: String::new(),
            slots: vec![],
            elapsed_ms: 0,
        };
    }

    #[cfg(target_os = "macos")]
    {
        let window_id = if image_path.is_none() {
            if fast_gate {
                process_watcher::get_tft_game_window_id().unwrap_or(0)
            } else {
                process_watcher::get_tft_game_window_id()
                    .or_else(|| process_watcher::get_tft_window_rect().and_then(|r| r.window_id))
                    .unwrap_or(0)
            }
        } else {
            0
        };

        let swift_out = match scan_in_process(
            image_path,
            window_id,
            get_scan_y_offset(),
            fast_gate,
            prev_hash,
            lang,
        ) {
            Ok(parsed) => parsed,
            Err(e) => {
                return AugmentScanPayload {
                    ok: false,
                    error: Some(e),
                    kind: "augment".into(),
                    is_augment_screen: false,
                    skipped_unchanged: false,
                    header_hash: String::new(),
                    header_text: String::new(),
                    slots: vec![],
                    elapsed_ms: 0,
                };
            }
        };

    if !swift_out.ok || swift_out.skipped_unchanged || swift_out.slots.is_empty() {
        return AugmentScanPayload {
            ok: swift_out.ok,
            error: swift_out.error,
            kind: "augment".into(),
            is_augment_screen: swift_out.ok && swift_out.is_augment_screen,
            skipped_unchanged: swift_out.skipped_unchanged,
            header_hash: swift_out.header_hash,
            header_text: swift_out.header_text,
            slots: vec![],
            elapsed_ms: swift_out.elapsed_ms,
        };
    }

    // Use pre-normalized RAM cache (zero SQLite reads on hot path)
    let cache = get_or_load_meta_cache(db);

    let memo_key = enrich_memo_key(&swift_out);
    if let Ok(guard) = ENRICH_MEMO.lock() {
        if let Some(m) = guard.as_ref() {
            if m.key == memo_key && Arc::ptr_eq(&m.meta, &cache) {
                return AugmentScanPayload {
                    ok: true,
                    error: None,
                    kind: m.kind.clone(),
                    is_augment_screen: swift_out.is_augment_screen,
                    skipped_unchanged: false,
                    header_hash: swift_out.header_hash,
                    header_text: swift_out.header_text,
                    slots: m.slots.clone(),
                    elapsed_ms: swift_out.elapsed_ms,
                };
            }
        }
    }

    // Match each slot ONCE against both dictionaries, then classify Augment vs Item using Swift's
    // `is_bottom_armory` signal so Emblem/Item-named augments are never misclassified as Armory items.
    let pre_matched: Vec<_> = swift_out
        .slots
        .into_iter()
        .map(|slot| {
            let aug_m = match_augment_cached(&slot.text, &cache.dict);
            let item_m = match_item_cached(&slot.text, &cache.items);
            (slot, aug_m, item_m)
        })
        .collect();

    let aug_total_score: f64 = pre_matched
        .iter()
        .filter_map(|(_, aug_m, _)| aug_m.map(|(_, sc)| sc))
        .sum();
    let item_total_score: f64 = pre_matched
        .iter()
        .filter_map(|(_, _, item_m)| item_m.map(|(_, sc)| sc))
        .sum();

    let is_item_mode = if swift_out.is_bottom_armory {
        item_total_score >= 0.78 || aug_total_score < 0.78
    } else {
        aug_total_score == 0.0 && item_total_score >= 1.56
    };
    let kind = if is_item_mode { "item" } else { "augment" }.to_string();

    let enriched_slots: Vec<DetectedAugmentSlot> = pre_matched
        .into_iter()
        .map(|(slot, aug_m, item_m)| {
            if is_item_mode {
                if let Some((item, score)) = item_m {
                    return DetectedAugmentSlot {
                        index: slot.index,
                        raw_text: slot.text,
                        confidence: slot.confidence,
                        matched_api_name: Some(item.item_name.clone()),
                        name_vi: if item.name_vi.is_empty() {
                            item.name_en.clone()
                        } else {
                            item.name_vi.clone()
                        },
                        name_en: item.name_en.clone(),
                        icon: String::new(),
                        rarity: item.item_type.clone(),
                        tier: item.tier.clone(),
                        stage_2_1: None,
                        stage_3_2: None,
                        stage_4_2: None,
                        category: item.item_type.clone(),
                        notes: format!("Avg {:.2} • Win {:.1}%", item.avg_placement, item.win_rate),
                        related_comps: vec![],
                        popular_units: item.popular_units.clone(),
                        avg_placement: Some(item.avg_placement),
                        match_score: score,
                        anchor_x: slot.anchor_x,
                        anchor_y: slot.anchor_y,
                    };
                }
            } else if let Some((entry, score)) = aug_m {
                let tier_info = cache.tiers.get(&entry.api_name);
                let (inferred_tier, inferred_cat) = infer_qualitative_tier_and_category(entry, &cache);
                let category = tier_info
                    .map(|t| t.category.clone())
                    .filter(|c| !c.is_empty() && c != "General")
                    .or(inferred_cat)
                    .unwrap_or_else(|| "Flex".into());
                let tier = tier_info
                    .map(|t| t.tier.clone())
                    .filter(|t| !t.is_empty() && t != "?")
                    .or(inferred_tier)
                    .unwrap_or_else(|| "B".into());
                let related_comps = find_related_comps(&entry.api_name, &entry.name_en, &cache.comps);
                let popular_units = find_related_units(&entry.api_name, &entry.name_en, &category, &cache.comps);
                return DetectedAugmentSlot {
                    index: slot.index,
                    raw_text: slot.text,
                    confidence: slot.confidence,
                    matched_api_name: Some(entry.api_name.clone()),
                    name_vi: if entry.name_vi.is_empty() {
                        entry.name_en.clone()
                    } else {
                        entry.name_vi.clone()
                    },
                    name_en: entry.name_en.clone(),
                    icon: entry.icon.clone(),
                    rarity: entry.tier_type.clone(),
                    tier,
                    stage_2_1: tier_info.and_then(|t| t.stage_2_1.clone()),
                    stage_3_2: tier_info.and_then(|t| t.stage_3_2.clone()),
                    stage_4_2: tier_info.and_then(|t| t.stage_4_2.clone()),
                    category,
                    notes: tier_info.map(|t| t.notes.clone()).unwrap_or_default(),
                    related_comps,
                    popular_units,
                    avg_placement: None,
                    match_score: score,
                    anchor_x: slot.anchor_x,
                    anchor_y: slot.anchor_y,
                };
            }

            DetectedAugmentSlot {
                index: slot.index,
                raw_text: slot.text.clone(),
                confidence: slot.confidence,
                matched_api_name: None,
                name_vi: slot.text.clone(),
                name_en: slot.text,
                icon: String::new(),
                rarity: "Unknown".into(),
                tier: "?".into(),
                stage_2_1: None,
                stage_3_2: None,
                stage_4_2: None,
                category: "General".into(),
                notes: String::new(),
                related_comps: vec![],
                popular_units: vec![],
                avg_placement: None,
                match_score: 0.0,
                anchor_x: slot.anchor_x,
                anchor_y: slot.anchor_y,
            }
        })
        .collect();

    if let Ok(mut guard) = ENRICH_MEMO.lock() {
        *guard = Some(EnrichMemo {
            meta: Arc::clone(&cache),
            key: memo_key,
            kind: kind.clone(),
            slots: enriched_slots.clone(),
        });
    }

    AugmentScanPayload {
        ok: true,
        error: None,
        kind,
        is_augment_screen: swift_out.is_augment_screen,
        skipped_unchanged: false,
        header_hash: swift_out.header_hash,
        header_text: swift_out.header_text,
        slots: enriched_slots,
        elapsed_ms: swift_out.elapsed_ms,
    }
    }
}

const IDLE_DELAY: Duration = Duration::from_millis(1200);
const GAME_INTERVAL: Duration = Duration::from_millis(400);
const CARD_INTERVAL: Duration = Duration::from_millis(180);

// A header can appear before the choices fade in. Only a confirmed negative frame
// is safe to skip by header alone, even if we haven't matched enough cards to show.
fn next_poll(payload: &AugmentScanPayload, elapsed: Duration) -> (Duration, Option<&str>) {
    if !payload.ok {
        return (IDLE_DELAY, None);
    }
    let (interval, hash) = if payload.is_augment_screen {
        (CARD_INTERVAL, None)
    } else {
        let hash = (!payload.header_hash.is_empty()).then_some(payload.header_hash.as_str());
        (GAME_INTERVAL, hash)
    };
    // Count capture and recognition toward the interval. Never queue concurrent
    // scans or spin if a slow Vision pass overruns its budget.
    let wait = interval.saturating_sub(elapsed).max(Duration::from_millis(50));
    (wait, hash)
}

/// Uses on-screen TFT window visibility (not frontmost focus) so dual-monitor users
/// can click Chrome/IDE on the other screen without cards flashing off.
pub fn spawn_auto_scanner(app_handle: AppHandle, running: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let mut last_signature = String::new();
        let mut last_detected_kind = String::new();
        let mut last_header_hash: Option<String> = None;
        let mut delay = Duration::ZERO;
        while running.load(Ordering::Relaxed) {
            std::thread::sleep(delay);
            if !running.load(Ordering::Relaxed) {
                break;
            }
            let started = Instant::now();
            delay = IDLE_DELAY;

            // Auto-scan off: stay idle, except to follow cards the user opened with Alt+A until the
            // selection closes (otherwise they would stay on screen forever).
            if !is_auto_scan_enabled() && !OVERLAY_CARDS_SHOWN.load(Ordering::Relaxed) {
                last_header_hash = None;
                continue;
            }
            let tft_running = process_watcher::is_tft_process_running();
            if !tft_running || !process_watcher::is_tft_game_window_on_screen() {
                last_header_hash = None;
                // Immediately hide augment/item cards when TFT is minimized or on a hidden Space.
                // Do NOT finalize augment selection on Alt-Tab/Space switch — user hasn't picked yet.
                if OVERLAY_CARDS_SHOWN.swap(false, Ordering::SeqCst) || !last_signature.is_empty() {
                    if !tft_running && last_detected_kind == "augment" {
                        crate::round_tracker::discard_pending_augment_selection();
                    } else if tft_running && last_detected_kind == "augment" {
                        crate::round_tracker::mark_augment_focus_lost();
                    }
                    last_signature.clear();
                    last_detected_kind.clear();
                    let _ = app_handle.emit("augments-cleared", ());
                    hlog!("Auto-scan cleared cards (TFT not on screen)");
                }
                continue;
            }

            let state = app_handle.state::<crate::AppState>();
            // While augment/item cards are visible, bypass header-only hash skip so rerolling
            // a single augment card (where the "Chọn Một" header stays unchanged) rescans immediately.
            let prev_hash_arg = if OVERLAY_CARDS_SHOWN.load(Ordering::Relaxed) {
                None
            } else {
                last_header_hash.as_deref()
            };
            let payload = run_augment_scan_opts(
                &state.db,
                None,
                None,
                true,
                prev_hash_arg,
            );
            let (wait, hash) = next_poll(&payload, started.elapsed());
            delay = wait;
            last_header_hash = hash.map(str::to_owned);
            if payload.skipped_unchanged {
                continue;
            }
            if !payload.ok {
                if let Some(ref err) = payload.error {
                    hlog!("Auto-scan error: {}", err);
                    let lower = err.to_lowercase();
                    if lower.contains("tcc") || lower.contains("declined") || lower.contains("permission") || lower.contains("từ chối") {
                        hlog!("Auto-scan paused due to TCC permission denial — re-enable after granting Screen Recording");
                        set_auto_scan_enabled(false);
                    }
                }
                // With auto-scan off this loop only follows Alt+A cards: if it cannot scan, close them
                // rather than leave them stuck on screen.
                if !is_auto_scan_enabled() && OVERLAY_CARDS_SHOWN.swap(false, Ordering::SeqCst) {
                    last_signature.clear();
                    last_detected_kind.clear();
                    let _ = app_handle.emit("augments-cleared", ());
                }
                continue;
            }

            let matched_count = payload
                .slots
                .iter()
                .filter(|s| s.matched_api_name.is_some())
                .count();

            if payload.is_augment_screen && matched_count >= 2 {
                let sig = payload
                    .slots
                    .iter()
                    .map(|s| s.matched_api_name.as_deref().unwrap_or(&s.raw_text))
                    .collect::<Vec<_>>()
                    .join("|");
                if !sig.is_empty() && sig != last_signature {
                    hlog!(
                        "Auto-scan DETECTED ({}ms, kind={}, header='{}'): {:?}",
                        payload.elapsed_ms,
                        payload.kind,
                        payload.header_text,
                        payload
                            .slots
                            .iter()
                            .map(|s| format!(
                                "{} -> {} [tier={}, units={}, anchor=({:.3},{:.3})]",
                                s.raw_text,
                                s.matched_api_name.as_deref().unwrap_or("unmatched"),
                                s.tier,
                                s.popular_units.len(),
                                s.anchor_x.unwrap_or(-1.0),
                                s.anchor_y.unwrap_or(-1.0)
                            ))
                            .collect::<Vec<_>>()
                    );
                    last_signature = sig;
                    last_detected_kind = payload.kind.clone();
                    OVERLAY_CARDS_SHOWN.store(true, Ordering::SeqCst);
                    if payload.kind == "augment" {
                        crate::round_tracker::record_augment_offer(&app_handle, &payload);
                    }
                    let _ = app_handle.emit("augments-detected", &payload);
                    if let Some(overlay) = app_handle.get_webview_window("overlay") {
                        crate::overlay::order_front_overlay(&overlay);
                    }
                }
            } else if !payload.is_augment_screen
                && (OVERLAY_CARDS_SHOWN.swap(false, Ordering::SeqCst)
                    || !last_signature.is_empty()
                    || crate::round_tracker::has_pending_augment_selection())
            {
                if last_detected_kind == "augment" || crate::round_tracker::has_pending_augment_selection() {
                    crate::round_tracker::finalize_augment_selection(&app_handle);
                }
                last_signature.clear();
                last_detected_kind.clear();
                let _ = app_handle.emit("augments-cleared", ());
                hlog!("Auto-scan cleared cards (selection closed)");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame() -> AugmentScanPayload {
        AugmentScanPayload {
            ok: true,
            error: None,
            kind: "augment".into(),
            is_augment_screen: false,
            skipped_unchanged: false,
            header_hash: "abc".into(),
            header_text: String::new(),
            slots: vec![],
            elapsed_ms: 0,
        }
    }

    #[test]
    fn polls_game_on_schedule_and_skips_only_negative_headers() {
        let mut scan = frame();
        for unchanged in [false, true] {
            scan.skipped_unchanged = unchanged;
            assert_eq!(
                next_poll(&scan, Duration::from_millis(80)),
                (Duration::from_millis(320), Some("abc"))
            );
        }
    }

    #[test]
    fn retries_an_empty_choice_band_even_with_an_unchanged_header() {
        let mut scan = frame();
        scan.is_augment_screen = true;
        assert_eq!(
            next_poll(&scan, Duration::from_millis(30)),
            (Duration::from_millis(150), None)
        );
        assert_eq!(next_poll(&scan, Duration::from_secs(1)), (Duration::from_millis(50), None));
    }

    #[test]
    fn capture_failure_backs_off_and_drops_stale_hash() {
        let mut scan = frame();
        scan.ok = false;
        assert_eq!(next_poll(&scan, Duration::ZERO), (IDLE_DELAY, None));
    }
}
