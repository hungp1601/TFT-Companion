//! Ranks MetaTFT's rows by the tier source picked in the app.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use rusqlite::Connection;
use serde::Serialize;

use super::{
    load_payload, platform, platforms, sanitize_source, PlatformConfig, SourceComp, SourceEntry,
    SourcePayload, TierSection, SITUATIONAL,
};
use crate::meta_data::{AugmentTierEntry, MetaAugmentRow, MetaComp, MetaItem};

/// `app_settings` key holding the picked source.
pub const META_SOURCE_KEY: &str = "meta_tier_source";
/// MetaTFT's statistics, which every list is built on.
pub const METATFT: &str = "metatft";

pub fn selected_source(conn: &Connection) -> &'static str {
    sanitize_source(&crate::db::get_setting(conn, META_SOURCE_KEY).unwrap_or_default())
}

/// The picked platform's list; `None` when MetaTFT ranks the section.
fn picked_payload(conn: &Connection, section: TierSection) -> Option<SourcePayload> {
    let picked = platform(selected_source(conn))?;
    if picked.covers(section) { load_payload(conn, &picked.id, section) } else { None }
}

// ── Comps ────────────────────────────────────────────────────────────────

/// The average placement a curated comp tier stands for: the middle of that tier's band in
/// `compTier.ts`, so the UI and team builder read both kinds of source on one scale.
fn tier_as_placement(tier: &str) -> Option<f64> {
    match tier {
        "S" => Some(4.10),
        "A" => Some(4.30),
        "B" => Some(4.48),
        "C" => Some(4.70),
        "D" => Some(4.90),
        _ => None,
    }
}

/// Boards sharing the carry count as the same comp from this unit overlap (shared / all units).
const MIN_OVERLAP_WITH_CARRY: f64 = 0.5;
/// Without the carry in common, only near-identical boards do.
const MIN_OVERLAP: f64 = 0.7;
/// A situational guide only takes a normal comp when no ranked guide fits it as well.
const SITUATIONAL_HANDICAP: f64 = 0.15;

fn is_hero_comp(comp: &MetaComp) -> bool {
    comp.name.to_lowercase().contains("heroaugment")
}

/// How well a guide describes a comp, or `None` when they are different comps.
fn match_score(comp: &MetaComp, guide: &SourceComp) -> Option<f64> {
    let situational = guide.tier == SITUATIONAL;
    // Hero-augment comps field the same units as a normal comp but play differently.
    if is_hero_comp(comp) && !situational {
        return None;
    }
    let a: HashSet<&str> = comp.units.iter().map(String::as_str).collect();
    let b: HashSet<&str> = guide.units.iter().map(String::as_str).collect();
    let shared = a.intersection(&b).count();
    if shared == 0 {
        return None;
    }
    let overlap = shared as f64 / a.union(&b).count() as f64;
    let same_carry = comp.name.split(',').any(|n| n.trim() == guide.carry)
        || comp.builds.iter().any(|b| b.unit == guide.carry);
    if overlap < if same_carry { MIN_OVERLAP_WITH_CARRY } else { MIN_OVERLAP } {
        return None;
    }
    let handicap = if situational && !is_hero_comp(comp) { SITUATIONAL_HANDICAP } else { 0.0 };
    // The carry only breaks ties between equal boards.
    Some(overlap - handicap + if same_carry { 0.01 } else { 0.0 })
}

/// Pair comps with guides, best match first. Each guide rates one comp only: otherwise a weak
/// variant would inherit the tier of the board the guide is really about.
fn pair_guides(comps: &[MetaComp], guides: &[SourceComp]) -> HashMap<usize, usize> {
    let mut pairs: Vec<(f64, usize, usize)> = Vec::new();
    for (c, comp) in comps.iter().enumerate() {
        for (g, guide) in guides.iter().enumerate() {
            if let Some(score) = match_score(comp, guide) {
                pairs.push((score, c, g));
            }
        }
    }
    pairs.sort_by(|a, b| {
        b.0.total_cmp(&a.0).then_with(|| comps[b.1].pick_count.cmp(&comps[a.1].pick_count))
    });
    let mut out = HashMap::new();
    let mut used = HashSet::new();
    for (_, c, g) in pairs {
        if !out.contains_key(&c) && used.insert(g) {
            out.insert(c, g);
        }
    }
    out
}

/// Fills `rank_avg`, then sorts best first.
pub fn rank_comps(conn: &Connection, comps: &mut [MetaComp]) {
    let list = picked_payload(conn, TierSection::Comps);
    rank_comps_with(comps, list.as_ref().map(|p| p.comps.as_slice()));
}

/// `guides` is `None` for MetaTFT, and for a source not fetched yet: the statistics rank then.
pub(super) fn rank_comps_with(comps: &mut [MetaComp], guides: Option<&[SourceComp]>) {
    let pairs = guides.map(|g| pair_guides(comps, g));
    for (c, comp) in comps.iter_mut().enumerate() {
        comp.rank_avg = match (guides, &pairs) {
            (Some(guides), Some(pairs)) => pairs.get(&c).and_then(|g| tier_as_placement(&guides[*g].tier)),
            _ => Some(comp.avg_placement),
        };
    }
    comps.sort_by(|a, b| {
        let key = |c: &MetaComp| c.rank_avg.unwrap_or(f64::INFINITY);
        key(a).total_cmp(&key(b)).then_with(|| a.avg_placement.total_cmp(&b.avg_placement))
    });
}

// ── Items and augments ───────────────────────────────────────────────────
// A row the picked source does not rate keeps MetaTFT's tier, so the in-game overlay always has one.

fn by_tier(a: &str, b: &str) -> Ordering {
    let order = |t: &str| "SABCD".find(t).filter(|_| t.len() == 1).unwrap_or(usize::MAX);
    order(a).cmp(&order(b))
}

/// The picked source's entries by id; `None` when MetaTFT ranks.
fn picked_entries(conn: &Connection, section: TierSection) -> Option<HashMap<String, SourceEntry>> {
    let payload = picked_payload(conn, section)?;
    Some(payload.entries.into_iter().map(|e| (e.id.clone(), e)).collect())
}

pub fn rank_items(conn: &Connection, items: &mut [MetaItem]) {
    // MetaTFT keeps its order by placement.
    let Some(entries) = picked_entries(conn, TierSection::Items) else { return };
    for item in items.iter_mut() {
        if let Some(found) = entries.get(&item.item_name) {
            item.tier.clone_from(&found.tier);
        }
    }
    items.sort_by(|a, b| {
        by_tier(&a.tier, &b.tier).then_with(|| a.avg_placement.total_cmp(&b.avg_placement))
    });
}

/// `row.tier` comes in as MetaTFT's tier, empty when it has none.
pub fn rank_augments(conn: &Connection, rows: &mut [MetaAugmentRow]) {
    let entries = picked_entries(conn, TierSection::Augments).unwrap_or_default();
    for row in rows.iter_mut() {
        if let Some(found) = entries.get(&row.api_name) {
            row.tier.clone_from(&found.tier);
        } else if row.tier.is_empty() {
            row.tier = "B".into();
        }
    }
    rows.sort_by(|a, b| by_tier(&a.tier, &b.tier).then_with(|| a.name_en.cmp(&b.name_en)));
}

/// Same ranking for the in-game augment cards, plus the per-stage tiers a source publishes.
/// Rows the picked source rates carry its id in `source`, see [`picked_stage_tier`].
pub fn rank_augment_tiers(conn: &Connection, tiers: &mut HashMap<String, AugmentTierEntry>) {
    let picked = selected_source(conn);
    for (id, found) in picked_entries(conn, TierSection::Augments).unwrap_or_default() {
        let row = tiers.entry(id.clone()).or_insert_with(|| AugmentTierEntry {
            api_name: id,
            tier: String::new(),
            stage_2_1: None,
            stage_3_2: None,
            stage_4_2: None,
            category: String::new(),
            notes: String::new(),
            source: String::new(),
        });
        row.tier = found.tier;
        row.stage_2_1 = found.stage_2_1;
        row.stage_3_2 = found.stage_3_2;
        row.stage_4_2 = found.stage_4_2;
        row.source = picked.into();
    }
}

/// The rounds each augment is offered on, from every source that rates augments per round: which
/// ones those are does not depend on the source picked.
pub fn offered_stages(conn: &Connection) -> HashMap<String, Vec<&'static str>> {
    let mut out: HashMap<String, Vec<&'static str>> = HashMap::new();
    for payload in platforms().filter_map(|p| load_payload(conn, &p.id, TierSection::Augments)) {
        for e in payload.entries {
            let rated = [("2-1", &e.stage_2_1), ("3-2", &e.stage_3_2), ("4-2", &e.stage_4_2)];
            let on = rated.into_iter().filter(|(_, tier)| tier.is_some()).map(|(stage, _)| stage);
            out.entry(e.id.clone()).or_default().extend(on);
        }
    }
    out
}

/// The picked source's tier for an augment offered on `stage`. `None` when it has none, and for
/// rows it does not rate: their stage tiers are only the app's starter list.
pub fn picked_stage_tier<'a>(row: &'a AugmentTierEntry, stage: &str) -> Option<&'a str> {
    platform(&row.source)?;
    match stage {
        "2-1" => row.stage_2_1.as_deref(),
        "3-2" => row.stage_3_2.as_deref(),
        "4-2" => row.stage_4_2.as_deref(),
        _ => None,
    }
}

// ── Picker ───────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct PlatformState {
    #[serde(flatten)]
    pub config: &'static PlatformConfig,
    /// False until one of its lists has been fetched for the current set.
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SourceState {
    pub selected: &'static str,
    pub platforms: Vec<PlatformState>,
}

pub fn source_state(conn: &Connection) -> SourceState {
    SourceState {
        selected: selected_source(conn),
        platforms: platforms()
            .map(|config| PlatformState {
                config,
                ready: config.id == METATFT
                    || TierSection::ALL.iter().any(|sec| load_payload(conn, &config.id, *sec).is_some()),
            })
            .collect(),
    }
}
