//! TFT Academy (tftacademy.com): tier lists curated by high-rank players, no statistics.

use std::collections::HashMap;

use serde::de::DeserializeOwned;
use serde::Deserialize;

use super::{SourceComp, SourceEntry, SourcePayload, TierSection, TierSource, SITUATIONAL};

pub struct TftAcademy;

impl TierSource for TftAcademy {
    fn id(&self) -> &'static str {
        "tftacademy"
    }

    fn section_url(&self, section: TierSection, set: u32) -> Option<String> {
        Some(format!("https://tftacademy.com/api/tierlist/{}?set={}", section.key(), set))
    }

    fn parse(&self, section: TierSection, raw: &str) -> Result<SourcePayload, String> {
        Ok(match section {
            TierSection::Comps => SourcePayload { comps: parse_comps(raw)?, ..Default::default() },
            TierSection::Items => SourcePayload { entries: parse_items(raw)?, ..Default::default() },
            TierSection::Augments => SourcePayload { entries: parse_augments(raw)?, ..Default::default() },
        })
    }
}

fn from_json<T: DeserializeOwned>(raw: &str) -> Result<T, String> {
    serde_json::from_str(raw).map_err(|e| format!("unexpected JSON: {e}"))
}

fn is_tier(tier: &str) -> bool {
    matches!(tier, "S" | "A" | "B" | "C" | "D")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnitRef {
    api_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Guide {
    title: String,
    tier: String,
    #[serde(default)]
    is_public: bool,
    main_champion: Option<UnitRef>,
    final_comp: Vec<UnitRef>,
}

fn parse_comps(raw: &str) -> Result<Vec<SourceComp>, String> {
    #[derive(Deserialize)]
    struct Root {
        guides: Vec<Guide>,
    }
    let root: Root = from_json(raw)?;
    Ok(root
        .guides
        .into_iter()
        // Guides that are not public are drafts or retired: the site does not list them either.
        .filter(|g| g.is_public && (is_tier(&g.tier) || g.tier == SITUATIONAL))
        .map(|g| SourceComp {
            title: g.title.trim().to_string(),
            units: g.final_comp.into_iter().map(|u| u.api_name).collect(),
            carry: g.main_champion.map(|c| c.api_name).unwrap_or_default(),
            tier: g.tier,
        })
        .collect())
}

/// One list: tier letter -> ids. The site keeps one per item type, or per augment rarity and stage.
#[derive(Deserialize)]
struct TierList {
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    stage: String,
    #[serde(default)]
    updated: String,
    tier: HashMap<String, Vec<String>>,
}

impl TierList {
    fn rows(&self) -> impl Iterator<Item = (&String, &String)> {
        self.tier
            .iter()
            .filter(|(tier, _)| is_tier(tier))
            .flat_map(|(tier, ids)| ids.iter().map(move |id| (id, tier)))
    }
}

fn parse_items(raw: &str) -> Result<Vec<SourceEntry>, String> {
    #[derive(Deserialize)]
    struct Root {
        items_tierlists: Vec<TierList>,
    }
    let root: Root = from_json(raw)?;
    // The API also returns old and empty lists of the same type: keep the newest filled one.
    let mut newest: HashMap<&str, &TierList> = HashMap::new();
    for list in root.items_tierlists.iter().filter(|l| l.rows().next().is_some()) {
        let slot = newest.entry(&list.kind).or_insert(list);
        if list.updated > slot.updated {
            *slot = list;
        }
    }
    Ok(newest
        .values()
        .flat_map(|list| list.rows())
        .map(|(id, tier)| SourceEntry { id: id.clone(), tier: tier.clone(), ..Default::default() })
        .collect())
}

/// Augments the site still lists under their display name; Riot's id is the older internal one.
/// Left out: `BundleOShroomsSilver` has no row in Riot's data, and `KnowledgeDownloadII` is
/// `DA_GainGold` there, which the site also rates.
const RENAMED_AUGMENTS: &[(&str, &str)] = &[
    ("DA_BlindBox", "DA_VIPAccess"),
    ("DA_BlindBoxPlus", "DA_VIPAccessPlus"),
    ("DA_BlindBoxPlusPlus", "DA_VIPAccessPlusPlus"),
    ("DA_BlindBoxII", "DA_VIPAccessII"),
    ("DA_BlindBoxIIPlus", "DA_VIPAccessIIPlus"),
    ("DA_StrangeDuet", "DA_DangerousDuet"),
    ("DA_StrangeDuetII", "DA_DangerousDuetII"),
    ("DA_StrangeDuetIII", "DA_DangerousDuetIII"),
    ("DA_KeepingTempo", "DA_Steamroll"),
    ("DA_BundleOShroomsGold", "DA_BundleOShrooms"),
    ("DA_KnowledgeDownloadI", "DA_KnowledgeDownload"),
];

fn riot_augment_id(id: &str) -> &str {
    RENAMED_AUGMENTS.iter().find(|(site, _)| *site == id).map_or(id, |(_, riot)| riot)
}

fn parse_augments(raw: &str) -> Result<Vec<SourceEntry>, String> {
    #[derive(Deserialize)]
    struct Root {
        augments_tierlists: Vec<TierList>,
    }
    let mut lists = from_json::<Root>(raw)?.augments_tierlists;
    lists.sort_by(|a, b| a.updated.cmp(&b.updated));

    let mut by_id: HashMap<String, SourceEntry> = HashMap::new();
    for list in &lists {
        for (id, tier) in list.rows() {
            let id = riot_augment_id(id);
            let entry = by_id
                .entry(id.to_string())
                .or_insert_with(|| SourceEntry { id: id.to_string(), ..Default::default() });
            match list.stage.as_str() {
                "All" => entry.tier = tier.clone(),
                "2-1" => entry.stage_2_1 = Some(tier.clone()),
                "3-2" => entry.stage_3_2 = Some(tier.clone()),
                "4-2" => entry.stage_4_2 = Some(tier.clone()),
                _ => {}
            }
        }
    }
    // Listed for a stage only: there is no overall tier to compare.
    Ok(by_id.into_values().filter(|e| !e.tier.is_empty()).collect())
}
