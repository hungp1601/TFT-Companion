use crate::hlog;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/// Hit-test rectangles for interactive overlay elements (in logical CSS pixels).
/// Clicks inside any rect are captured by the overlay.
/// Clicks outside pass through to the game/apps behind it.
static PANEL_HIT_RECTS: Mutex<Vec<(i32, i32, u32, u32)>> = Mutex::new(Vec::new());
static CACHED_OVERLAY_ORIGIN: Mutex<Option<(i32, i32)>> = Mutex::new(None);
static OVERLAY_VISIBLE: AtomicBool = AtomicBool::new(false);
static FORCE_RESYNC_HIT_TEST: AtomicBool = AtomicBool::new(false);
static FORCE_RESYNC_FOCUS: AtomicBool = AtomicBool::new(false);
static PANEL_HIDDEN_BY_FOCUS: AtomicBool = AtomicBool::new(false);
static HIT_TEST_STARTED: AtomicBool = AtomicBool::new(false);
static FOCUS_TRACKER_STARTED: AtomicBool = AtomicBool::new(false);
/// macOS: whether TFT/League has been seen running since the overlay was last shown.
/// Distinguishes "preview without TFT" (keep overlay visible) from "TFT just closed"
/// (keep overlay hidden instead of resurrecting it over other apps).
#[cfg(target_os = "macos")]
static TFT_SEEN_SINCE_SHOW: AtomicBool = AtomicBool::new(false);

/// Cache the overlay window's logical origin so the 20Hz hit-test loop
/// avoids querying `window.outer_position()` on the main thread every 50ms.
pub fn set_cached_overlay_origin(x: i32, y: i32) {
    if let Ok(mut guard) = CACHED_OVERLAY_ORIGIN.lock() {
        *guard = Some((x, y));
    }
}

/// Mark overlay visibility so background hit-test & focus threads idle at 0% CPU when hidden.
pub fn set_overlay_visible(visible: bool) {
    OVERLAY_VISIBLE.store(visible, Ordering::SeqCst);
    PANEL_HIDDEN_BY_FOCUS.store(false, Ordering::SeqCst);
    if visible {
        #[cfg(target_os = "macos")]
        TFT_SEEN_SINCE_SHOW.store(false, Ordering::SeqCst);
        FORCE_RESYNC_HIT_TEST.store(true, Ordering::SeqCst);
        FORCE_RESYNC_FOCUS.store(true, Ordering::SeqCst);
    }
}

/// Dynamically registered `NSPanel` subclass whose `canBecomeKeyWindow` returns `YES`
/// even when the window is borderless (`decorations: false`).
/// Raw `NSPanel` returns `NO` for borderless windows, which prevented `<input>` search
/// fields inside overlay drawers from receiving keyboard input.
#[cfg(target_os = "macos")]
fn hexforge_panel_class() -> &'static objc2::runtime::AnyClass {
    use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
    use objc2::{sel, ClassType};
    use objc2_app_kit::NSPanel;
    use std::sync::OnceLock;

    static CLS: OnceLock<&'static AnyClass> = OnceLock::new();
    CLS.get_or_init(|| {
        if let Some(existing) = AnyClass::get(c"HexForgeOverlayPanel") {
            return existing;
        }
        let mut builder = ClassBuilder::new(c"HexForgeOverlayPanel", NSPanel::class())
            .expect("register HexForgeOverlayPanel subclass");
        unsafe extern "C-unwind" fn can_become_key(_this: *mut AnyObject, _cmd: Sel) -> Bool {
            Bool::YES
        }
        unsafe extern "C-unwind" fn can_become_main(_this: *mut AnyObject, _cmd: Sel) -> Bool {
            Bool::NO
        }
        unsafe {
            builder.add_method(
                sel!(canBecomeKeyWindow),
                can_become_key as unsafe extern "C-unwind" fn(*mut AnyObject, Sel) -> Bool,
            );
            builder.add_method(
                sel!(canBecomeMainWindow),
                can_become_main as unsafe extern "C-unwind" fn(*mut AnyObject, Sel) -> Bool,
            );
        }
        builder.register()
    })
}

/// Configure the overlay window on macOS as a non-activating floating NSPanel
/// so it floats reliably above native macOS Fullscreen Spaces (including
/// standalone Teamfight Tactics `TFTClient-Mac-Shipping`) without stealing focus.
#[cfg(target_os = "macos")]
pub fn configure_macos_overlay_window(window: &tauri::WebviewWindow) {
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        use objc2_app_kit::{NSPanel, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask};

        let Ok(ns_win_ptr) = win_clone.ns_window() else {
            hlog!("macOS overlay config — failed to obtain NSWindow pointer");
            return;
        };
        unsafe {
            // Convert Tauri's NSWindow into our HexForgeOverlayPanel (NSPanel subclass)
            // so macOS WindowServer floats it above native Fullscreen Spaces AND allows
            // borderless `<input>` fields to become key window when drawers are open.
            let panel_cls = hexforge_panel_class() as *const objc2::runtime::AnyClass;
            objc2::ffi::object_setClass(ns_win_ptr as *mut objc2::runtime::AnyObject, panel_cls);

            let panel = &*(ns_win_ptr as *const NSPanel);
            let ns_window = &*(ns_win_ptr as *const NSWindow);

            let mask = ns_window.styleMask();
            ns_window.setStyleMask(mask | NSWindowStyleMask::NonactivatingPanel);

            // NSScreenSaverWindowLevel (1000) floats above Fullscreen Spaces
            ns_window.setLevel(1000);
            ns_window.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::FullScreenAuxiliary
                    | NSWindowCollectionBehavior::Stationary
                    | NSWindowCollectionBehavior::IgnoresCycle,
            );
            panel.setFloatingPanel(true);
            panel.setBecomesKeyOnlyIfNeeded(true);
            ns_window.setHidesOnDeactivate(false);
            ns_window.setCanHide(false);
            ns_window.setHasShadow(false);
            // Re-order window so WindowServer immediately re-evaluates Space membership
            // under Accessory activation policy + FullScreenAuxiliary.
            ns_window.orderOut(None);
            if OVERLAY_VISIBLE.load(Ordering::SeqCst)
                && !PANEL_HIDDEN_BY_FOCUS.load(Ordering::SeqCst)
            {
                ns_window.orderFrontRegardless();
            }
        }
        hlog!("macOS overlay configured as HexForgeOverlayPanel (level=1000, FullScreenAuxiliary, canBecomeKey=YES)");
    });
}

#[cfg(not(target_os = "macos"))]
pub fn configure_macos_overlay_window(_window: &tauri::WebviewWindow) {}

#[cfg(target_os = "macos")]
pub fn order_out_overlay(window: &tauri::WebviewWindow) {
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        use objc2::ClassType;
        use objc2_app_kit::{NSPanel, NSWindow};
        use objc2_foundation::NSObjectProtocol;
        if let Ok(ns_win_ptr) = win_clone.ns_window() {
            unsafe {
                let ns_window = &*(ns_win_ptr as *const NSWindow);
                if ns_window.isKindOfClass(NSPanel::class()) {
                    let panel = &*(ns_win_ptr as *const NSPanel);
                    panel.setBecomesKeyOnlyIfNeeded(true);
                    ns_window.resignKeyWindow();
                }
                ns_window.orderOut(None);
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn order_out_overlay(window: &tauri::WebviewWindow) {
    let _ = window.hide();
}

/// Bring the overlay panel to the front of the active Space (including macOS Fullscreen)
/// without stealing focus from TFT.
#[cfg(target_os = "macos")]
pub fn order_front_overlay(window: &tauri::WebviewWindow) {
    if !OVERLAY_VISIBLE.load(Ordering::SeqCst) || PANEL_HIDDEN_BY_FOCUS.load(Ordering::SeqCst) {
        return;
    }
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        use objc2_app_kit::NSWindow;
        if !OVERLAY_VISIBLE.load(Ordering::SeqCst) || PANEL_HIDDEN_BY_FOCUS.load(Ordering::SeqCst) {
            return;
        }
        if let Ok(ns_win_ptr) = win_clone.ns_window() {
            unsafe {
                let ns_window = &*(ns_win_ptr as *const NSWindow);
                ns_window.setLevel(1000);
                ns_window.orderFrontRegardless();
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn order_front_overlay(_window: &tauri::WebviewWindow) {}

/// Toggle keyboard key-window focus on the macOS overlay NSPanel so HTML `<input>`
/// search fields inside Comps/Items drawers accept typing without leaving TFT Fullscreen,
/// and return keyboard focus to TFT immediately when the drawer closes.
#[cfg(target_os = "macos")]
pub fn set_overlay_key_focus(window: &tauri::WebviewWindow, interactive: bool) {
    if !OVERLAY_VISIBLE.load(Ordering::SeqCst) || PANEL_HIDDEN_BY_FOCUS.load(Ordering::SeqCst) {
        return;
    }
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        use objc2::ClassType;
        use objc2_app_kit::{NSPanel, NSWindow};
        use objc2_foundation::NSObjectProtocol;
        if !OVERLAY_VISIBLE.load(Ordering::SeqCst) || PANEL_HIDDEN_BY_FOCUS.load(Ordering::SeqCst) {
            return;
        }
        if let Ok(ns_win_ptr) = win_clone.ns_window() {
            unsafe {
                let ns_window = &*(ns_win_ptr as *const NSWindow);
                if !ns_window.isKindOfClass(NSPanel::class()) {
                    return;
                }
                let panel = &*(ns_win_ptr as *const NSPanel);
                if interactive {
                    panel.setBecomesKeyOnlyIfNeeded(false);
                    ns_window.makeKeyAndOrderFront(None);
                } else {
                    panel.setBecomesKeyOnlyIfNeeded(true);
                    ns_window.resignKeyWindow();
                    ns_window.orderFrontRegardless();
                }
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn set_overlay_key_focus(_window: &tauri::WebviewWindow, _interactive: bool) {}

/// Start a hit-test polling loop on a spawned thread.
/// Checks cursor position every ~50ms (20 Hz) when overlay is visible,
/// and idles at 500ms when overlay is hidden.
pub fn spawn_hit_test_loop(window: tauri::WebviewWindow) {
    if HIT_TEST_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let mut last_ignore = true;
        let active_interval = Duration::from_millis(50);
        let idle_interval = Duration::from_millis(500);
        let mut cached_scale = window.scale_factor().unwrap_or(1.0);
        let mut tick: u32 = 0;

        #[cfg(target_os = "macos")]
        let cg_source = core_graphics::event_source::CGEventSource::new(
            core_graphics::event_source::CGEventSourceStateID::CombinedSessionState,
        )
        .ok();

        loop {
            if !OVERLAY_VISIBLE.load(Ordering::Relaxed)
                || PANEL_HIDDEN_BY_FOCUS.load(Ordering::Relaxed)
            {
                last_ignore = true;
                std::thread::sleep(idle_interval);
                continue;
            }

            tick = tick.wrapping_add(1);
            if tick % 40 == 0 {
                cached_scale = window.scale_factor().unwrap_or(cached_scale);
                if let Ok(p) = window.outer_position() {
                    #[cfg(target_os = "macos")]
                    set_cached_overlay_origin(
                        (p.x as f64 / cached_scale) as i32,
                        (p.y as f64 / cached_scale) as i32,
                    );
                    #[cfg(not(target_os = "macos"))]
                    set_cached_overlay_origin(p.x, p.y);
                }
            }

            // Get cursor position in logical screen points on macOS (physical on Windows)
            #[cfg(target_os = "macos")]
            let cursor = cg_source
                .as_ref()
                .and_then(|src| get_cursor_pos_macos(src));
            #[cfg(not(target_os = "macos"))]
            let cursor = get_cursor_pos(cached_scale);

            let cursor = match cursor {
                Some(p) => p,
                None => {
                    std::thread::sleep(active_interval);
                    continue;
                }
            };

            // Use cached overlay origin (refreshed on snap + every ~2s) to avoid 20Hz main-thread queries
            let win_pos = match CACHED_OVERLAY_ORIGIN.lock().ok().and_then(|g| *g) {
                Some(pos) => pos,
                None => match window.outer_position().ok() {
                    Some(p) => {
                        #[cfg(target_os = "macos")]
                        let pos = ((p.x as f64 / cached_scale) as i32, (p.y as f64 / cached_scale) as i32);
                        #[cfg(not(target_os = "macos"))]
                        let pos = (p.x, p.y);
                        set_cached_overlay_origin(pos.0, pos.1);
                        pos
                    }
                    None => {
                        std::thread::sleep(active_interval);
                        continue;
                    }
                },
            };

            // Check if cursor is inside any interactive panel hit rect (logical CSS pixels) without cloning Vec
            #[cfg(target_os = "macos")]
            let (rel_x, rel_y) = (cursor.0 - win_pos.0, cursor.1 - win_pos.1);
            #[cfg(not(target_os = "macos"))]
            let (rel_x, rel_y) = (
                ((cursor.0 - win_pos.0) as f64 / cached_scale) as i32,
                ((cursor.1 - win_pos.1) as f64 / cached_scale) as i32,
            );

            let over_panel = {
                let guard = PANEL_HIT_RECTS.lock().unwrap_or_else(|e| e.into_inner());
                if guard.is_empty() {
                    rel_x >= 0 && rel_x < 380 && rel_y >= 0 && rel_y < 56
                } else {
                    guard.iter().any(|&(px, py, pw, ph)| {
                        rel_x >= px
                            && rel_x < px + pw as i32
                            && rel_y >= py
                            && rel_y < py + ph as i32
                    })
                }
            };

            // Toggle passthrough based on cursor position (always re-sync right after show_overlay)
            let should_ignore = !over_panel;
            let force_resync = FORCE_RESYNC_HIT_TEST.swap(false, Ordering::SeqCst);
            if force_resync || should_ignore != last_ignore {
                let _ = window.set_ignore_cursor_events(should_ignore);
                last_ignore = should_ignore;
            }

            std::thread::sleep(active_interval);
        }
    });
}

/// Update a single hit-test rectangle origin and dimensions.
/// Called from frontend when panel size or dragged pill bar position changes.
#[allow(dead_code)]
pub fn set_panel_rect(x: i32, y: i32, width: u32, height: u32) {
    set_panel_rects(vec![(x, y, width, height)]);
}

/// Update all interactive hit-test rectangles (pill bar + any open drawers).
/// Clicks outside all rects pass through to the game/apps behind the overlay.
pub fn set_panel_rects(rects: Vec<(i32, i32, u32, u32)>) {
    let clamped: Vec<(i32, i32, u32, u32)> = rects
        .into_iter()
        .take(32)
        .map(|(x, y, w, h)| {
            (
                x.clamp(0, 8000),
                y.clamp(0, 8000),
                w.clamp(16, 8000),
                h.clamp(16, 8000),
            )
        })
        .collect();
    let mut guard = PANEL_HIT_RECTS.lock().unwrap_or_else(|e| e.into_inner());
    *guard = clamped;
}

// ── Platform cursor helpers ──────────────────────────────

#[cfg(target_os = "windows")]
fn get_cursor_pos(_scale: f64) -> Option<(i32, i32)> {
    unsafe {
        let mut pt = windows::Win32::Foundation::POINT::default();
        if windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut pt).is_ok() {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }
}

#[cfg(target_os = "macos")]
fn get_cursor_pos_macos(
    source: &core_graphics::event_source::CGEventSource,
) -> Option<(i32, i32)> {
    use core_graphics::event::CGEvent;
    let event = CGEvent::new(source.clone()).ok()?;
    let pt = event.location();
    Some((pt.x as i32, pt.y as i32))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn get_cursor_pos(_scale: f64) -> Option<(i32, i32)> {
    None
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSourceButtonState(state_id: i32, button: u32) -> bool;
    fn CGEventSourceSecondsSinceLastEventType(state_id: i32, event_type: u32) -> f64;
}

/// Left mouse button state: `(pressed now, seconds since the last left-button press)`.
/// The second value lets a poller catch a click shorter than its polling interval
/// (macOS only; `None` elsewhere).
pub fn left_mouse_state() -> (bool, Option<f64>) {
    #[cfg(target_os = "macos")]
    {
        // kCGEventSourceStateCombinedSessionState = 0, kCGMouseButtonLeft = 0, kCGEventLeftMouseDown = 1
        unsafe {
            let pressed = CGEventSourceButtonState(0, 0);
            let secs = CGEventSourceSecondsSinceLastEventType(0, 1);
            (pressed, if secs.is_finite() && secs >= 0.0 { Some(secs) } else { None })
        }
    }
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
        let state = unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } as u16;
        (state & 0x8000 != 0, None)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        (false, None)
    }
}

/// Public one-shot cursor position in screen coordinates (logical points on macOS, physical px on Windows).
pub fn get_cursor_screen_pos() -> Option<(i32, i32)> {
    #[cfg(target_os = "macos")]
    {
        let src = core_graphics::event_source::CGEventSource::new(
            core_graphics::event_source::CGEventSourceStateID::CombinedSessionState,
        )
        .ok()?;
        get_cursor_pos_macos(&src)
    }
    #[cfg(target_os = "windows")]
    {
        get_cursor_pos(1.0)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        None
    }
}

// ── Focus-aware overlay passthrough ──────────────────────
//
// When the user alt-tabs away from TFT, the overlay should pass
// all clicks through so they can interact with dashboard/browser/etc.
// When the user focuses TFT again, the overlay should capture widget
// clicks. This polls active window every 500ms.

/// Spawn a thread that tracks which window has OS focus and toggles
/// overlay passthrough accordingly. Same pattern as LoLProxChat's
/// active-window detection.
pub fn spawn_focus_tracker(overlay: tauri::WebviewWindow) {
    if FOCUS_TRACKER_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let mut last_visible_for_focus = true;
        loop {
            if !OVERLAY_VISIBLE.load(Ordering::Relaxed) {
                last_visible_for_focus = true;
                std::thread::sleep(Duration::from_millis(500));
                continue;
            }
            let tft_running = crate::process_watcher::is_tft_process_running();
            // Only hide on focus loss when TFT is actually running (so previewing without TFT still works),
            // and whenever TFT is running, show overlay ONLY while TFT (or HexForge overlay) is focused
            // AND on macOS, TFT's window is actually visible on the current Space.
            #[cfg(target_os = "macos")]
            if tft_running {
                TFT_SEEN_SINCE_SHOW.store(true, Ordering::SeqCst);
            }
            let should_show = if !tft_running {
                // macOS: once TFT was running and then closed, keep the overlay hidden
                // (the frontend already hid it on tft-detached) until TFT relaunches or
                // the user explicitly re-launches the overlay. Preview without TFT stays visible.
                #[cfg(target_os = "macos")]
                {
                    !TFT_SEEN_SINCE_SHOW.load(Ordering::SeqCst)
                }
                #[cfg(not(target_os = "macos"))]
                {
                    true
                }
            } else {
                #[cfg(target_os = "macos")]
                {
                    crate::process_watcher::is_force_attach_enabled()
                        || (is_league_window_focused()
                            && crate::process_watcher::is_active_tft_window_on_screen())
                }
                #[cfg(not(target_os = "macos"))]
                {
                    is_league_window_focused()
                }
            };
            let force_sync = FORCE_RESYNC_FOCUS.swap(false, Ordering::SeqCst);
            if force_sync || should_show != last_visible_for_focus {
                if !should_show {
                    hlog!("Focus tracker — non-TFT app/space focused, hiding overlay");
                    PANEL_HIDDEN_BY_FOCUS.store(true, Ordering::SeqCst);
                    let _ = overlay.set_ignore_cursor_events(true);
                    order_out_overlay(&overlay);
                } else {
                    hlog!("Focus tracker — TFT focused, showing overlay");
                    PANEL_HIDDEN_BY_FOCUS.store(false, Ordering::SeqCst);
                    FORCE_RESYNC_HIT_TEST.store(true, Ordering::SeqCst);
                    order_front_overlay(&overlay);
                }
                last_visible_for_focus = should_show;
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    });
}

/// Check if the currently focused window is the League of Legends game.
#[cfg(target_os = "windows")]
fn is_foreground_matching(include_hexforge: bool) -> bool {
    unsafe {
        let hwnd = windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow();
        if hwnd.is_invalid() {
            return false;
        }
        // Get window title
        let mut buf = [0u16; 256];
        let len = windows::Win32::UI::WindowsAndMessaging::GetWindowTextW(
            hwnd,
            &mut buf,
        );
        if len == 0 {
            return false;
        }
        let title = String::from_utf16_lossy(&buf[..len as usize]);

        // Check window class as well for robustness (same as LoLProxChat)
        let mut class_buf = [0u16; 256];
        let class_len = windows::Win32::UI::WindowsAndMessaging::GetClassNameW(
            hwnd,
            &mut class_buf,
        );
        let class_name = if class_len > 0 {
            String::from_utf16_lossy(&class_buf[..class_len as usize])
        } else {
            String::new()
        };

        // Match on Riot window class or exact game/overlay titles (avoid matching browser tabs with "TFT" in title)
        class_name == "RiotWindowClass"
            || class_name == "RCLIENT"
            || title == "League of Legends (TM) Client"
            || title == "Teamfight Tactics"
            || (include_hexforge && title == "HexForge Companion")
    }
}

#[cfg(target_os = "windows")]
pub fn is_league_window_focused() -> bool {
    is_foreground_matching(true)
}

#[cfg(target_os = "windows")]
pub fn is_tft_game_focused() -> bool {
    is_foreground_matching(false)
}

#[cfg(target_os = "macos")]
fn is_frontmost_matching(include_hexforge: bool) -> bool {
    use objc2::rc::autoreleasepool;
    use objc2_app_kit::NSWorkspace;

    autoreleasepool(|_| {
        let workspace = NSWorkspace::sharedWorkspace();
        let Some(app) = workspace.frontmostApplication() else {
            return false;
        };
        if let Some(bundle) = app.bundleIdentifier() {
            let id = bundle.to_string().to_ascii_lowercase();
            if id.contains("com.riotgames.league") {
                return true;
            }
            if include_hexforge && id.contains("com.hexforge.companion") {
                return true;
            }
        }
        if let Some(name) = app.localizedName() {
            let n = name.to_string();
            let lower = n.to_ascii_lowercase();
            if lower.contains("league of legends")
                || lower.contains("leagueoflegends")
                || lower.contains("leagueclientux")
                || lower.contains("teamfight tactics")
                || lower.contains("tftclient")
                || n.contains("Đấu Trường Chân Lý")
            {
                return true;
            }
        }
        false
    })
}

#[cfg(target_os = "macos")]
pub fn is_league_window_focused() -> bool {
    is_frontmost_matching(true)
}

/// Strict check that the TFT/League game itself (not HexForge Dashboard/Overlay) has OS focus.
#[cfg(target_os = "macos")]
pub fn is_tft_game_focused() -> bool {
    is_frontmost_matching(false)
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn is_league_window_focused() -> bool {
    false
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn is_tft_game_focused() -> bool {
    false
}