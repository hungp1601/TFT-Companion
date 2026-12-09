use crate::hlog;
use crate::meta_data::{
    find_related_comps, find_related_units, get_or_load_meta_cache, match_augment_cached,
    match_item_cached, AugmentDictEntry, MetaCacheSnapshot,
};
use crate::process_watcher;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Deserialize)]
struct SwiftSlotResult {
    index: usize,
    text: String,
    confidence: f32,
    #[serde(default)]
    anchor_x: Option<f64>,
    #[serde(default)]
    anchor_y: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
struct SwiftScanOutput {
    ok: bool,
    error: Option<String>,
    is_augment_screen: bool,
    #[serde(default)]
    skipped_unchanged: bool,
    #[serde(default)]
    header_hash: String,
    header_text: String,
    slots: Vec<SwiftSlotResult>,
    elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DetectedAugmentSlot {
    pub index: usize,
    pub raw_text: String,
    pub confidence: f32,
    pub matched_api_name: Option<String>,
    pub name_vi: String,
    pub name_en: String,
    pub icon: String,
    pub rarity: String,
    pub tier: String, // "S" | "A" | "B" | "C" | "D" | "?"
    pub stage_2_1: Option<String>,
    pub stage_3_2: Option<String>,
    pub stage_4_2: Option<String>,
    pub category: String,
    pub notes: String,
    pub related_comps: Vec<String>,
    pub popular_units: Vec<String>,
    pub avg_placement: Option<f64>,
    pub match_score: f64,
    pub anchor_x: Option<f64>,
    pub anchor_y: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AugmentScanPayload {
    pub ok: bool,
    pub error: Option<String>,
    pub kind: String, // "augment" | "item"
    pub is_augment_screen: bool,
    pub skipped_unchanged: bool,
    pub header_hash: String,
    pub header_text: String,
    pub slots: Vec<DetectedAugmentSlot>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardOcrLine {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardOcrPayload {
    pub ok: bool,
    pub error: Option<String>,
    pub lines: Vec<BoardOcrLine>,
    #[serde(default)]
    pub portrait_patches: Vec<String>,
    pub image_width: u32,
    pub image_height: u32,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MacOsPermissionStatus {
    pub is_macos: bool,
    pub screen_recording: bool,
    pub helper_available: bool,
    pub helper_path: String,
}

static AUTO_SCAN_ENABLED: AtomicBool = AtomicBool::new(true);
static OVERLAY_CARDS_SHOWN: AtomicBool = AtomicBool::new(false);
static SCAN_Y_OFFSET: Mutex<f64> = Mutex::new(0.0);

pub fn mark_overlay_cards_shown(shown: bool) {
    OVERLAY_CARDS_SHOWN.store(shown, Ordering::SeqCst);
}

#[cfg(target_os = "macos")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
    fn hexforge_scan_augments(
        image_path: *const std::ffi::c_char,
        window_id: u32,
        y_offset: f64,
        fast_gate: bool,
        prev_hash: *const std::ffi::c_char,
        lang: *const std::ffi::c_char,
    ) -> *mut std::ffi::c_char;
    fn hexforge_capture_board_ocr(
        image_path: *const std::ffi::c_char,
        window_id: u32,
        lang: *const std::ffi::c_char,
        fast: bool,
    ) -> *mut std::ffi::c_char;
    fn hexforge_free_string(ptr: *mut std::ffi::c_char);
}

pub fn capture_tft_board_ocr_sync(
    image_path: Option<&str>,
    lang: Option<&str>,
) -> BoardOcrPayload {
    capture_tft_board_ocr_with_mode(image_path, lang, false)
}

pub fn capture_tft_board_ocr_with_mode(
    image_path: Option<&str>,
    lang: Option<&str>,
    fast: bool,
) -> BoardOcrPayload {
    #[cfg(target_os = "macos")]
    {
        use std::ffi::{CStr, CString};

        let window_id = if image_path.is_none() {
            process_watcher::get_tft_window_rect()
                .and_then(|r| r.window_id)
                .unwrap_or(0)
        } else {
            0
        };
        let c_img = image_path.and_then(|s| CString::new(s).ok());
        let c_lang = lang.and_then(|s| CString::new(s).ok());

        let ptr = unsafe {
            hexforge_capture_board_ocr(
                c_img.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
                window_id,
                c_lang.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
                fast,
            )
        };
        if ptr.is_null() {
            return BoardOcrPayload {
                ok: false,
                error: Some("Board capture OCR returned null".into()),
                lines: vec![],
                portrait_patches: vec![],
                image_width: 0,
                image_height: 0,
                elapsed_ms: 0,
            };
        }
        let json_str = unsafe {
            let s = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            hexforge_free_string(ptr);
            s
        };
        match serde_json::from_str::<BoardOcrPayload>(&json_str) {
            Ok(payload) => payload,
            Err(e) => BoardOcrPayload {
                ok: false,
                error: Some(format!("Invalid board OCR JSON: {}", e)),
                lines: vec![],
                portrait_patches: vec![],
                image_width: 0,
                image_height: 0,
                elapsed_ms: 0,
            },
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (image_path, lang, fast);
        BoardOcrPayload {
            ok: false,
            error: Some(
                "Capture OCR trực tiếp hiện hỗ trợ trên macOS. Trên Windows/Linux, dùng nút Dán từ Clipboard (02...TFTSet19)."
                    .into(),
            ),
            lines: vec![],
            portrait_patches: vec![],
            image_width: 0,
            image_height: 0,
            elapsed_ms: 0,
        }
    }
}

#[cfg(target_os = "macos")]
fn scan_in_process(
    image_path: Option<&str>,
    window_id: u32,
    y_offset: f64,
    fast_gate: bool,
    prev_hash: Option<&str>,
    lang: Option<&str>,
) -> Result<SwiftScanOutput, String> {
    use std::ffi::{CStr, CString};

    let c_img = image_path.and_then(|s| CString::new(s).ok());
    let c_prev = prev_hash.and_then(|s| CString::new(s).ok());
    let c_lang = lang.and_then(|s| CString::new(s).ok());

    let ptr = unsafe {
        hexforge_scan_augments(
            c_img.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
            window_id,
            y_offset,
            fast_gate,
            c_prev.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
            c_lang.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
        )
    };
    if ptr.is_null() {
        return Err("In-process scanner returned null".into());
    }
    let json_str = unsafe {
        let s = CStr::from_ptr(ptr).to_string_lossy().into_owned();
        hexforge_free_string(ptr);
        s
    };
    serde_json::from_str::<SwiftScanOutput>(&json_str)
        .map_err(|e| format!("Invalid scanner JSON: {}", e))
}

fn contains_word(hay: &str, needle: &str) -> bool {
    if needle.is_empty() || hay.len() < needle.len() {
        return false;
    }
    let bytes = hay.as_bytes();
    let mut start = 0;
    while let Some(pos) = hay[start..].find(needle) {
        let abs = start + pos;
        let end = abs + needle.len();
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let right_ok = end == bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        start = abs + 1;
    }
    false
}

fn strip_html_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn infer_qualitative_tier_and_category(
    entry: &AugmentDictEntry,
    cache: &MetaCacheSnapshot,
) -> (Option<String>, Option<String>) {
    let clean_desc = strip_html_tags(&entry.desc_en).to_lowercase();
    let name_lower = entry.name_en.to_lowercase();
    let text = format!("{} {}", name_lower, clean_desc);

    // 1. Trait Circlet / Crown / Crest / Emblem / PrismaticTour augments -> map from Emblem item tier
    let is_trait = contains_word(&name_lower, "circlet")
        || contains_word(&name_lower, "crown")
        || contains_word(&name_lower, "crest")
        || contains_word(&text, "emblem")
        || name_lower.contains("prismatic tour");
    if is_trait {
        let trait_word = name_lower
            .replace("circlet", "")
            .replace("crown", "")
            .replace("crest", "")
            .replace("prismatic tour+", "")
            .replace("prismatic tour", "")
            .trim()
            .to_string();
        if trait_word.len() >= 3 {
            if let Some(emblem) = cache.items.iter().find(|it| {
                it.item.item_type.eq_ignore_ascii_case("Emblem")
                    && (it.item.name_en.to_lowercase().contains(&trait_word)
                        || it.item.item_name.to_lowercase().contains(&trait_word))
            }) {
                return (Some(emblem.item.tier.clone()), Some("Trait".into()));
            }
        }
        return (Some("A".into()), Some("Trait".into()));
    }

    // 2. Hero augments -> A-tier Combat
    if entry.api_name.contains("HeroAugment") {
        return (Some("A".into()), Some("Combat".into()));
    }

    // 3. Weighted word-boundary playstyle classification (prevents false positives like
    //    "explode" matching "xp", "star level" matching "level", or minor gold bonuses overriding Combat/Item)
    let mut combat_score: i32 = 0;
    let mut item_score: i32 = 0;
    let mut reroll_score: i32 = 0;
    let mut econ_score: i32 = 0;

    // Combat signals
    for kw in [
        "attack damage",
        "ability power",
        "attack speed",
        "magic resist",
        "critical strike",
        "true damage",
        "magic damage",
        "physical damage",
        "damage amp",
        "max health",
        "bonus health",
        "combat start",
        "in combat",
        "start of combat",
    ] {
        if text.contains(kw) {
            combat_score += 3;
        }
    }
    for kw in [
        "armor",
        "omnivamp",
        "shield",
        "shields",
        "heal",
        "healing",
        "durability",
        "stun",
        "burn",
        "wound",
        "shred",
        "sunder",
        "execute",
        "takedown",
        "takedowns",
        "crit",
        "mana",
        "damage",
    ] {
        if contains_word(&text, kw) {
            combat_score += 2;
        }
    }

    // Item signals
    for kw in [
        "component anvil",
        "completed item",
        "artifact anvil",
        "radiant item",
        "support item",
        "item component",
        "thief's gloves",
        "magnetic remover",
        "champion duplicator",
        "masterwork upgrade",
        "frying pan",
    ] {
        if text.contains(kw) {
            item_score += 4;
        }
    }
    for kw in ["anvil", "artifact", "radiant", "reforger", "spatula", "ornn", "components"] {
        if contains_word(&text, kw) {
            item_score += 3;
        }
    }
    if contains_word(&text, "component") || contains_word(&text, "item") || contains_word(&text, "items") {
        item_score += 1;
    }

    // Reroll signals (distinct from Fast 8 / Economy)
    for kw in [
        "shop refresh",
        "shop refreshes",
        "free reroll",
        "free rerolls",
        "refresh your shop",
        "rerolling",
        "rolling",
    ] {
        if text.contains(kw) {
            reroll_score += 4;
        }
    }
    for kw in ["reroll", "rerolls", "3-star", "three-star"] {
        if contains_word(&text, kw) {
            reroll_score += 3;
        }
    }

    // Economy / Leveling signals (word-boundary safe: never matches "explode" or "star level")
    for kw in [
        "max interest",
        "buy xp",
        "gain xp",
        "bonus xp",
        "reach level",
        "level up",
        "player health",
        "tactician",
        "lose streak",
        "win streak",
        "gold per",
        "interest",
    ] {
        if text.contains(kw) {
            econ_score += 4;
        }
    }
    if contains_word(&text, "xp") || contains_word(&text, "experience") {
        econ_score += 3;
    }
    if contains_word(&text, "gold") {
        // Minor gold kickers on combat/item augments shouldn't beat clear combat/item signals
        econ_score += 2;
    }

    let best = [
        ("Combat", combat_score),
        ("Item", item_score),
        ("Reroll", reroll_score),
        ("Econ", econ_score),
    ]
    .into_iter()
    .max_by_key(|(_, score)| *score);

    let cat = match best {
        Some((label, score)) if score > 0 => label,
        _ => "Flex",
    };

    (Some("B".into()), Some(cat.into()))
}

pub fn set_auto_scan_enabled(enabled: bool) {
    AUTO_SCAN_ENABLED.store(enabled, Ordering::SeqCst);
    hlog!("Augment auto-scan set to {}", enabled);
}

pub fn is_auto_scan_enabled() -> bool {
    AUTO_SCAN_ENABLED.load(Ordering::SeqCst)
}

pub fn set_scan_y_offset(offset: f64) {
    if let Ok(mut guard) = SCAN_Y_OFFSET.lock() {
        *guard = offset.clamp(-0.15, 0.15);
    }
}

pub fn get_scan_y_offset() -> f64 {
    SCAN_Y_OFFSET.lock().map(|g| *g).unwrap_or(0.0)
}

pub fn check_macos_permissions() -> MacOsPermissionStatus {
    #[cfg(not(target_os = "macos"))]
    {
        return MacOsPermissionStatus {
            is_macos: false,
            screen_recording: true,
            helper_available: false,
            helper_path: String::new(),
        };
    }

    #[cfg(target_os = "macos")]
    {
        let granted = unsafe { CGPreflightScreenCaptureAccess() };
        MacOsPermissionStatus {
            is_macos: true,
            screen_recording: granted,
            helper_available: true,
            helper_path: "in-process (Swift Vision + ScreenCaptureKit)".into(),
        }
    }
}

pub fn request_macos_screen_permission() -> bool {
    #[cfg(target_os = "macos")]
    {
        return unsafe { CGRequestScreenCaptureAccess() };
    }
    #[cfg(not(target_os = "macos"))]
    false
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
            process_watcher::get_tft_window_rect()
                .and_then(|r| r.window_id)
                .unwrap_or(0)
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

    if !swift_out.ok || swift_out.skipped_unchanged {
        return AugmentScanPayload {
            ok: swift_out.ok,
            error: swift_out.error,
            kind: "augment".into(),
            is_augment_screen: false,
            skipped_unchanged: swift_out.skipped_unchanged,
            header_hash: swift_out.header_hash,
            header_text: swift_out.header_text,
            slots: vec![],
            elapsed_ms: swift_out.elapsed_ms,
        };
    }

    // Use pre-normalized RAM cache (zero SQLite reads on hot path)
    let cache = get_or_load_meta_cache(db);

    // Decide automatically whether the detected cards are Augments or Items (Anvil / Armory)
    let aug_total_score: f64 = swift_out
        .slots
        .iter()
        .filter_map(|s| match_augment_cached(&s.text, &cache.dict).map(|(_, sc)| sc))
        .sum();
    let item_total_score: f64 = swift_out
        .slots
        .iter()
        .filter_map(|s| match_item_cached(&s.text, &cache.items).map(|(_, sc)| sc))
        .sum();

    let is_item_mode = item_total_score > aug_total_score && item_total_score >= 0.78;
    let kind = if is_item_mode { "item" } else { "augment" }.to_string();

    let enriched_slots: Vec<DetectedAugmentSlot> = swift_out
        .slots
        .into_iter()
        .map(|slot| {
            if is_item_mode {
                if let Some((item, score)) = match_item_cached(&slot.text, &cache.items) {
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
            } else if let Some((entry, score)) = match_augment_cached(&slot.text, &cache.dict) {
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

/// Background auto-scan loop with adaptive polling:
/// - 1200ms during normal gameplay (~3-5% of 1 core on Apple Silicon)
/// - 600ms while augment/item cards are visible so picks/rerolls update & clear fast
/// Uses on-screen TFT window visibility (not frontmost focus) so dual-monitor users
/// can click Chrome/IDE on the other screen without cards flashing off.
pub fn spawn_auto_scanner(app_handle: AppHandle, running: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let mut last_signature = String::new();
        let mut last_detected_kind = String::new();
        let mut last_header_hash: Option<String> = None;
        while running.load(Ordering::Relaxed) {
            let sleep_ms = if OVERLAY_CARDS_SHOWN.load(Ordering::Relaxed) {
                600
            } else {
                1200
            };
            std::thread::sleep(std::time::Duration::from_millis(sleep_ms));

            if !is_auto_scan_enabled() {
                continue;
            }
            if !process_watcher::is_tft_process_running() || !process_watcher::is_tft_game_window_on_screen() {
                // Immediately hide augment/item cards when TFT is minimized or on a hidden Space
                if OVERLAY_CARDS_SHOWN.swap(false, Ordering::SeqCst) || !last_signature.is_empty() {
                    if last_detected_kind == "augment" {
                        crate::round_tracker::finalize_augment_selection(&app_handle);
                    }
                    last_signature.clear();
                    last_detected_kind.clear();
                    last_header_hash = None;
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
            if !payload.header_hash.is_empty() {
                last_header_hash = Some(payload.header_hash.clone());
            }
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
                continue;
            }

            let matched_count = payload
                .slots
                .iter()
                .filter(|s| s.matched_api_name.is_some())
                .count();

            if payload.is_augment_screen && matched_count >= 2 {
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
                let sig = payload
                    .slots
                    .iter()
                    .map(|s| s.matched_api_name.as_deref().unwrap_or(&s.raw_text))
                    .collect::<Vec<_>>()
                    .join("|");
                if !sig.is_empty() && sig != last_signature {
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
                && (OVERLAY_CARDS_SHOWN.swap(false, Ordering::SeqCst) || !last_signature.is_empty())
            {
                if last_detected_kind == "augment" {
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
