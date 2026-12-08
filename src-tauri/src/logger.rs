use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::sync::Mutex;

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

static LOG_WRITER: Mutex<Option<BufWriter<File>>> = Mutex::new(None);

/// Initialize the log file. Creates the logs directory under the app data folder
/// and keeps a buffered file handle open (rotating if >5MB) to avoid open/close syscalls per log.
pub fn init_logger(app_data_dir: &PathBuf) {
    let log_dir = app_data_dir.join("logs");
    let _ = fs::create_dir_all(&log_dir);
    let path = log_dir.join("app.log");

    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > MAX_LOG_BYTES {
            let old_path = log_dir.join("app.log.old");
            let _ = fs::rename(&path, old_path);
        }
    }

    if let Ok(file) = OpenOptions::new().create(true).append(true).open(&path) {
        if let Ok(mut guard) = LOG_WRITER.lock() {
            *guard = Some(BufWriter::with_capacity(8192, file));
        }
    }
}

/// Write a log line to the log file + stderr.
pub fn log_line(line: &str) {
    // Always write to stderr (visible in terminal)
    eprintln!("{}", line);

    if let Ok(mut guard) = LOG_WRITER.lock() {
        if let Some(writer) = guard.as_mut() {
            let _ = writeln!(writer, "{}", line);
            let _ = writer.flush();
        }
    }
}

/// Macro that logs with a [HexForge] prefix and timestamp.
#[macro_export]
macro_rules! hlog {
    ($($arg:tt)*) => {
        $crate::logger::log_line(&format!("[HexForge] {}", format_args!($($arg)*)))
    };
}