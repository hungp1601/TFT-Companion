//! Reads text through the real app binary started as a helper, and survives one that hangs.
#![cfg(target_os = "macos")]

use std::ffi::{c_char, CStr, CString};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

// Links the Swift code that the app's library brings in
use hexforge_companion_lib as _;

extern "C" {
    fn hexforge_ocr_use_helper(command: *const c_char, report: *const c_char, first: f64, log: extern "C" fn(*const c_char));
    fn hexforge_ocr_stalls() -> i32;
    fn hexforge_warm_up_ocr(lang: *const c_char) -> bool;
    fn hexforge_capture_board_ocr(path: *const c_char, window: u32, lang: *const c_char, fast: bool, burst: bool) -> *mut c_char;
    fn hexforge_free_string(text: *mut c_char);
}

static LOG: Mutex<Vec<String>> = Mutex::new(Vec::new());

extern "C" fn log(line: *const c_char) {
    LOG.lock().unwrap().push(unsafe { CStr::from_ptr(line) }.to_string_lossy().into_owned());
}

fn c(text: &str) -> CString {
    CString::new(text).unwrap()
}

/// Everything read on a real screenshot: text, places and confidence.
fn read_board() -> serde_json::Value {
    let image = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/augment_scan/augments-2-1.jpg");
    let (image, lang) = (c(image.to_str().unwrap()), c("vi"));
    let reply: serde_json::Value = unsafe {
        let text = hexforge_capture_board_ocr(image.as_ptr(), 0, lang.as_ptr(), true, false);
        let reply = serde_json::from_slice(CStr::from_ptr(text).to_bytes()).unwrap();
        hexforge_free_string(text);
        reply
    };
    assert_eq!(reply["ok"], true, "{reply}");
    reply["lines"].clone()
}

fn use_helper(command: &str, report: &Path, first_read_limit: f64) {
    unsafe { hexforge_ocr_use_helper(c(command).as_ptr(), c(report.to_str().unwrap()).as_ptr(), first_read_limit, log) }
}

fn wait_until(what: &str, done: impl Fn() -> bool) {
    let begun = Instant::now();
    while !done() {
        assert!(begun.elapsed() < Duration::from_secs(20), "{what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn a_hung_text_reader_is_replaced() {
    let dir = std::env::temp_dir().join(format!("hexforge-ocr-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (report, pid) = (dir.join("stuck.txt"), dir.join("pid"));
    let app = env!("CARGO_BIN_EXE_hexforge-companion");

    if !unsafe { hexforge_warm_up_ocr(std::ptr::null()) } {
        eprintln!("skip: Vision unavailable");
        return;
    }
    let here = read_board();
    let timed = |how: &str| {
        let begun = Instant::now();
        (0..5).for_each(|_| { read_board(); });
        eprintln!("board {how}: {:?}", begun.elapsed() / 5);
    };
    timed("in this process");
    assert!(!here.as_array().unwrap().is_empty());

    // The first helper takes the picture and never answers, the next one is the real app
    let script = format!(
        "if [ -e '{pid}' ]; then exec '{app}' --ocr-helper; fi; echo $$ > '{pid}'; exec /bin/sleep 600",
        pid = pid.display()
    );
    // A new build's text model may still have to be compiled for the app binary
    use_helper(&format!("/bin/sh\n-c\n{script}"), &report, 2.0);
    let begun = Instant::now();
    assert!(!unsafe { hexforge_warm_up_ocr(std::ptr::null()) });
    assert!(begun.elapsed() < Duration::from_secs(5), "{:?}", begun.elapsed());
    assert_eq!(unsafe { hexforge_ocr_stalls() }, 1);
    assert!(LOG.lock().unwrap()[0].contains("never ended"));

    use_helper(&format!("/bin/sh\n-c\n{script}"), &report, 180.0);
    assert!(unsafe { hexforge_warm_up_ocr(std::ptr::null()) }, "{:?}", LOG.lock().unwrap());
    assert_eq!(read_board(), here, "a helper reads the same as the app itself");
    timed("through the helper");
    assert_eq!(unsafe { hexforge_ocr_stalls() }, 1);

    // The hung one was looked at, then killed
    let hung = std::fs::read_to_string(&pid).unwrap();
    let running = || std::process::Command::new("/bin/kill").args(["-0", hung.trim()]).output().unwrap().status.success();
    wait_until("the hung helper is still running", || !running());
    assert!(report.exists());
    let _ = std::fs::remove_dir_all(&dir);
}
