mod heuristics;
mod scanner;

use crate::hlog;
use crate::process_watcher;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

pub use scanner::{run_augment_scan, spawn_auto_scanner};

#[derive(Debug, Clone, Deserialize)]
pub(super) struct SwiftSlotResult {
    pub(super) index: usize,
    pub(super) text: String,
    /// What the scan caught of the description under the title.
    #[serde(default)]
    pub(super) detail: String,
    pub(super) confidence: f32,
    #[serde(default)]
    pub(super) anchor_x: Option<f64>,
    #[serde(default)]
    pub(super) anchor_y: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct SwiftScanOutput {
    pub(super) ok: bool,
    pub(super) error: Option<String>,
    pub(super) is_augment_screen: bool,
    #[serde(default)]
    pub(super) is_bottom_armory: bool,
    #[serde(default)]
    pub(super) skipped_unchanged: bool,
    #[serde(default)]
    pub(super) header_hash: String,
    pub(super) header_text: String,
    pub(super) slots: Vec<SwiftSlotResult>,
    pub(super) elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DetectedAugmentSlot {
    pub index: usize,
    pub raw_text: String,
    pub confidence: f32,
    pub matched_api_name: Option<String>,
    pub name_vi: String,
    pub name_en: String,
    #[serde(default)]
    pub name_ko: String,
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

/// A number read in the right-hand sidebar plus the 8x8 portrait fingerprint just left of it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DamageMeterRow {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub h: f64,
    /// Base64 8x8 RGB; empty when the portrait slot looked blank.
    #[serde(default)]
    pub patch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardOcrPayload {
    pub ok: bool,
    pub error: Option<String>,
    pub lines: Vec<BoardOcrLine>,
    #[serde(default)]
    pub portrait_patches: Vec<String>,
    /// Base64 RGB strip of picked-augment icons (see `round_tracker::augment_icon`).
    #[serde(default)]
    pub augment_strip: Option<String>,
    /// Sidebar numbers with the portrait fingerprint left of each (see `round_tracker::unit_damage`).
    #[serde(default)]
    pub damage_rows: Vec<DamageMeterRow>,
    #[serde(default)]
    pub seq: Option<i64>,
    #[serde(default)]
    pub unchanged: bool,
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
    pub auto_scan: bool,
}

static AUTO_SCAN_ENABLED: AtomicBool = AtomicBool::new(true);
pub(super) static OVERLAY_CARDS_SHOWN: AtomicBool = AtomicBool::new(false);
static SCAN_Y_OFFSET: Mutex<f64> = Mutex::new(0.0);

pub fn mark_overlay_cards_shown(shown: bool) {
    OVERLAY_CARDS_SHOWN.store(shown, Ordering::SeqCst);
}

pub fn is_overlay_cards_shown() -> bool {
    OVERLAY_CARDS_SHOWN.load(Ordering::Relaxed)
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
        careful_header: bool,
        prev_hash: *const std::ffi::c_char,
        lang: *const std::ffi::c_char,
    ) -> *mut std::ffi::c_char;
    fn hexforge_capture_board_ocr_opts(
        image_path: *const std::ffi::c_char,
        window_id: u32,
        lang: *const std::ffi::c_char,
        fast: bool,
        burst: bool,
        include_augment_strip: bool,
    ) -> *mut std::ffi::c_char;
    fn hexforge_capture_shop_ocr(window_id: u32, lang: *const std::ffi::c_char, last_seq: i64) -> *mut std::ffi::c_char;
    fn hexforge_stop_shop_stream();
    fn hexforge_warm_up_ocr(lang: *const std::ffi::c_char) -> bool;
    fn hexforge_free_string(ptr: *mut std::ffi::c_char);
}

/// Get macOS to load its text model now: the first read of a new app build takes ~30s, which
/// would otherwise blind the overlay at the start of the first match after an update.
#[cfg(target_os = "macos")]
pub fn warm_up_ocr(lang: Option<&'static str>) {
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        let ok = load_text_model(lang);
        crate::hlog!("OCR: text model ready={} language={} in {:.1}s", ok, lang.unwrap_or("default"), started.elapsed().as_secs_f32());
    });
}

#[cfg(target_os = "macos")]
pub(crate) fn load_text_model(lang: Option<&str>) -> bool {
    let lang = c_language(lang);
    // SAFETY: the string outlives the call, which only blocks this thread.
    unsafe { hexforge_warm_up_ocr(as_c(&lang)) }
}

#[cfg(target_os = "macos")]
fn c_language(lang: Option<&str>) -> Option<std::ffi::CString> {
    lang.and_then(|l| std::ffi::CString::new(l).ok())
}

/// Null for none.
#[cfg(target_os = "macos")]
fn as_c(text: &Option<std::ffi::CString>) -> *const std::ffi::c_char {
    text.as_ref().map_or(std::ptr::null(), |t| t.as_ptr())
}

/// Release the live shop strip stream that `capture_tft_shop_ocr` started.
pub fn stop_tft_shop_stream() {
    #[cfg(target_os = "macos")]
    unsafe {
        hexforge_stop_shop_stream()
    }
}

/// Read the shop's champion names from a live stream of just that strip (OCR only when the strip
/// changed). Passing the last seen `seq` skips JSON serialization when no newer frame arrived.
pub fn capture_tft_shop_ocr_since(last_seq: i64) -> BoardOcrPayload {
    let failed = |error: String| BoardOcrPayload {
        ok: false,
        error: Some(error),
        lines: vec![],
        portrait_patches: vec![],
        augment_strip: None,
        damage_rows: Vec::new(),
        seq: None,
        unchanged: false,
        image_width: 0,
        image_height: 0,
        elapsed_ms: 0,
    };
    #[cfg(target_os = "macos")]
    {
        use std::ffi::CStr;
        let Some(window_id) = process_watcher::get_tft_game_window_id() else {
            return failed("No TFT game window".into());
        };
        let lang = c_language(crate::language::scan_language());
        let ptr = unsafe { hexforge_capture_shop_ocr(window_id, as_c(&lang), last_seq) };
        if ptr.is_null() {
            return failed("Shop OCR returned null".into());
        }
        let json = unsafe {
            let s = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            hexforge_free_string(ptr);
            s
        };
        serde_json::from_str::<BoardOcrPayload>(&json)
            .unwrap_or_else(|e| failed(format!("Invalid shop OCR JSON: {}", e)))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = last_seq;
        failed("Shop OCR is macOS only".into())
    }
}

#[allow(dead_code)]
pub fn capture_tft_shop_ocr() -> BoardOcrPayload {
    capture_tft_shop_ocr_since(-1)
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
    capture_tft_board_ocr_with_opts(image_path, lang, fast, false)
}

/// The app is now shown in this language, and its background scans read the screen in it.
pub fn set_ui_locale(locale: &str) {
    // Tests load the models themselves
    #[cfg(all(target_os = "macos", not(test)))]
    if let Some(lang) = crate::language::set_shown(locale).filter(|l| l.scan_in) {
        // It has a text model of its own: load it now rather than in the middle of a match
        warm_up_ocr(Some(lang.code));
    }
    #[cfg(not(all(target_os = "macos", not(test))))]
    crate::language::set_shown(locale);
}

pub fn capture_tft_board_ocr_with_opts(
    image_path: Option<&str>,
    lang: Option<&str>,
    fast: bool,
    burst: bool,
) -> BoardOcrPayload {
    capture_tft_board_ocr_full(image_path, lang, fast, burst, true)
}

pub fn capture_tft_board_ocr_full(
    image_path: Option<&str>,
    lang: Option<&str>,
    fast: bool,
    burst: bool,
    include_augment_strip: bool,
) -> BoardOcrPayload {
    #[cfg(target_os = "macos")]
    {
        use std::ffi::{CStr, CString};

        let window_id = if image_path.is_none() {
            if fast {
                process_watcher::get_tft_game_window_id().unwrap_or(0)
            } else {
                process_watcher::get_tft_game_window_id()
                    .or_else(|| process_watcher::get_tft_window_rect().and_then(|r| r.window_id))
                    .unwrap_or(0)
            }
        } else {
            0
        };
        let c_img = image_path.and_then(|s| CString::new(s).ok());
        let c_lang = c_language(lang.or(crate::language::scan_language()));

        let ptr = unsafe {
            hexforge_capture_board_ocr_opts(
                c_img.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
                window_id,
                c_lang.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
                fast,
                burst,
                include_augment_strip,
            )
        };
        if ptr.is_null() {
            return BoardOcrPayload {
                ok: false,
                error: Some("Board capture OCR returned null".into()),
                lines: vec![],
                portrait_patches: vec![],
                augment_strip: None,
                damage_rows: Vec::new(),
                seq: None,
                unchanged: false,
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
                augment_strip: None,
                damage_rows: Vec::new(),
                seq: None,
                unchanged: false,
                image_width: 0,
                image_height: 0,
                elapsed_ms: 0,
            },
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (image_path, lang, fast, burst, include_augment_strip);
        BoardOcrPayload {
            ok: false,
            error: Some(
                "Capture OCR trực tiếp hiện hỗ trợ trên macOS. Trên Windows/Linux, dùng nút Dán từ Clipboard (02...TFTSet19)."
                    .into(),
            ),
            lines: vec![],
            portrait_patches: vec![],
            augment_strip: None,
            damage_rows: Vec::new(),
            seq: None,
            unchanged: false,
            image_width: 0,
            image_height: 0,
            elapsed_ms: 0,
        }
    }
}

#[cfg(target_os = "macos")]
pub(super) fn scan_in_process(
    image_path: Option<&str>,
    window_id: u32,
    y_offset: f64,
    fast_gate: bool,
    careful_header: bool,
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
            careful_header,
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
            auto_scan: is_auto_scan_enabled(),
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
            auto_scan: is_auto_scan_enabled(),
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


#[cfg(all(test, target_os = "macos"))]
mod fast_path_tests {
    use super::scan_in_process;

    fn fixture(name: &str) -> String {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/augment_scan")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    /// While cards stay on screen the auto-scanner rescans every 180ms with no header hash;
    /// an unchanged modal must return the very same slots (reusing the cached header + band OCR),
    /// and leaving the modal must still be detected immediately.
    #[test]
    fn unchanged_modal_reuses_ocr_and_closing_is_still_detected() {
        // A new build's first read waits ~30s for macOS to load the text model and can miss the
        // header: load it first, as the app does at startup.
        super::load_text_model(None);
        let aug = fixture("augments-2-1.jpg");
        let first = scan_in_process(Some(&aug), 0, 0.0, true, false, None, Some("vi")).expect("scan");
        if !first.ok {
            eprintln!("skip: Vision/OCR unavailable: {:?}", first.error);
            return;
        }
        assert!(first.is_augment_screen);
        let texts = |o: &super::SwiftScanOutput| {
            o.slots
                .iter()
                .map(|s| (s.index, s.text.clone(), s.anchor_x, s.anchor_y))
                .collect::<Vec<_>>()
        };
        for _ in 0..3 {
            let again = scan_in_process(Some(&aug), 0, 0.0, true, false, None, Some("vi")).expect("scan");
            assert!(again.ok && again.is_augment_screen);
            assert_eq!(texts(&again), texts(&first));
            assert_eq!(again.header_text, first.header_text);
            eprintln!("first={}ms repeat={}ms", first.elapsed_ms, again.elapsed_ms);
        }

        // Modal gone (a board without the augment header): must not reuse the cached result
        let board = fixture("board-after-pick.jpg");
        let closed = scan_in_process(Some(&board), 0, 0.0, true, false, None, Some("vi")).expect("scan");
        assert!(closed.ok);
        assert!(!closed.is_augment_screen, "closed modal must be detected");
    }

    /// Cards in plain sight whose header the quick read misses (from a real match, names covered).
    #[test]
    fn a_header_the_quick_read_misses_is_found_when_an_offer_is_due() {
        super::load_text_model(None);
        let scan = |name: &str| {
            scan_in_process(Some(&fixture(name)), 0, 0.0, true, true, None, Some("vi")).expect("scan")
        };
        let cards = scan("augments-4-2-faint-header.jpg");
        if !cards.ok {
            eprintln!("skip: Vision/OCR unavailable: {:?}", cards.error);
            return;
        }
        assert!(cards.is_augment_screen, "header '{}'", cards.header_text);
        assert_eq!(cards.slots.len(), 3, "{:?}", cards.slots);
        // Two augments are called "Cộng Mệt Nghỉ!": the numbers in the description tell which one it is
        assert!(cards.slots[1].detail.contains("44"), "{:?}", cards.slots[1]);
        assert!(!scan("board-after-pick.jpg").is_augment_screen);
    }

    /// A drawn Korean screen: the quick read cannot see its header, and "초월" is only read up close.
    #[test]
    fn korean_cards_are_read_when_the_app_is_in_korean() {
        super::load_text_model(Some("ko"));
        super::set_ui_locale("ko");
        let lang = crate::language::scan_language();
        super::set_ui_locale("vi");
        assert_eq!(lang, Some("ko"));
        assert_eq!(crate::language::scan_language(), None);

        let cards = scan_in_process(Some(&fixture("augments-ko-drawn.png")), 0, 0.0, true, false, None, lang).expect("scan");
        if !cards.ok {
            eprintln!("skip: Vision/OCR unavailable: {:?}", cards.error);
            return;
        }
        assert!(cards.is_augment_screen, "header '{}'", cards.header_text);
        let titles: Vec<_> = cards.slots.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(titles, ["초월", "미학의 기다림", "판도라의 아이템"]);

        // The item choice: "곡궁" is only read up close
        let items = scan_in_process(Some(&fixture("items-ko-drawn.png")), 0, 0.0, true, false, None, lang).expect("scan");
        assert!(items.is_bottom_armory, "header '{}'", items.header_text);
        let titles: Vec<_> = items.slots.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(titles, ["음전자 망토", "B.F. 대검", "연습용 장갑", "곡궁"]);

        // Combat notices that name augments and items are no choice
        let notice = scan_in_process(Some(&fixture("notice-ko-drawn.png")), 0, 0.0, true, true, None, lang).expect("scan");
        assert!(!notice.is_augment_screen, "header '{}'", notice.header_text);
    }
}
