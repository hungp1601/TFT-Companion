use crate::hlog;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

static ATTACHED: AtomicBool = AtomicBool::new(false);

pub fn is_attached() -> bool {
    ATTACHED.load(Ordering::Acquire)
}

static FORCE_ATTACH_ENV: OnceLock<bool> = OnceLock::new();

pub fn is_force_attach_enabled() -> bool {
    *FORCE_ATTACH_ENV.get_or_init(|| {
        std::env::var("TFT_FORCE_ATTACH")
            .map(|v| v == "1" || v == "true")
            .unwrap_or(false)
    })
}

#[cfg(not(target_os = "macos"))]
static PROC_SYS: OnceLock<Mutex<(sysinfo::System, Option<(Instant, bool)>)>> = OnceLock::new();

#[cfg(target_os = "macos")]
static MACOS_ROLES_CACHE: Mutex<Option<(Instant, std::collections::HashMap<i32, (bool, bool)>)>> =
    Mutex::new(None);

#[cfg(target_os = "macos")]
static MACOS_RECT_CACHE: Mutex<[Option<(Instant, bool, bool, Option<TftWindowRect>)>; 4]> =
    Mutex::new([None, None, None, None]);

/// Whether the TFT game process/window is currently detected.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub enum TftState {
    Detached,
    Attached { x: i32, y: i32, width: i32, height: i32 },
}

#[derive(Debug, Clone, Serialize)]
pub struct TftStatePayload {
    pub state: TftState,
}

#[derive(Debug, Clone, Serialize)]
pub struct ClearPuuidPayload {
    pub reason: &'static str,
}

/// Check if a TFT/League process is running on this platform.
/// Returns `true` if any matching process is found.
pub fn is_tft_process_running() -> bool {
    #[cfg(target_os = "macos")]
    {
        // Allow env override for testing overlay without running League
        if is_force_attach_enabled() {
            return true;
        }
        // Fast GUI app check via cached NSWorkspace snapshot (avoids repeated IPC across threads)
        !macos_riot_pid_roles().is_empty()
    }

    #[cfg(not(target_os = "macos"))]
    {
        use std::ffi::OsStr;
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
        let cache = PROC_SYS.get_or_init(|| Mutex::new((System::new(), None)));
        let Ok(mut guard) = cache.lock() else {
            return false;
        };
        if let Some((ts, cached)) = guard.1 {
            if ts.elapsed() < Duration::from_millis(800) {
                return cached;
            }
        }
        guard
            .0
            .refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        let found = guard
            .0
            .processes_by_name(OsStr::new("League of Legends.exe"))
            .next()
            .is_some();
        guard.1 = Some((Instant::now(), found));
        found
    }
}

/// Window geometry + optional native window ID (CGWindowID on macOS).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TftWindowRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub window_id: Option<u32>,
}

/// Check whether TFT's game window is currently visible on-screen on ANY monitor
/// (true even on dual-monitor setups when the user clicks Chrome/IDE on the other monitor;
/// false when TFT is minimized or hidden on another Space).
#[allow(dead_code)]
pub fn is_tft_window_on_screen() -> bool {
    #[cfg(target_os = "macos")]
    {
        return get_macos_tft_window_rect_with_options(true, false).is_some();
    }
    #[cfg(not(target_os = "macos"))]
    {
        get_tft_window_rect().is_some()
    }
}

/// Check whether an active **in-game** TFT window (excluding LeagueClientUx lobby)
/// is currently visible on-screen. Used by background OCR auto-scanner so it stays
/// at 0% CPU while the user is in the League lobby.
pub fn is_tft_game_window_on_screen() -> bool {
    #[cfg(target_os = "macos")]
    {
        return get_macos_tft_window_rect_with_options(true, true).is_some();
    }
    #[cfg(not(target_os = "macos"))]
    {
        is_tft_window_on_screen()
    }
}

/// Query current TFT game window geometry (and window ID on macOS).
pub fn get_tft_window_rect() -> Option<TftWindowRect> {
    #[cfg(target_os = "macos")]
    {
        if let Some(rect) = get_macos_tft_window_rect_with_options(false, false) {
            return Some(rect);
        }
    }
    get_tft_geometry().map(|(x, y, width, height)| TftWindowRect {
        x,
        y,
        width,
        height,
        window_id: None,
    })
}

/// Return the native window ID of the active TFT *in-game* window (excluding the LeagueClientUx lobby).
/// Returns `Some(window_id)` only while a match is actually in progress, or `None` in lobby / when closed.
pub fn get_tft_game_window_id() -> Option<u32> {
    #[cfg(target_os = "macos")]
    {
        return get_macos_tft_game_window_only().and_then(|r| r.window_id);
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

// ── Windows window geometry ──────────────────────────────

#[cfg(target_os = "windows")]
fn get_tft_geometry() -> Option<(i32, i32, i32, i32)> {
    windows_geometry(false)
}

#[cfg(target_os = "windows")]
fn windows_geometry(game_only: bool) -> Option<(i32, i32, i32, i32)> {
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetWindowRect, IsWindowVisible, IsIconic,
    };
    use windows::core::PCWSTR;

    unsafe {
        // Primary: RiotWindowClass (TFT in-game)
        let class_name: Vec<u16> = "RiotWindowClass\0".encode_utf16().collect();
        let hwnd = FindWindowW(PCWSTR(class_name.as_ptr()), PCWSTR(std::ptr::null()));
        if let Ok(w) = hwnd {
            if IsWindowVisible(w).as_bool() && !IsIconic(w).as_bool() {
                let mut rect = windows::Win32::Foundation::RECT::default();
                if GetWindowRect(w, &mut rect).is_ok() {
                    return Some((
                        rect.left, rect.top,
                        rect.right - rect.left, rect.bottom - rect.top,
                    ));
                }
            }
        }

        if game_only { return None; }

        // Fallback: RCLIENT (Riot Client lobby)
        let class_name2: Vec<u16> = "RCLIENT\0".encode_utf16().collect();
        let hwnd2 = FindWindowW(PCWSTR(class_name2.as_ptr()), PCWSTR(std::ptr::null()));
        if let Ok(w) = hwnd2 {
            if IsWindowVisible(w).as_bool() && !IsIconic(w).as_bool() {
                let mut rect = windows::Win32::Foundation::RECT::default();
                if GetWindowRect(w, &mut rect).is_ok() {
                    return Some((
                        rect.left, rect.top,
                        rect.right - rect.left, rect.bottom - rect.top,
                    ));
                }
            }
        }

        None
    }
}

// ── macOS CoreGraphics window geometry ───────────────────

#[cfg(target_os = "macos")]
fn get_macos_tft_window_rect() -> Option<TftWindowRect> {
    get_macos_tft_window_rect_with_options(false, false)
}

#[cfg(target_os = "macos")]
fn get_macos_tft_game_window_only() -> Option<TftWindowRect> {
    get_macos_tft_window_rect_with_options(false, true)
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn classify_macos_app(bundle_id: &str, app_name: &str) -> (bool, bool) {
    let b = bundle_id.to_ascii_lowercase();
    let n = app_name.to_ascii_lowercase();
    if n.contains("helper") || n.contains("crash") || b.contains("helper") || b.contains("crash") {
        return (false, false);
    }
    let is_lobby = n.contains("leagueclient") || b.contains("leagueclient");
    let is_game = !is_lobby
        && (b.contains("com.riotgames.league")
            || n == "league of legends"
            || n == "leagueoflegends"
            || n == "teamfight tactics"
            || n.contains("tftclient")
            || app_name.contains("Đấu Trường Chân Lý"));
    (is_game, is_lobby)
}

#[cfg(target_os = "macos")]
fn macos_riot_pid_roles() -> std::collections::HashMap<i32, (bool, bool)> {
    if let Ok(guard) = MACOS_ROLES_CACHE.lock() {
        if let Some((ts, ref cached)) = *guard {
            if ts.elapsed() < Duration::from_millis(600) {
                return cached.clone();
            }
        }
    }

    use objc2::rc::autoreleasepool;
    use objc2_app_kit::NSWorkspace;
    let mut roles = std::collections::HashMap::new();
    let mut standalone = false;
    autoreleasepool(|_| {
        let workspace = NSWorkspace::sharedWorkspace();
        let apps = workspace.runningApplications();
        for app in apps.iter() {
            let bundle = app
                .bundleIdentifier()
                .map(|s| s.to_string())
                .unwrap_or_default();
            let name = app
                .localizedName()
                .map(|s| s.to_string())
                .unwrap_or_default();
            let (is_game, is_lobby) = classify_macos_app(&bundle, &name);
            if is_game && is_standalone_tft_app(&bundle, &name) {
                standalone = true;
            }
            if is_game || is_lobby {
                roles.insert(app.processIdentifier(), (is_game, is_lobby));
            }
        }
    });

    if let Ok(mut guard) = MACOS_ROLES_CACHE.lock() {
        *guard = Some((Instant::now(), roles.clone()));
    }
    MACOS_STANDALONE_RUNNING.store(standalone, std::sync::atomic::Ordering::Relaxed);
    roles
}

#[cfg(target_os = "macos")]
static MACOS_STANDALONE_RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The standalone Teamfight Tactics app (not League's game client). It keeps one window from
/// lobby to match and back, so "game window open" does not mean "in a match" there.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn is_standalone_tft_app(bundle_id: &str, app_name: &str) -> bool {
    let b = bundle_id.to_ascii_lowercase();
    let n = app_name.to_ascii_lowercase();
    b == "com.riotgames.league.teamfighttactics" || n.contains("tftclient") || n == "teamfight tactics"
}

/// Whether the standalone TFT app is running (refreshed with the 600ms app-role cache).
pub fn is_standalone_tft_running() -> bool {
    #[cfg(target_os = "macos")]
    {
        let _ = macos_riot_pid_roles();
        MACOS_STANDALONE_RUNNING.load(std::sync::atomic::Ordering::Relaxed)
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

#[cfg(any(target_os = "macos", test))]
fn classify_macos_window(owner: &str, title: &str) -> (bool, bool) {
    let owner_lower = owner.to_ascii_lowercase();
    if owner_lower.contains("helper") || owner_lower.contains("crash") {
        return (false, false);
    }
    let is_lobby_owner = owner_lower.contains("leagueclient");
    let is_riot_game_owner = !is_lobby_owner
        && (owner_lower == "league of legends"
            || owner_lower == "leagueoflegends"
            || owner_lower == "teamfight tactics"
            || owner_lower.contains("tftclient")
            || owner.contains("Đấu Trường Chân Lý"));
    let is_game = is_riot_game_owner
        || (!is_lobby_owner && title == "League of Legends (TM) Client");
    let is_lobby = is_lobby_owner;
    (is_game, is_lobby)
}

#[cfg(target_os = "macos")]
fn get_macos_tft_window_rect_with_options(on_screen_only: bool, game_only: bool) -> Option<TftWindowRect> {
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::CFDictionaryRef;
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use core_graphics::display::CGWindowListCopyWindowInfo;
    use core_graphics::geometry::CGRect;
    use core_graphics::window::{
        kCGNullWindowID, kCGWindowListExcludeDesktopElements, kCGWindowListOptionAll,
        kCGWindowListOptionOnScreenOnly,
    };

    // Allow manual override for calibration / testing
    if let (Ok(x), Ok(y), Ok(w), Ok(h)) = (
        std::env::var("TFT_X"),
        std::env::var("TFT_Y"),
        std::env::var("TFT_W"),
        std::env::var("TFT_H"),
    ) {
        return Some(TftWindowRect {
            x: x.parse().unwrap_or(0),
            y: y.parse().unwrap_or(0),
            width: w.parse().unwrap_or(1920),
            height: h.parse().unwrap_or(1080),
            window_id: None,
        });
    }

    let cache_idx = ((on_screen_only as usize) << 1) | (game_only as usize);
    if let Ok(guard) = MACOS_RECT_CACHE.lock() {
        if let Some((ts, _, _, cached)) = guard[cache_idx] {
            // Keep the overlay's on-screen check fresh across minimize and Space changes.
            let ttl_ms = if on_screen_only || cached.is_none() { 250 } else { 700 };
            if ts.elapsed() < Duration::from_millis(ttl_ms) {
                return cached;
            }
        }
    }

    extern "C" {
        fn CGRectMakeWithDictionaryRepresentation(
            dict: CFDictionaryRef,
            rect: *mut CGRect,
        ) -> bool;
    }

    let pid_roles = macos_riot_pid_roles();

    // Try on-screen windows first; if TFT is in a Fullscreen Space on another Space/monitor
    // fall back to all windows so a Space change does not look like game exit.
    // Crucially, an on-screen Lobby window must NOT short-circuit an off-screen Game window.
    let option_passes: &[u32] = if on_screen_only {
        &[kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements]
    } else {
        &[
            kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
            kCGWindowListOptionAll | kCGWindowListExcludeDesktopElements,
        ]
    };

    let mut fallback_lobby: Option<(TftWindowRect, i64)> = None;

    for &options in option_passes {
        unsafe {
            let list_ref = CGWindowListCopyWindowInfo(options, kCGNullWindowID);
            if list_ref.is_null() {
                continue;
            }
            let array: core_foundation::array::CFArray<CFType> =
                core_foundation::array::CFArray::wrap_under_create_rule(list_ref);

            let key_owner = CFString::new("kCGWindowOwnerName");
            let key_name = CFString::new("kCGWindowName");
            let key_bounds = CFString::new("kCGWindowBounds");
            let key_number = CFString::new("kCGWindowNumber");
            let key_layer = CFString::new("kCGWindowLayer");
            let key_pid = CFString::new("kCGWindowOwnerPID");

            let mut best_game: Option<(TftWindowRect, i64)> = None;
            let mut pass_lobby: Option<(TftWindowRect, i64)> = None;

            for item in array.iter() {
                let dict_ref = item.as_CFTypeRef() as CFDictionaryRef;
                let dict: core_foundation::dictionary::CFDictionary<CFString, CFType> =
                    core_foundation::dictionary::CFDictionary::wrap_under_get_rule(dict_ref);

                // Ignore non-standard window layers (menus, tooltips, floating system surfaces)
                let layer = dict
                    .find(&key_layer)
                    .and_then(|v| v.downcast::<CFNumber>())
                    .and_then(|n| n.to_i64())
                    .unwrap_or(0);
                if layer != 0 {
                    continue;
                }

                let pid = dict
                    .find(&key_pid)
                    .and_then(|v| v.downcast::<CFNumber>())
                    .and_then(|n| n.to_i64())
                    .map(|n| n as i32);

                let (is_game, is_lobby) = if let Some(role) = pid.and_then(|p| pid_roles.get(&p).copied()) {
                    role
                } else {
                    let owner = dict
                        .find(&key_owner)
                        .and_then(|v| v.downcast::<CFString>())
                        .map(|s| s.to_string())
                        .unwrap_or_default();
                    let title = dict
                        .find(&key_name)
                        .and_then(|v| v.downcast::<CFString>())
                        .map(|s| s.to_string())
                        .unwrap_or_default();
                    classify_macos_window(&owner, &title)
                };

                if !is_game && !is_lobby {
                    continue;
                }

                let Some(bounds_val) = dict.find(&key_bounds) else {
                    continue;
                };
                let mut cg_rect = CGRect::default();
                let ok = CGRectMakeWithDictionaryRepresentation(
                    bounds_val.as_CFTypeRef() as CFDictionaryRef,
                    &mut cg_rect,
                );
                if !ok || cg_rect.size.width < 400.0 || cg_rect.size.height < 300.0 {
                    continue;
                }

                let wid = dict
                    .find(&key_number)
                    .and_then(|v| v.downcast::<CFNumber>())
                    .and_then(|n| n.to_i64())
                    .map(|n| n as u32);

                let rect = TftWindowRect {
                    x: cg_rect.origin.x as i32,
                    y: cg_rect.origin.y as i32,
                    width: cg_rect.size.width as i32,
                    height: cg_rect.size.height as i32,
                    window_id: wid,
                };
                let area = (rect.width as i64) * (rect.height as i64);

                if is_game {
                    if best_game.map_or(true, |(_, best_area)| area > best_area) {
                        best_game = Some((rect, area));
                    }
                } else if !game_only {
                    if pass_lobby.map_or(true, |(_, best_area)| area > best_area) {
                        pass_lobby = Some((rect, area));
                    }
                }
            }

            if let Some((rect, _)) = best_game {
                if let Ok(mut guard) = MACOS_RECT_CACHE.lock() {
                    guard[cache_idx] = Some((Instant::now(), on_screen_only, game_only, Some(rect)));
                }
                return Some(rect);
            }
            if fallback_lobby.is_none() {
                fallback_lobby = pass_lobby;
            }
        }
    }
    let result = fallback_lobby.map(|(rect, _)| rect);
    if let Ok(mut guard) = MACOS_RECT_CACHE.lock() {
        guard[cache_idx] = Some((Instant::now(), on_screen_only, game_only, result));
    }
    result
}

#[cfg(target_os = "macos")]
fn get_tft_geometry() -> Option<(i32, i32, i32, i32)> {
    get_macos_tft_window_rect().map(|r| (r.x, r.y, r.width, r.height))
}

// ── Linux / other geometry fallback ──────────────────────

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn get_tft_geometry() -> Option<(i32, i32, i32, i32)> {
    if let (Ok(x), Ok(y), Ok(w), Ok(h)) = (
        std::env::var("TFT_X"),
        std::env::var("TFT_Y"),
        std::env::var("TFT_W"),
        std::env::var("TFT_H"),
    ) {
        return Some((
            x.parse().unwrap_or(0),
            y.parse().unwrap_or(0),
            w.parse().unwrap_or(1920),
            h.parse().unwrap_or(1080),
        ));
    }
    Some((0, 0, 1920, 1080))
}

// ── Watcher thread ───────────────────────────────────────

/// A game on another Space is still attached, but cannot host the HUD there.
/// Never use the lobby fallback used by the manual capture commands.
fn game_window() -> (Option<TftWindowRect>, bool) {
    #[cfg(target_os = "macos")]
    {
        if is_force_attach_enabled() {
            let rect = get_macos_tft_game_window_only().unwrap_or(TftWindowRect {
                x: 0, y: 0, width: 1920, height: 1080, window_id: None,
            });
            return (Some(rect), true);
        }
        if let Some(rect) = get_macos_tft_window_rect_with_options(true, true) {
            return (Some(rect), true);
        }
        (get_macos_tft_game_window_only(), false)
    }
    #[cfg(not(target_os = "macos"))]
    {
        #[cfg(target_os = "windows")]
        let geometry = windows_geometry(true);
        #[cfg(not(target_os = "windows"))]
        let geometry = get_tft_geometry();
        let rect = geometry.map(|(x, y, width, height)| TftWindowRect {
            x, y, width, height, window_id: None,
        });
        (rect, rect.is_some())
    }
}

#[derive(Default)]
struct GameTracker {
    attached: Option<TftWindowRect>,
    pending: Option<TftWindowRect>,
}

impl GameTracker {
    // Debounce mid-animation positions during fullscreen Space changes. The
    // first window and a replacement game window can be used immediately.
    fn update(&mut self, observed: Option<TftWindowRect>) -> bool {
        let observed = observed.filter(|r| r.width >= 400 && r.height >= 300);
        if let (Some(current), Some(next)) = (self.attached, observed) {
            if current.window_id == next.window_id && current != next && self.pending != observed {
                self.pending = observed;
                return false;
            }
        }
        self.pending = None;
        let changed = self.attached != observed;
        self.attached = observed;
        changed
    }
}

pub fn spawn_watcher(app_handle: AppHandle, running: Arc<AtomicBool>) {
    thread::spawn(move || {
        let mut tracker = GameTracker::default();
        let mut detach_since = None;
        let mut first_poll = true;

        while running.load(Ordering::Relaxed) {
            let process_running = is_tft_process_running();
            let (observed, on_screen) = if process_running {
                game_window()
            } else {
                (None, false)
            };
            let changed = tracker.update(observed);
            let rect = tracker.attached;
            if changed || first_poll {
                ATTACHED.store(rect.is_some(), Ordering::Release);
                crate::hotkey::set_game_attached(&app_handle, rect.is_some());
                if let Some(TftWindowRect { x, y, width, height, .. }) = rect {
                    detach_since = None;
                    let payload = TftStatePayload {
                        state: TftState::Attached { x, y, width, height },
                    };
                    let _ = app_handle.emit("tft-attached", payload);
                } else {
                    detach_since = Some(Instant::now());
                    let _ = app_handle.emit("tft-detached", TftStatePayload { state: TftState::Detached });
                }
            }

            // Focus can change without any geometry change. Serialize this with
            // dashboard requests on the UI thread, including on a second match.
            if changed || rect.is_some() {
                let app = app_handle.clone();
                let _ = app_handle.run_on_main_thread(move || {
                    crate::overlay::follow_game(&app, rect, on_screen, changed);
                });
            }
            first_poll = false;
            if detach_since.is_some_and(|since| since.elapsed() >= Duration::from_secs(30)) {
                let _ = app_handle.emit("clear-puuid", ClearPuuidPayload { reason: "TFT closed for 30s" });
                detach_since = None;
            }

            thread::sleep(Duration::from_millis(if process_running { 300 } else { 1000 }));
        }
        hlog!("Watcher stopped");
    });
}

#[cfg(test)]
#[path = "process_watcher_tests.rs"]
mod tests;
