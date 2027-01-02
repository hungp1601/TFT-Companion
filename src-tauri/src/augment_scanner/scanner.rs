use crate::hlog;
use crate::meta_data::{
    find_related_comps, find_related_units, get_or_load_meta_cache, match_augment_cached,
    match_item_cached, picked_stage_tier, same_title_version, AugmentDictEntry, MetaCacheSnapshot,
};
use crate::process_watcher;
use rusqlite::Connection;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use super::heuristics::infer_qualitative_tier_and_category;
use super::{
    get_scan_y_offset, is_auto_scan_enabled, set_auto_scan_enabled, AugmentScanPayload,
    DetectedAugmentSlot, OVERLAY_CARDS_SHOWN,
};
#[cfg(target_os = "macos")]
use super::scan_in_process;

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
fn enrich_memo_key(swift_out: &super::SwiftScanOutput, stage: Option<&str>) -> String {
    let mut key = format!("{}@{}", swift_out.is_bottom_armory, stage.unwrap_or(""));
    for s in &swift_out.slots {
        key.push_str(&format!(
            "|{}:{}:{}:{}:{:?}:{:?}",
            s.index,
            s.confidence.to_bits(),
            s.text,
            s.detail,
            s.anchor_x.map(f64::to_bits),
            s.anchor_y.map(f64::to_bits)
        ));
    }
    key
}

/// The picked source's tier for a card offered on `stage`.
fn stage_tier(entry: &AugmentDictEntry, stage: &str, cache: &MetaCacheSnapshot) -> Option<String> {
    cache.tiers.get(&entry.api_name).and_then(|t| picked_stage_tier(t, stage)).map(str::to_string)
}

/// An augment choice has three cards. A fourth text beside them is a player's name on the board:
/// it used to show as a "?" card and shrink the real ones.
fn drop_stray_text(slots: &mut Vec<DetectedAugmentSlot>) {
    if slots.iter().filter(|s| s.matched_api_name.is_some()).count() >= 3 {
        slots.retain(|s| s.matched_api_name.is_some());
    }
}

/// Armory cards sit on an evenly spaced grid (~0.14 width pitch). A stray emblem/tooltip read
/// right beside the edge of a 3- or 4-card armory breaks that spacing; drop only clear edge
/// outliers so evenly spaced 3/4/5-card armories stay untouched.
fn drop_armory_edge_outliers(slots: &mut Vec<DetectedAugmentSlot>) {
    while slots.len() >= 4 {
        let xs: Vec<f64> = slots.iter().filter_map(|s| s.anchor_x).collect();
        if xs.len() != slots.len() {
            break;
        }
        let mut gaps: Vec<f64> = xs.windows(2).map(|w| w[1] - w[0]).collect();
        let mut sorted = gaps.clone();
        sorted.sort_by(|a, b| a.total_cmp(b));
        let median = sorted[sorted.len() / 2];
        if median <= 0.05 {
            break;
        }
        let min_gap = median * 0.55;
        let max_gap = median * 1.25;
        let last_gap = *gaps.last().unwrap();
        let first_gap = gaps[0];
        if last_gap < min_gap || last_gap > max_gap {
            slots.pop();
        } else if first_gap < min_gap || first_gap > max_gap {
            slots.remove(0);
        } else {
            break;
        }
        gaps.clear();
    }
}

/// Run a single OCR scan (either against live TFT window or a provided test image path)
/// and enrich results with CommunityDragon names, Curated Tiers, and MetaTFT related comps.
pub fn run_augment_scan(
    db: &Mutex<Connection>,
    image_path: Option<&str>,
    lang: Option<&str>,
) -> AugmentScanPayload {
    // A saved image has nothing to do with the round being played.
    let stage = if image_path.is_none() { crate::round_tracker::augment_offer_stage() } else { None };
    run_augment_scan_opts(db, image_path, lang, false, false, None, stage.as_deref())
}

fn run_augment_scan_opts(
    db: &Mutex<Connection>,
    image_path: Option<&str>,
    lang: Option<&str>,
    fast_gate: bool,
    careful_header: bool,
    prev_hash: Option<&str>,
    stage: Option<&str>,
) -> AugmentScanPayload {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (db, image_path, lang, fast_gate, careful_header, prev_hash, stage);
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
            careful_header,
            prev_hash,
            lang.or(crate::language::scan_language()),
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

    let memo_key = enrich_memo_key(&swift_out, stage);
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
            let aug_m = match_augment_cached(&slot.text, &cache.dict)
                .map(|(entry, score)| (same_title_version(entry, &slot.text, &slot.detail, stage, &cache), score));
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

    let mut enriched_slots: Vec<DetectedAugmentSlot> = pre_matched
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
                        name_ko: if item.name_ko.is_empty() {
                            item.name_en.clone()
                        } else {
                            item.name_ko.clone()
                        },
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
                let tier = stage
                    .and_then(|s| stage_tier(entry, s, &cache))
                    .or_else(|| tier_info.map(|t| t.tier.clone()))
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
                    name_ko: if entry.name_ko.is_empty() {
                        entry.name_en.clone()
                    } else {
                        entry.name_ko.clone()
                    },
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
                name_en: slot.text.clone(),
                name_ko: slot.text,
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

    // Not for items: a real item card can come without a match, and must keep its place.
    if !is_item_mode {
        drop_stray_text(&mut enriched_slots);
    } else {
        drop_armory_edge_outliers(&mut enriched_slots);
    }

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
/// Instead of `GAME_INTERVAL` on rounds that offer augments, until the pick: cards show sooner.
const OFFER_INTERVAL: Duration = Duration::from_millis(180);
/// Shown cards that no scan has seen on screen for this long are closed. Without it, a run of
/// failed captures or a header misread on the board after the pick kept them up indefinitely.
const CARDS_STALE_AFTER: Duration = Duration::from_millis(2500);
/// Frames in a row without the choice header before the selection counts as closed. One misread
/// frame (a cursor or tooltip over the header) used to hide the cards and finalize the pick with
/// nothing picked, then show them again on the next frame.
const CLOSE_AFTER_MISSES: u32 = 2;

#[derive(Debug, PartialEq)]
enum CardAction {
    Nothing,
    /// New cards to show.
    Show,
    /// Same cards, new tiers: the tier source was switched, or the round became known.
    Retier,
    /// One header miss: scan again soon to confirm the selection closed.
    Recheck,
    /// Hide the cards; `kind` is what was shown ("augment" | "item" | "").
    Close { reason: &'static str, kind: String },
}

/// Decides, frame by frame, when the overlay shows and hides cards. Kept apart from the scanner
/// thread so frame sequences seen in real games can be replayed in tests.
struct CardTracker {
    signature: String,
    tiers: String,
    kind: String,
    misses: u32,
    last_confirmed: Instant,
    /// Whether the previous scan saw cards shown: cards shown by Alt+A on another thread start
    /// their stale timer when this scanner first notices them.
    tracked: bool,
    /// Stabilized (anchor_x, anchor_y) per slot while the same modal stays open so rerolls
    /// and minor OCR bounding-box jitter do not shift the overlay badges by a few pixels.
    locked_anchors: Vec<(f64, f64)>,
    /// Number of matched slots last shown, used to ignore single-frame partial unmatched glitches.
    last_matched: usize,
    /// Matched API names last shown, used to ignore transient subset drops in item armories.
    last_apis: Vec<String>,
}

impl CardTracker {
    fn new(now: Instant) -> Self {
        Self {
            signature: String::new(),
            tiers: String::new(),
            kind: String::new(),
            misses: 0,
            last_confirmed: now,
            tracked: false,
            locked_anchors: Vec::new(),
            last_matched: 0,
            last_apis: Vec::new(),
        }
    }

    fn has_cards(&self) -> bool {
        !self.signature.is_empty()
    }

    /// Forget the cards (they were hidden elsewhere); returns the kind that was shown.
    fn reset(&mut self) -> String {
        self.signature.clear();
        self.misses = 0;
        self.tracked = false;
        self.locked_anchors.clear();
        self.last_matched = 0;
        self.last_apis.clear();
        std::mem::take(&mut self.kind)
    }

    /// Keep card badge anchors steady while the same choice modal stays open.
    fn stabilize_anchors(&mut self, slots: &mut [DetectedAugmentSlot], kind: &str) {
        const DEADZONE: f64 = 0.035;
        let same_layout = self.kind == kind && self.locked_anchors.len() == slots.len();
        if same_layout {
            let all_near = slots.iter().zip(&self.locked_anchors).all(|(s, &(lx, ly))| {
                s.anchor_x.is_some_and(|x| (x - lx).abs() <= DEADZONE)
                    && s.anchor_y.is_some_and(|y| (y - ly).abs() <= DEADZONE)
            });
            if all_near {
                for (s, &(lx, ly)) in slots.iter_mut().zip(&self.locked_anchors) {
                    s.anchor_x = Some(lx);
                    s.anchor_y = Some(ly);
                }
                return;
            }
        }
        self.locked_anchors = slots
            .iter()
            .filter_map(|s| Some((s.anchor_x?, s.anchor_y?)))
            .collect();
    }

    fn close(&mut self, reason: &'static str) -> CardAction {
        CardAction::Close { reason, kind: self.reset() }
    }

    /// `shown`: cards are on the overlay now; `pending`: an augment offer awaits its pick.
    fn on_frame(&mut self, p: &AugmentScanPayload, shown: bool, pending: bool, now: Instant) -> CardAction {
        let matched = p.slots.iter().filter(|s| s.matched_api_name.is_some()).count();
        let confirms = p.ok && p.is_augment_screen && matched >= 1;
        if !shown || !self.tracked || confirms {
            self.last_confirmed = now;
        }
        self.tracked = shown;
        if shown && now.duration_since(self.last_confirmed) >= CARDS_STALE_AFTER {
            return self.close("not seen on screen");
        }
        if p.skipped_unchanged || !p.ok {
            return CardAction::Nothing;
        }
        if p.is_augment_screen {
            self.misses = 0;
            if matched < 2 {
                return CardAction::Nothing;
            }
            let sig = p
                .slots
                .iter()
                .map(|s| s.matched_api_name.as_deref().unwrap_or(&s.raw_text))
                .collect::<Vec<_>>()
                .join("|");
            let tiers = p.slots.iter().map(|s| s.tier.as_str()).collect::<Vec<_>>().join("|");
            if sig.is_empty() {
                return CardAction::Nothing;
            }
            if sig == self.signature {
                let retier = shown && tiers != self.tiers;
                self.tiers = tiers;
                return if retier { CardAction::Retier } else { CardAction::Nothing };
            }
            // If cards are already shown and a single frame degrades a matched slot to unmatched
            // (e.g. cursor/animation flicker), hold the previous clean cards instead of flashing `?`.
            let has_unmatched = p.slots.iter().any(|s| s.matched_api_name.is_none());
            if shown && self.kind == p.kind && has_unmatched && matched < self.last_matched {
                return CardAction::Nothing;
            }
            // Item armories cannot be rerolled: if a frame drops a short title (e.g. 2-char Korean
            // item) leaving a strict subset of already-shown items, keep the fuller set.
            let matched_apis: Vec<String> = p
                .slots
                .iter()
                .filter_map(|s| s.matched_api_name.clone())
                .collect();
            if shown
                && self.kind == "item"
                && p.kind == "item"
                && matched_apis.len() < self.last_apis.len()
                && matched_apis.iter().all(|a| self.last_apis.contains(a))
            {
                return CardAction::Nothing;
            }
            self.signature = sig;
            self.tiers = tiers;
            self.kind = p.kind.clone();
            self.last_matched = matched;
            self.last_apis = matched_apis;
            return CardAction::Show;
        }
        if !(shown || self.has_cards() || pending) {
            self.misses = 0;
            return CardAction::Nothing;
        }
        self.misses += 1;
        if self.misses >= CLOSE_AFTER_MISSES {
            self.close("selection closed")
        } else {
            CardAction::Recheck
        }
    }
}

// A header can appear before the choices fade in. Only a confirmed negative frame
// is safe to skip by header alone, even if we haven't matched enough cards to show.
fn next_poll(payload: &AugmentScanPayload, elapsed: Duration, offer_expected: bool) -> (Duration, Option<&str>) {
    if !payload.ok {
        return (IDLE_DELAY, None);
    }
    let (interval, hash) = if payload.is_augment_screen {
        (CARD_INTERVAL, None)
    } else {
        let hash = (!payload.header_hash.is_empty()).then_some(payload.header_hash.as_str());
        (if offer_expected { OFFER_INTERVAL } else { GAME_INTERVAL }, hash)
    };
    // Count capture and recognition toward the interval. Never queue concurrent
    // scans or spin if a slow Vision pass overruns its budget.
    let wait = interval.saturating_sub(elapsed).max(Duration::from_millis(50));
    (wait, hash)
}

/// Picks what goes into the round history: a card counts once enough scans in a row read it. Titles
/// are scanned while they still fade in, and a misread would be kept as the first card offered.
#[derive(Default)]
struct OfferConfirmer {
    /// Cards of the last scan, with how many scans in a row read them.
    streaks: Vec<(String, u32)>,
    recorded: Vec<String>,
}

impl OfferConfirmer {
    /// A title that only roughly matches the dictionary is likely still fading in (~0.3s).
    fn reads_needed(slot: &DetectedAugmentSlot) -> u32 {
        if slot.match_score >= 0.95 { 2 } else { 4 }
    }

    /// The payload to record, holding only the confirmed cards; `None` when they are not news.
    fn on_frame(&mut self, p: &AugmentScanPayload) -> Option<AugmentScanPayload> {
        if !p.ok || !p.is_augment_screen || p.kind != "augment" {
            return None;
        }
        let before = std::mem::take(&mut self.streaks);
        let mut confirmed = p.clone();
        confirmed.slots.retain(|s| {
            let Some(api) = &s.matched_api_name else { return false };
            let reads = 1 + before.iter().find(|(a, _)| a == api).map_or(0, |(_, n)| *n);
            self.streaks.push((api.clone(), reads));
            reads >= Self::reads_needed(s)
        });
        let now: Vec<String> = confirmed.slots.iter().filter_map(|s| s.matched_api_name.clone()).collect();
        // Two cards, like showing them: a lone match can be stray text on the board.
        if now.len() < 2 || now == self.recorded {
            return None;
        }
        self.recorded = now;
        Some(confirmed)
    }
}

/// Uses on-screen TFT window visibility (not frontmost focus) so dual-monitor users
/// can click Chrome/IDE on the other screen without cards flashing off.
pub fn spawn_auto_scanner(app_handle: AppHandle, running: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let mut cards = CardTracker::new(Instant::now());
        let mut last_header_hash: Option<String> = None;
        let mut offer_expected = false;
        let mut offers = OfferConfirmer::default();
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
                cards.reset();
                continue;
            }
            let tft_running = process_watcher::is_tft_process_running();
            if !tft_running || !process_watcher::is_tft_game_window_on_screen() {
                last_header_hash = None;
                // Immediately hide augment/item cards when TFT is minimized or on a hidden Space.
                // Do NOT finalize augment selection on Alt-Tab/Space switch — user hasn't picked yet.
                let had_cards = cards.has_cards();
                let kind = cards.reset();
                offers = OfferConfirmer::default();
                if OVERLAY_CARDS_SHOWN.swap(false, Ordering::SeqCst) || had_cards {
                    let _ = app_handle.emit("augments-cleared", ());
                    if !tft_running && kind == "augment" {
                        crate::round_tracker::discard_pending_augment_selection();
                    } else if tft_running && kind == "augment" {
                        crate::round_tracker::mark_augment_focus_lost();
                    }
                    hlog!("Auto-scan cleared cards (TFT not on screen)");
                }
                continue;
            }

            let state = app_handle.state::<crate::AppState>();
            // While augment/item cards are visible, bypass header-only hash skip so rerolling
            // a single augment card (where the "Chọn Một" header stays unchanged) rescans immediately.
            let shown = OVERLAY_CARDS_SHOWN.load(Ordering::Relaxed);
            let expected = crate::round_tracker::expects_augment_offer();
            if expected != offer_expected {
                // The header is read differently now: "nothing there" has to be checked again.
                offer_expected = expected;
                last_header_hash = None;
            }
            let prev_hash_arg = if shown { None } else { last_header_hash.as_deref() };
            let stage = crate::round_tracker::augment_offer_stage();
            let mut payload = run_augment_scan_opts(&state.db, None, None, true, offer_expected, prev_hash_arg, stage.as_deref());
            let (wait, hash) = next_poll(&payload, started.elapsed(), offer_expected);
            delay = wait;
            last_header_hash = hash.map(str::to_owned);

            if !payload.ok && !payload.skipped_unchanged {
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
                    cards.reset();
                    let _ = app_handle.emit("augments-cleared", ());
                    continue;
                }
            }

            if let Some(offer) = offers.on_frame(&payload) {
                crate::round_tracker::record_augment_offer(&app_handle, &offer);
            }
            let pending = crate::round_tracker::has_pending_augment_selection();
            match cards.on_frame(&payload, shown, pending, Instant::now()) {
                CardAction::Nothing => {}
                CardAction::Recheck => delay = delay.min(CARD_INTERVAL),
                CardAction::Retier => {
                    cards.stabilize_anchors(&mut payload.slots, &payload.kind);
                    hlog!(
                        "Auto-scan RETIERED (stage={:?}): {:?}",
                        stage,
                        payload.slots.iter().map(|s| format!("{}={}", s.name_en, s.tier)).collect::<Vec<_>>()
                    );
                    let _ = app_handle.emit("augments-detected", &payload);
                }
                CardAction::Show => {
                    cards.stabilize_anchors(&mut payload.slots, &payload.kind);
                    hlog!(
                        "Auto-scan DETECTED ({}ms, stage={:?}, kind={}, header='{}'): {:?}",
                        payload.elapsed_ms,
                        stage,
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
                    OVERLAY_CARDS_SHOWN.store(true, Ordering::SeqCst);
                    let _ = app_handle.emit("augments-detected", &payload);
                    if let Some(overlay) = app_handle.get_webview_window("overlay") {
                        crate::overlay::order_front_overlay(&overlay);
                    }
                }
                CardAction::Close { reason, kind } => {
                    offers = OfferConfirmer::default();
                    // Hide first: finalizing takes locks and reads the window.
                    OVERLAY_CARDS_SHOWN.store(false, Ordering::SeqCst);
                    let _ = app_handle.emit("augments-cleared", ());
                    if kind == "augment" || pending {
                        crate::round_tracker::finalize_augment_selection(&app_handle);
                    }
                    hlog!("Auto-scan cleared cards ({})", reason);
                }
            }
        }
    });
}

#[cfg(test)]
#[path = "../augment_scanner_tests.rs"]
mod tests;
