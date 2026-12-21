//! Which games the MetaTFT stats are drawn from: a rank floor and a day window on the
//! current patch, matching the filters on metatft.com. Shared by every rankings tab and
//! the overlay, and kept in `app_settings` so the background sync uses the same sample.

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

/// `app_settings` key holding the chosen sample as `RANK|DAYS` (e.g. `DIAMOND|3`).
pub const META_SAMPLE_KEY: &str = "meta_sample_filter";

/// MetaTFT rank keys, lowest first.
pub const RANK_LADDER: [&str; 10] = [
    "IRON",
    "BRONZE",
    "SILVER",
    "GOLD",
    "PLATINUM",
    "EMERALD",
    "DIAMOND",
    "MASTER",
    "GRANDMASTER",
    "CHALLENGER",
];
pub const SAMPLE_DAYS: [u32; 3] = [1, 3, 7];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MetaSampleFilter {
    /// Lowest rank counted; `IRON` counts every rank.
    pub rank: String,
    pub days: u32,
}

impl Default for MetaSampleFilter {
    /// MetaTFT's own default: Diamond+, last 3 days.
    fn default() -> Self {
        Self { rank: "DIAMOND".into(), days: 3 }
    }
}

impl MetaSampleFilter {
    /// Unknown ranks or day windows fall back to the defaults instead of failing a sync.
    pub fn sanitized(rank: &str, days: u32) -> Self {
        let d = Self::default();
        let rank = rank.trim().to_ascii_uppercase();
        Self {
            rank: if RANK_LADDER.contains(&rank.as_str()) { rank } else { d.rank },
            days: if SAMPLE_DAYS.contains(&days) { days } else { d.days },
        }
    }

    pub fn parse(stored: &str) -> Self {
        let (rank, days) = stored.split_once('|').unwrap_or((stored, ""));
        Self::sanitized(rank, days.trim().parse().unwrap_or(0))
    }

    pub fn encode(&self) -> String {
        format!("{}|{}", self.rank, self.days)
    }

    /// The rank floor and every rank above it, as MetaTFT's `rank` parameter wants.
    pub fn rank_param(&self) -> String {
        let from = RANK_LADDER.iter().position(|r| *r == self.rank).unwrap_or(6);
        RANK_LADDER[from..].join(",")
    }

    /// Query suffix (starting with `&`) for MetaTFT stat endpoints.
    pub fn query(&self) -> String {
        format!(
            "&patch=current&days={}&rank={}&permit_filter_adjustment=true",
            self.days,
            self.rank_param()
        )
    }

    pub fn load(conn: &Connection) -> Self {
        crate::db::get_setting(conn, META_SAMPLE_KEY)
            .map(|s| Self::parse(&s))
            .unwrap_or_default()
    }

    pub fn save(&self, conn: &Connection) -> Result<(), rusqlite::Error> {
        crate::db::set_setting(conn, META_SAMPLE_KEY, &self.encode())
    }
}
