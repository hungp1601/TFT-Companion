mod matcher;
mod parsers;
mod sample;
mod sources;
mod storage;
mod sync;

use crate::language;
use serde::{Deserialize, Serialize};

pub use matcher::*;
#[allow(unused_imports)]
pub use parsers::*;
pub use sample::*;
pub use sources::*;
pub use storage::*;
pub use sync::*;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AugmentDictEntry {
    pub api_name: String,
    pub name_en: String,
    pub name_vi: String,
    #[serde(default)]
    pub name_ko: String,
    pub desc_en: String,
    pub desc_vi: String,
    #[serde(default)]
    pub desc_ko: String,
    pub icon: String,
    pub tier_type: String, // "Silver" | "Gold" | "Prismatic" | "Unknown"
}

impl AugmentDictEntry {
    /// In the order of `LANGUAGES`, like all names here.
    pub fn names(&self) -> [&str; language::COUNT] {
        [&self.name_en, &self.name_vi, &self.name_ko]
    }

    pub fn descs(&self) -> [&str; language::COUNT] {
        [&self.desc_en, &self.desc_vi, &self.desc_ko]
    }

    /// The name and the description, to fill in.
    fn texts_mut(&mut self) -> [(&mut String, &mut String); language::COUNT] {
        [
            (&mut self.name_en, &mut self.desc_en),
            (&mut self.name_vi, &mut self.desc_vi),
            (&mut self.name_ko, &mut self.desc_ko),
        ]
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AugmentTierEntry {
    pub api_name: String,
    pub tier: String, // "S" | "A" | "B" | "C" | "D"
    #[serde(default)]
    pub stage_2_1: Option<String>,
    #[serde(default)]
    pub stage_3_2: Option<String>,
    #[serde(default)]
    pub stage_4_2: Option<String>,
    #[serde(default)]
    pub category: String, // "Combat" | "Econ" | "Item" | "Trait" | "General"
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetaCompBuild {
    pub unit: String,
    pub items: Vec<String>,
    pub avg: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetaComp {
    pub cluster_id: String,
    pub name: String,
    pub tft_set: String,
    pub units: Vec<String>,
    pub traits: Vec<String>,
    pub builds: Vec<MetaCompBuild>,
    pub avg_placement: f64,
    pub pick_count: i64,
    pub levelling: String,
    /// Placement the comp ranks by under the picked source; `None` when that source does not
    /// rank it. `avg_placement` stays MetaTFT's real average.
    #[serde(default)]
    pub rank_avg: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetaItem {
    pub item_name: String,
    #[serde(default)]
    pub name_en: String,
    #[serde(default)]
    pub name_vi: String,
    #[serde(default)]
    pub name_ko: String,
    pub tier: String,      // "S" | "A" | "B" | "C" | "D"
    pub item_type: String, // "Emblem" | "Radiant" | "Artifact" | "Craftable"
    pub avg_placement: f64,
    pub win_rate: f64,
    pub top4_rate: f64,
    pub frequency: i64,
    pub popular_units: Vec<String>,
}

impl MetaItem {
    pub fn names(&self) -> [&str; language::COUNT] {
        [&self.name_en, &self.name_vi, &self.name_ko]
    }

    fn names_mut(&mut self) -> [&mut String; language::COUNT] {
        [&mut self.name_en, &mut self.name_vi, &mut self.name_ko]
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncMetaResult {
    pub comps_synced: usize,
    pub augments_synced: usize,
    pub items_synced: usize,
    pub tft_set: String,
    /// In-game TFT patch of the synced stats (e.g. "19.1c"), when MetaTFT reported one.
    pub game_patch: Option<String>,
    pub errors: Vec<String>,
}


#[cfg(test)]
#[path = "../meta_data_tests.rs"]
mod tests;
