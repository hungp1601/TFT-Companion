//! Tier lists that can rank MetaTFT's rows instead of its statistics.
//!
//! MetaTFT stays the base (it alone has placements, games and builds). Every other site is a
//! [`TierSource`]: it names its URLs and turns each response into [`SourcePayload`]. To add a
//! site, write one adapter file, list it in [`SOURCES`] and describe it in
//! `src/config/platforms.json`; fetching, caching, ranking and the UI's picker follow from there.

mod platforms;
mod ranking;
mod tftacademy;

use crate::hlog;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

pub use platforms::*;
pub use ranking::*;

/// Shorter than MetaTFT's: a slow extra source must not hold up the whole sync.
const FETCH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);

pub static SOURCES: &[&dyn TierSource] = &[&tftacademy::TftAcademy];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TierSection {
    Comps,
    Items,
    Augments,
}

impl TierSection {
    pub const ALL: [TierSection; 3] = [Self::Comps, Self::Items, Self::Augments];

    pub fn key(self) -> &'static str {
        match self {
            Self::Comps => "comps",
            Self::Items => "items",
            Self::Augments => "augments",
        }
    }
}

/// One site's adapter. Ids must be Riot api names (`DA_Jax19`), mapped here if the site differs.
pub trait TierSource: Send + Sync {
    /// Stable key: used in `platforms.json`, the settings and the cache.
    fn id(&self) -> &'static str;
    /// Where a section is fetched from; `None` when the site has no such list.
    fn section_url(&self, section: TierSection, set: u32) -> Option<String>;
    fn parse(&self, section: TierSection, raw: &str) -> Result<SourcePayload, String>;
}

/// A board a site recommends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SourceComp {
    pub title: String,
    pub units: Vec<String>,
    pub carry: String,
    /// `S`..`D`, or [`SITUATIONAL`].
    pub tier: String,
}

/// An item's or augment's tier.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SourceEntry {
    pub id: String,
    pub tier: String,
    #[serde(default)]
    pub stage_2_1: Option<String>,
    #[serde(default)]
    pub stage_3_2: Option<String>,
    #[serde(default)]
    pub stage_4_2: Option<String>,
}

/// Comps for [`TierSection::Comps`], entries for the other sections.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SourcePayload {
    #[serde(default)]
    pub comps: Vec<SourceComp>,
    #[serde(default)]
    pub entries: Vec<SourceEntry>,
}

impl SourcePayload {
    pub fn len(&self) -> usize {
        self.comps.len() + self.entries.len()
    }
}

/// Tier for boards that need a specific augment or start: listed, but not ranked.
pub const SITUATIONAL: &str = "X";

/// `"TFTSet19"` -> 19.
pub fn set_number(tft_set: &str) -> Option<u32> {
    let digits: String = tft_set.chars().skip_while(|c| !c.is_ascii_digit()).collect();
    digits.parse().ok()
}

fn current_set(conn: &Connection) -> Option<u32> {
    conn.query_row("SELECT tft_set FROM meta_comps LIMIT 1", [], |r| r.get::<_, String>(0))
        .ok()
        .and_then(|s| set_number(&s))
}

pub fn save_payload(
    conn: &Connection,
    source: &str,
    section: TierSection,
    set: u32,
    payload: &SourcePayload,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT OR REPLACE INTO meta_source_tiers (source, section, set_number, payload_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, datetime('now'))",
        params![source, section.key(), set, serde_json::to_string(payload).unwrap_or_default()],
    )?;
    Ok(())
}

/// A source's cached list, unless it is from another set. MetaTFT has none.
pub fn load_payload(conn: &Connection, source: &str, section: TierSection) -> Option<SourcePayload> {
    let (saved_set, raw): (u32, String) = conn
        .query_row(
            "SELECT set_number, payload_json FROM meta_source_tiers WHERE source = ?1 AND section = ?2",
            params![source, section.key()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok()?;
    if current_set(conn).is_some_and(|s| s != saved_set) {
        return None;
    }
    serde_json::from_str(&raw).ok()
}

/// Lists to fetch: every section switched on in `platforms.json` that the site has.
fn wanted_lists(set: u32) -> Vec<(&'static dyn TierSource, TierSection, String)> {
    let mut lists = Vec::new();
    for source in SOURCES.iter().copied() {
        let Some(config) = platform(source.id()) else { continue };
        for section in TierSection::ALL.into_iter().filter(|s| config.covers(*s)) {
            if let Some(url) = source.section_url(section, set) {
                lists.push((source, section, url));
            }
        }
    }
    lists
}

/// True when a wanted list was never fetched (a fresh install, or one switched on by an update).
pub fn sources_missing(conn: &Connection) -> bool {
    wanted_lists(0).iter().any(|(source, section, _)| {
        let n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM meta_source_tiers WHERE source = ?1 AND section = ?2",
                [source.id(), section.key()],
                |r| r.get(0),
            )
            .unwrap_or(0);
        n == 0
    })
}

/// Tier list requests in flight, and the set they are for (`None`: unknown, nothing fetched).
pub struct SourceLists {
    set: Option<u32>,
    tasks: tokio::task::JoinSet<FetchedList>,
}

type FetchedList = (&'static dyn TierSource, TierSection, Result<SourcePayload, String>);

/// Start fetching every wanted list in the background.
pub fn fetch_sources(
    client: &reqwest::Client,
    conn: &std::sync::Mutex<Connection>,
    tft_set: &str,
) -> SourceLists {
    let set = set_number(tft_set).or_else(|| conn.lock().ok().and_then(|c| current_set(&c)));
    let mut tasks = tokio::task::JoinSet::new();
    for (source, section, url) in set.map(wanted_lists).unwrap_or_default() {
        let client = client.clone();
        tasks.spawn(async move { (source, section, fetch(&client, source, section, &url).await) });
    }
    SourceLists { set, tasks }
}

/// Wait for the lists and save them. A failed one keeps its last good copy. Returns the errors
/// that matter to the user: those of the picked source. The rest only go to the log.
pub async fn save_sources(conn: &std::sync::Mutex<Connection>, mut lists: SourceLists) -> Vec<String> {
    let mut fetched = Vec::new();
    while let Some(done) = lists.tasks.join_next().await {
        fetched.extend(done.ok());
    }
    let Ok(db) = conn.lock() else { return Vec::new() };
    let picked = selected_source(&db);
    let Some(set) = lists.set else {
        hlog!("Tier sources skipped: current TFT set unknown");
        return if picked == METATFT { Vec::new() } else { vec!["Tier sources skipped: current TFT set unknown".into()] };
    };
    save_fetched(&db, set, picked, fetched)
}

fn save_fetched(conn: &Connection, set: u32, picked: &str, fetched: Vec<FetchedList>) -> Vec<String> {
    let mut errors = Vec::new();
    for (source, section, result) in fetched {
        let saved = result.and_then(|payload| {
            save_payload(conn, source.id(), section, set, &payload).map_err(|e| e.to_string())
        });
        if let Err(e) = saved {
            let name = platform(source.id()).map_or(source.id(), |p| &p.name);
            let error = format!("{} {}: {}", name, section.key(), e);
            hlog!("Tier source failed: {}", error);
            if source.id() == picked {
                errors.push(error);
            }
        }
    }
    errors
}

async fn fetch(
    client: &reqwest::Client,
    source: &dyn TierSource,
    section: TierSection,
    url: &str,
) -> Result<SourcePayload, String> {
    let resp = client.get(url).timeout(FETCH_TIMEOUT).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let payload = source.parse(section, &resp.text().await.map_err(|e| e.to_string())?)?;
    // An empty answer is a new set without lists yet, or a changed API: not a list to save.
    if payload.len() == 0 {
        return Err("empty list".into());
    }
    Ok(payload)
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
