use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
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

const KEY_PREFIX: &str = "RGAPI-";

/// Replace Riot API keys in `text` with a placeholder.
fn redact_api_keys(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.contains(KEY_PREFIX) {
        return text.into();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(KEY_PREFIX) {
        let body = &rest[at + KEY_PREFIX.len()..];
        let end = body
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '-')
            .unwrap_or(body.len());
        out.push_str(&rest[..at]);
        out.push_str("<redacted-key>");
        rest = &body[end..];
    }
    out.push_str(rest);
    out.into()
}

/// Versions up to 1.3.1 logged the API key at startup in Direct mode: clean those files once.
fn scrub_old_log(path: &Path) {
    let Ok(bytes) = fs::read(path) else { return };
    let text = String::from_utf8_lossy(&bytes);
    if text.contains(KEY_PREFIX) {
        let _ = fs::write(path, redact_api_keys(&text).as_bytes());
    }
}

/// Empty the log files (they mention Riot IDs), as part of deleting an account's data.
pub fn clear_logs() {
    if let Ok(mut guard) = LOG_WRITER.lock() {
        if let Some(state) = guard.as_mut() {
            if let Some(w) = state.writer.as_mut() {
                let _ = w.flush();
                let _ = w.get_ref().set_len(0);
            }
            state.bytes_written = 0;
            state.lines_since_flush = 0;
            let _ = fs::remove_file(state.path.with_file_name("app.log.old"));
        }
    }
}

/// Initialize the log file. Creates the logs directory under the app data folder
/// and keeps a buffered file handle open (rotating if >5MB) to avoid open/close syscalls per log.
pub fn init_logger(app_data_dir: &PathBuf) {
    let log_dir = app_data_dir.join("logs");
    let _ = fs::create_dir_all(&log_dir);
    let path = log_dir.join("app.log");
    scrub_old_log(&path);
    scrub_old_log(&log_dir.join("app.log.old"));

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
    let line = &*redact_api_keys(line);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_keys_are_redacted_and_other_text_is_kept() {
        assert_eq!(
            redact_api_keys("a RGAPI-12ab-cd, b \"RGAPI-9\" ngọc"),
            "a <redacted-key>, b \"<redacted-key>\" ngọc"
        );
        assert_eq!(redact_api_keys("no key"), "no key");
    }
}
