//! Text on screen and in recordings is read by a second copy of this app, started with a flag. When
//! Apple's Vision hangs, that copy is replaced and reading goes on (macos-helper/OcrWorker.swift).

const FLAG: &str = "--ocr-helper";

#[cfg(target_os = "macos")]
extern "C" {
    fn hexforge_ocr_helper_main();
    fn hexforge_ocr_use_helper(
        command: *const std::ffi::c_char,
        report: *const std::ffi::c_char,
        first_read_limit: f64,
        log: extern "C" fn(*const std::ffi::c_char),
    );
    fn hexforge_ocr_stalls() -> i32;
}

/// Runs the helper, until the app goes away, when this process was started as one.
pub fn run_if_asked() -> bool {
    if std::env::args().nth(1).as_deref() != Some(FLAG) {
        return false;
    }
    // SAFETY: takes no arguments; stdin is the socket the app gave this process.
    #[cfg(target_os = "macos")]
    unsafe {
        hexforge_ocr_helper_main()
    };
    true
}

/// Read text in a helper, which is `app` started again, from now on. A hung helper's threads are
/// written to `report`.
#[cfg(target_os = "macos")]
pub fn enable(app: Option<std::path::PathBuf>, report: &std::path::Path) {
    use std::ffi::{c_char, CStr, CString};

    /// macOS compiles the text model for every new app build, over a minute on a busy Mac.
    const FIRST_READ_LIMIT: f64 = 180.0;

    extern "C" fn log(line: *const c_char) {
        // SAFETY: Swift passes a C string that lives until this returns.
        crate::hlog!("{}", unsafe { CStr::from_ptr(line) }.to_string_lossy());
    }
    let command = app.and_then(|exe| CString::new(format!("{}\n{FLAG}", exe.to_str()?)).ok());
    let report = report.to_str().and_then(|path| CString::new(path).ok());
    let (Some(command), Some(report)) = (command, report) else {
        crate::hlog!("WARN OCR: text is read inside the app, its own path is unusable");
        return;
    };
    // SAFETY: both strings are copied before this returns, and `log` lives forever.
    unsafe { hexforge_ocr_use_helper(command.as_ptr(), report.as_ptr(), FIRST_READ_LIMIT, log) };
}

/// How many reads never ended since launch.
#[cfg(target_os = "macos")]
pub fn stalls() -> i32 {
    // SAFETY: takes no arguments and only reads a counter.
    unsafe { hexforge_ocr_stalls() }
}
