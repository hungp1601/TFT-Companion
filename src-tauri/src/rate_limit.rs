//! Riot rate limits (HTTP 429), remembered per host.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Longest `Retry-After` a request waits out; a longer one fails right away.
pub const MAX_RETRY_WAIT: Duration = Duration::from_secs(12);
pub const MAX_RATE_LIMIT_RETRIES: u32 = 2;
/// Used when a 429 carries no `Retry-After`.
pub const DEFAULT_RETRY_AFTER: Duration = Duration::from_secs(5);

/// Riot hosts that answered 429, and when they may be asked again. Shared by every client, so
/// parallel match lookups stop together instead of each spending the quota on another 429.
static RATE_LIMITED_UNTIL: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

pub fn rate_limit_remaining(host: &str) -> Option<Duration> {
    let guard = RATE_LIMITED_UNTIL.lock().ok()?;
    guard.as_ref()?.get(host)?.checked_duration_since(Instant::now())
}

pub fn note_rate_limit(host: &str, wait: Duration) {
    if let Ok(mut guard) = RATE_LIMITED_UNTIL.lock() {
        let until = Instant::now() + wait;
        let slot = guard.get_or_insert_with(HashMap::new).entry(host.to_string()).or_insert(until);
        *slot = (*slot).max(until);
    }
}

pub fn parse_retry_after(value: Option<&str>) -> Duration {
    value
        .and_then(|v| v.trim().parse::<u64>().ok())
        .map(|secs| Duration::from_secs(secs.clamp(1, 600)))
        .unwrap_or(DEFAULT_RETRY_AFTER)
}

pub fn url_host(url: &str) -> &str {
    url.split("://").nth(1).unwrap_or(url).split('/').next().unwrap_or("")
}
