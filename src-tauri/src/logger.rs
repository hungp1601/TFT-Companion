use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::sync::Mutex;

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;
const FLUSH_EVERY_LINES: u32 = 16;

struct LogState {
    path: PathBuf,
    writer: Option<BufWriter<File>>,
    bytes_written: u64,
    lines_since_flush: u32,
}

static LOG_WRITER: Mutex<Option<LogState>> = Mutex::new(None);

/// Initialize the log file. Creates the logs directory under the app data folder
/// and keeps a buffered file handle open (rotating if >5MB) to avoid open/close syscalls per log.
pub fn init_logger(app_data_dir: &PathBuf) {
    let log_dir = app_data_dir.join("logs");
    let _ = fs::create_dir_all(&log_dir);
    let path = log_dir.join("app.log");

    let mut initial_bytes = 0u64;
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > MAX_LOG_BYTES {
            let old_path = log_dir.join("app.log.old");
            let _ = fs::rename(&path, old_path);
        } else {
            initial_bytes = meta.len();
        }
    }

    if let Ok(file) = OpenOptions::new().create(true).append(true).open(&path) {
        if let Ok(mut guard) = LOG_WRITER.lock() {
            *guard = Some(LogState {
                path,
                writer: Some(BufWriter::with_capacity(8192, file)),
                bytes_written: initial_bytes,
                lines_since_flush: 0,
            });
        }
    }
}

/// Flush buffered logs (call on app exit).
pub fn flush_logs() {
    if let Ok(mut guard) = LOG_WRITER.lock() {
        if let Some(state) = guard.as_mut() {
            if let Some(w) = state.writer.as_mut() {
                let _ = w.flush();
            }
            state.lines_since_flush = 0;
        }
    }
}

/// Write a log line to the log file + stderr.
pub fn log_line(line: &str) {
    // Always write to stderr (visible in terminal)
    eprintln!("{}", line);

    if let Ok(mut guard) = LOG_WRITER.lock() {
        if let Some(state) = guard.as_mut() {
            if let Some(w) = state.writer.as_mut() {
                let _ = writeln!(w, "{}", line);
                state.bytes_written = state.bytes_written.saturating_add(line.len() as u64 + 1);
                state.lines_since_flush += 1;

                let urgent = line.contains("ERROR") || line.contains("FAILED") || line.contains("WARN");
                if urgent || state.lines_since_flush >= FLUSH_EVERY_LINES {
                    let _ = w.flush();
                    state.lines_since_flush = 0;
                }
            }

            if state.bytes_written >= MAX_LOG_BYTES {
                if let Some(mut w) = state.writer.take() {
                    let _ = w.flush();
                }
                let old_path = state.path.with_file_name("app.log.old");
                let _ = fs::rename(&state.path, old_path);
                if let Ok(file) = OpenOptions::new().create(true).append(true).open(&state.path) {
                    state.writer = Some(BufWriter::with_capacity(8192, file));
                    state.bytes_written = 0;
                    state.lines_since_flush = 0;
                }
            }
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