use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicI64, AtomicU32, AtomicU8, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::hlog;

static AUTO_RECORD_ENABLED: AtomicBool = AtomicBool::new(false);
/// 0 = lite (default), 1 = balanced, 2 = high
static RECORD_QUALITY: AtomicU8 = AtomicU8::new(0);
static PREFS_LOADED: OnceLock<()> = OnceLock::new();
static CURRENT_FILE: Mutex<Option<String>> = Mutex::new(None);
static RECORDER_OP_LOCK: Mutex<()> = Mutex::new(());
/// The current recording was started from the overlay button: the auto loop must not stop it
/// just because auto-record is off. It still ends when the match window closes.
static MANUAL_SESSION: AtomicBool = AtomicBool::new(false);
/// Window id of the match the user stopped by hand (0 = none): auto-record leaves that match
/// alone, and resumes with the next match window.
static AUTO_SUPPRESSED_WID: AtomicU32 = AtomicU32::new(0);
/// Window id being recorded (0 = idle), to notice a new match window replacing it.
static RECORDING_WID: AtomicU32 = AtomicU32::new(0);
/// Unix seconds when the current recording started, 0 when idle.
static STARTED_AT: AtomicI64 = AtomicI64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RecorderPrefs {
    enabled: bool,
    quality: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RecordingStatus {
    pub supported: bool,
    pub enabled: bool,
    pub quality: String,
    pub is_recording: bool,
    pub manual: bool,
    pub started_at: Option<i64>,
    pub current_file: Option<String>,
    pub replays_dir: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReplayFile {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
struct SwiftRecorderResult {
    ok: bool,
    error: Option<String>,
}

#[cfg(target_os = "macos")]
extern "C" {
    fn hexforge_start_recording(
        output_path: *const std::os::raw::c_char,
        window_id: u32,
        max_width: i32,
        fps: i32,
        bitrate: i32,
    ) -> *mut std::os::raw::c_char;
    fn hexforge_stop_recording() -> *mut std::os::raw::c_char;
    fn hexforge_is_recording() -> bool;
    fn hexforge_free_string(ptr: *mut std::os::raw::c_char);
}

#[cfg(target_os = "macos")]
unsafe fn take_ffi_result(ptr: *mut std::os::raw::c_char) -> Result<(), String> {
    if ptr.is_null() {
        return Err("Null FFI response".to_string());
    }
    let json_str = std::ffi::CStr::from_ptr(ptr).to_string_lossy().into_owned();
    hexforge_free_string(ptr);
    match serde_json::from_str::<SwiftRecorderResult>(&json_str) {
        Ok(res) if res.ok => Ok(()),
        Ok(res) => Err(res.error.unwrap_or_else(|| "Unknown recorder error".to_string())),
        Err(e) => Err(format!("Invalid recorder JSON: {}", e)),
    }
}

pub fn replays_dir() -> PathBuf {
    let base = dirs::video_dir()
        .or_else(dirs::data_local_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("HexForge Replays")
}

pub fn is_supported() -> bool {
    cfg!(target_os = "macos")
}

pub fn is_recording() -> bool {
    #[cfg(target_os = "macos")]
    unsafe {
        return hexforge_is_recording();
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

fn quality_to_code(q: &str) -> u8 {
    match q.trim().to_ascii_lowercase().as_str() {
        "balanced" => 1,
        "high" => 2,
        _ => 0,
    }
}

fn code_to_quality(code: u8) -> &'static str {
    match code {
        1 => "balanced",
        2 => "high",
        _ => "lite",
    }
}

fn quality_params(code: u8) -> (i32, i32, i32) {
    match code {
        1 => (1280, 24, 1_800_000), // balanced: 720p 24fps
        2 => (1600, 30, 2_800_000), // high:     900p 30fps
        _ => (1280, 15, 1_000_000), // lite (default): 720p 15fps
    }
}

fn prefs_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("HexForge")
        .join("recorder_prefs.json")
}

fn ensure_prefs_loaded() {
    PREFS_LOADED.get_or_init(|| {
        if let Ok(raw) = std::fs::read_to_string(prefs_path()) {
            if let Ok(prefs) = serde_json::from_str::<RecorderPrefs>(&raw) {
                AUTO_RECORD_ENABLED.store(prefs.enabled, Ordering::Relaxed);
                RECORD_QUALITY.store(quality_to_code(&prefs.quality), Ordering::Relaxed);
            }
        }
    });
}

fn save_prefs() {
    let path = prefs_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let prefs = RecorderPrefs {
        enabled: AUTO_RECORD_ENABLED.load(Ordering::Relaxed),
        quality: code_to_quality(RECORD_QUALITY.load(Ordering::Relaxed)).to_string(),
    };
    if let Ok(json) = serde_json::to_string_pretty(&prefs) {
        let _ = std::fs::write(path, json);
    }
}

pub fn get_status() -> RecordingStatus {
    ensure_prefs_loaded();
    let current_file = CURRENT_FILE.lock().ok().and_then(|g| g.clone());
    let recording = is_recording();
    let started_at = STARTED_AT.load(Ordering::Relaxed);
    RecordingStatus {
        supported: is_supported(),
        enabled: AUTO_RECORD_ENABLED.load(Ordering::Relaxed),
        quality: code_to_quality(RECORD_QUALITY.load(Ordering::Relaxed)).to_string(),
        is_recording: recording,
        manual: recording && MANUAL_SESSION.load(Ordering::Relaxed),
        started_at: (recording && started_at > 0).then_some(started_at),
        current_file,
        replays_dir: replays_dir().display().to_string(),
    }
}

pub fn set_auto_record(app: &AppHandle, enabled: bool) -> RecordingStatus {
    ensure_prefs_loaded();
    AUTO_RECORD_ENABLED.store(enabled, Ordering::Relaxed);
    save_prefs();
    hlog!("Auto match recorder {}", if enabled { "enabled" } else { "disabled" });
    if !enabled && is_recording() {
        let _ = stop_recording(Some(app));
    } else {
        let _ = app.emit("match-recording-changed", get_status());
    }
    get_status()
}

pub fn set_quality(app: &AppHandle, quality: &str) -> RecordingStatus {
    ensure_prefs_loaded();
    let code = quality_to_code(quality);
    RECORD_QUALITY.store(code, Ordering::Relaxed);
    save_prefs();
    hlog!("Match recorder quality set to {}", code_to_quality(code));
    let status = get_status();
    let _ = app.emit("match-recording-changed", &status);
    status
}

fn finalize_current_file(app: Option<&AppHandle>) {
    MANUAL_SESSION.store(false, Ordering::Relaxed);
    STARTED_AT.store(0, Ordering::Relaxed);
    RECORDING_WID.store(0, Ordering::Relaxed);
    let finished_path = CURRENT_FILE.lock().ok().and_then(|mut g| g.take());
    if let Some(ref p) = finished_path {
        if let Ok(meta) = std::fs::metadata(p) {
            if meta.len() < 10_000 {
                let _ = std::fs::remove_file(p);
                hlog!("Removed empty replay file (<10KB): {}", p);
            } else {
                hlog!("Match recording saved ({} KB): {}", meta.len() / 1024, p);
            }
        }
    }
    if finished_path.is_some() {
        if let Some(a) = app {
            let _ = a.emit("match-recording-changed", get_status());
        }
    }
}

pub fn start_recording(window_id: u32, app: Option<&AppHandle>) -> Result<String, String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window_id, app);
        return Err("Match recording is currently supported on macOS only".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let _op_guard = RECORDER_OP_LOCK.lock().map_err(|e| e.to_string())?;
        if is_recording() {
            return Err("Recording already in progress".to_string());
        }
        let dir = replays_dir();
        std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create replays dir: {}", e))?;

        let timestamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S");
        let file_path = dir.join(format!("TFT_{}.mp4", timestamp));
        let path_str = file_path.display().to_string();

        let (max_w, fps, bitrate) = quality_params(RECORD_QUALITY.load(Ordering::Relaxed));
        let c_path = std::ffi::CString::new(path_str.as_str())
            .map_err(|e| format!("Invalid path: {}", e))?;
        unsafe {
            take_ffi_result(hexforge_start_recording(c_path.as_ptr(), window_id, max_w, fps, bitrate))?;
        }

        if let Ok(mut g) = CURRENT_FILE.lock() {
            *g = Some(path_str.clone());
        }
        STARTED_AT.store(chrono::Local::now().timestamp(), Ordering::Relaxed);
        RECORDING_WID.store(window_id, Ordering::Relaxed);
        hlog!("Match recording started -> {}", path_str);
        if let Some(a) = app {
            let _ = a.emit("match-recording-changed", get_status());
        }
        Ok(path_str)
    }
}

pub fn stop_recording(app: Option<&AppHandle>) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let _op_guard = RECORDER_OP_LOCK.lock().map_err(|e| e.to_string())?;
        if !is_recording() {
            finalize_current_file(app);
            return Ok(());
        }
        let res = unsafe { take_ffi_result(hexforge_stop_recording()) };
        let had_file = CURRENT_FILE.lock().ok().map(|g| g.is_some()).unwrap_or(false);
        finalize_current_file(app);
        if !had_file {
            if let Some(a) = app {
                let _ = a.emit("match-recording-changed", get_status());
            }
        }
        res
    }
}

/// Start or stop recording from the overlay button.
/// A manual start records the current match even when auto-record is off; a manual stop
/// keeps auto-record from starting again until this match ends.
pub fn toggle_recording(app: &AppHandle) -> Result<RecordingStatus, String> {
    ensure_prefs_loaded();
    if !is_supported() {
        return Err("Match recording is currently supported on macOS only".to_string());
    }
    if is_recording() {
        let wid = RECORDING_WID.load(Ordering::Relaxed);
        let wid = if wid != 0 { wid } else { crate::process_watcher::get_tft_game_window_id().unwrap_or(0) };
        AUTO_SUPPRESSED_WID.store(wid, Ordering::Relaxed);
        stop_recording(Some(app))?;
        hlog!("Match recording stopped from overlay");
        return Ok(get_status());
    }

    let wid = match_window_id().ok_or_else(|| "No TFT match in progress".to_string())?;
    #[cfg(target_os = "macos")]
    if !crate::augment_scanner::check_macos_permissions().screen_recording {
        return Err("Screen Recording permission is required".to_string());
    }
    MANUAL_SESSION.store(true, Ordering::Relaxed);
    if let Err(e) = start_recording(wid, Some(app)) {
        MANUAL_SESSION.store(false, Ordering::Relaxed);
        return Err(e);
    }
    AUTO_SUPPRESSED_WID.store(0, Ordering::Relaxed);
    hlog!("Match recording started from overlay");
    Ok(get_status())
}

pub fn stop_recording_on_exit() {
    if is_recording() {
        let _ = stop_recording(None);
    }
}

pub fn list_replays() -> Vec<ReplayFile> {
    let dir = replays_dir();
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };

    let mut files: Vec<ReplayFile> = entries
        .filter_map(|e| e.ok())
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("mp4") {
                return None;
            }
            let meta = entry.metadata().ok()?;
            if !meta.is_file() {
                return None;
            }
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            Some(ReplayFile {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: path.display().to_string(),
                size_bytes: meta.len(),
                created_at: modified,
            })
        })
        .collect();

    files.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    files
}

pub fn ensure_inside_replays_dir(path: &str) -> Result<PathBuf, String> {
    let dir = replays_dir();
    let canon_dir = std::fs::canonicalize(&dir).map_err(|_| "Replays directory not found".to_string())?;
    let canon_target = std::fs::canonicalize(Path::new(path)).map_err(|_| "File not found".to_string())?;
    if !canon_target.starts_with(&canon_dir) {
        return Err("Invalid replay path".to_string());
    }
    Ok(canon_target)
}

pub fn delete_replay(path: &str) -> Result<(), String> {
    if let Ok(g) = CURRENT_FILE.lock() {
        if g.as_deref() == Some(path) {
            return Err("Cannot delete an active recording".to_string());
        }
    }
    let target = ensure_inside_replays_dir(path)?;
    std::fs::remove_file(&target).map_err(|e| format!("Failed to delete replay: {}", e))?;
    hlog!("Replay deleted from the replay list: {}", target.display());
    Ok(())
}

pub fn open_replay(path: Option<&str>) -> Result<(), String> {
    let target = match path {
        Some(p) if !p.trim().is_empty() => ensure_inside_replays_dir(p)?,
        _ => {
            let dir = replays_dir();
            std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create replays dir: {}", e))?;
            dir
        }
    };

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open: {}", e))?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open: {}", e))?;
    }
    Ok(())
}

/// Polls needed in a row before acting (2 polls x 2s), so a brief window flicker
/// (fullscreen toggle, Space switch) neither starts nor splits a recording.
const STREAK: u8 = 2;

/// Recording starts at the loading screen (the 8 player cards), about 2-4s in, and the file
/// covers the whole match. See `match_window_id` for how the match is detected.
#[derive(Debug, Default)]
struct AutoState {
    start_streak: u8,
    stop_streak: u8,
}

#[derive(Debug, PartialEq)]
enum AutoAction {
    Idle,
    Start(u32),
    Stop,
}

/// One tick of the auto recorder.
/// - `recording`: window id being recorded (`Some(0)` if unknown), `None` when idle.
/// - `game_wid`: the current TFT match window; only queried when the answer matters.
/// - `suppressed`: match window the user stopped by hand (0 = none).
///
/// Ends of a match all look the same from here: surrender, elimination, quitting mid-game or a
/// crash close the game window, and the recording stops 2 polls later. Reconnecting or starting
/// the next match opens a new window, which gets its own file.
fn auto_step(
    st: &mut AutoState,
    enabled: bool,
    manual: bool,
    recording: Option<u32>,
    suppressed: &AtomicU32,
    game_wid: impl FnOnce() -> Option<u32>,
) -> AutoAction {
    // Auto-record off: stop auto recordings now, but let a manual one run to the end of its match.
    if !enabled && !(recording.is_some() && manual) {
        *st = AutoState::default();
        suppressed.store(0, Ordering::Relaxed);
        return if recording.is_some() { AutoAction::Stop } else { AutoAction::Idle };
    }

    let wid = game_wid();
    let held = suppressed.load(Ordering::Relaxed);
    if held != 0 && wid != Some(held) {
        // The match the user stopped by hand is over.
        suppressed.store(0, Ordering::Relaxed);
    }

    match (recording, wid) {
        (None, Some(w)) => {
            st.stop_streak = 0;
            if !enabled || suppressed.load(Ordering::Relaxed) == w {
                st.start_streak = 0;
                return AutoAction::Idle;
            }
            st.start_streak = st.start_streak.saturating_add(1);
            if st.start_streak >= STREAK {
                st.start_streak = 0;
                return AutoAction::Start(w);
            }
            AutoAction::Idle
        }
        (None, None) => {
            *st = AutoState::default();
            AutoAction::Idle
        }
        (Some(rec), Some(w)) if rec == 0 || rec == w => {
            *st = AutoState::default();
            AutoAction::Idle
        }
        // Window gone (match over), or a new match window replaced the recorded one.
        (Some(_), _) => {
            st.start_streak = 0;
            st.stop_streak = st.stop_streak.saturating_add(1);
            if st.stop_streak >= STREAK {
                st.stop_streak = 0;
                return AutoAction::Stop;
            }
            AutoAction::Idle
        }
    }
}

/// The TFT window while a match (loading screen included) is running, else `None`.
///
/// League's game client opens its window for the match only. The standalone TFT app keeps
/// one window from lobby to match and back, so there its log decides; if the log can't tell
/// (missing, no marker yet), fall back to the window.
fn match_window_id() -> Option<u32> {
    let wid = crate::process_watcher::get_tft_game_window_id()?;
    if crate::process_watcher::is_standalone_tft_running()
        && crate::lobby::standalone_match_state() == Some(false)
    {
        return None;
    }
    Some(wid)
}

/// Background monitor that automatically starts recording when a TFT match window appears
/// and stops recording cleanly when the match ends.
pub fn spawn_auto_recorder(app: AppHandle, watcher_running: Arc<AtomicBool>) {
    if !is_supported() {
        return;
    }

    std::thread::spawn(move || {
        let mut st = AutoState::default();
        let mut last_perm_warned = false;

        hlog!("Auto match recorder thread started");

        while watcher_running.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_secs(2));
            ensure_prefs_loaded();

            // Reconcile if SCStream stopped on its own (e.g. the game crashed).
            if !is_recording() && CURRENT_FILE.lock().ok().map(|g| g.is_some()).unwrap_or(false) {
                if let Ok(_op_guard) = RECORDER_OP_LOCK.lock() {
                    if !is_recording() {
                        hlog!("Match recording ended without a stop request (capture stream closed)");
                        finalize_current_file(Some(&app));
                    }
                }
            }

            let recording = is_recording().then(|| RECORDING_WID.load(Ordering::Relaxed));
            let action = auto_step(
                &mut st,
                AUTO_RECORD_ENABLED.load(Ordering::Relaxed),
                MANUAL_SESSION.load(Ordering::Relaxed),
                recording,
                &AUTO_SUPPRESSED_WID,
                match_window_id,
            );

            match action {
                AutoAction::Idle => {}
                AutoAction::Stop => {
                    if let Err(e) = stop_recording(Some(&app)) {
                        hlog!("Auto match recorder failed to stop: {}", e);
                    }
                }
                AutoAction::Start(wid) => {
                    let perm = crate::augment_scanner::check_macos_permissions();
                    if !perm.screen_recording {
                        if !last_perm_warned {
                            hlog!("Auto match recorder waiting for Screen Recording permission");
                            last_perm_warned = true;
                        }
                        continue;
                    }
                    last_perm_warned = false;
                    if let Err(e) = start_recording(wid, Some(&app)) {
                        hlog!("Auto match recorder failed to start: {}", e);
                    }
                }
            }
        }

        stop_recording_on_exit();
        hlog!("Auto match recorder thread stopped");
    });
}

#[cfg(test)]
#[path = "match_recorder_tests.rs"]
mod tests;
