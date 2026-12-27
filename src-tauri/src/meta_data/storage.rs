use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use super::sources::{rank_augment_tiers, rank_augments, rank_comps, rank_items};
use super::{AugmentDictEntry, AugmentTierEntry, MetaComp, MetaItem};

pub fn save_meta_items(conn: &Connection, items: &[MetaItem]) -> Result<(), rusqlite::Error> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM meta_items", [])?;
    for it in items {
        tx.execute(
            "INSERT OR REPLACE INTO meta_items
             (item_name, name_en, name_vi, name_ko, tier, item_type, avg_placement, win_rate, top4_rate, frequency, popular_units_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, datetime('now'))",
            params![
                it.item_name,
                it.name_en,
                it.name_vi,
                it.name_ko,
                it.tier,
                it.item_type,
                it.avg_placement,
                it.win_rate,
                it.top4_rate,
                it.frequency,
                serde_json::to_string(&it.popular_units).unwrap_or_else(|_| "[]".into()),
            ],
        )?;
    }
    tx.commit()
}

/// Check if cached MetaTFT/DDragon data is missing or older than `max_age_mins`.

pub fn load_meta_items(conn: &Connection, limit: usize) -> Result<Vec<MetaItem>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT item_name, name_en, name_vi, name_ko, tier, item_type, avg_placement, win_rate, top4_rate, frequency, popular_units_json
         FROM meta_items
         ORDER BY avg_placement ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        let units_str: String = row.get(10)?;
        Ok(MetaItem {
            item_name: row.get(0)?,
            name_en: row.get(1)?,
            name_vi: row.get(2)?,
            name_ko: row.get(3)?,
            tier: row.get(4)?,
            item_type: row.get(5)?,
            avg_placement: row.get(6)?,
            win_rate: row.get(7)?,
            top4_rate: row.get(8)?,
            frequency: row.get(9)?,
            popular_units: serde_json::from_str(&units_str).unwrap_or_default(),
        })
    })?;
    let mut items = rows.collect::<Result<Vec<_>, _>>()?;
    rank_items(conn, &mut items);
    items.truncate(limit);
    Ok(items)
}

pub fn save_meta_comps(conn: &Connection, comps: &[MetaComp]) -> Result<(), rusqlite::Error> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM meta_comps", [])?;
    for c in comps {
        tx.execute(
            "INSERT OR REPLACE INTO meta_comps
             (cluster_id, name, tft_set, units_json, traits_json, builds_json, avg_placement, pick_count, levelling, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'))",
            params![
                c.cluster_id,
                c.name,
                c.tft_set,
                serde_json::to_string(&c.units).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&c.traits).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&c.builds).unwrap_or_else(|_| "[]".into()),
                c.avg_placement,
                c.pick_count,
                c.levelling,
            ],
        )?;
    }
    tx.commit()
}

pub fn load_meta_comps(conn: &Connection, limit: usize) -> Result<Vec<MetaComp>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT cluster_id, name, tft_set, units_json, traits_json, builds_json, avg_placement, pick_count, levelling
         FROM meta_comps",
    )?;
    let rows = stmt.query_map([], |row| {
        let units_str: String = row.get(3)?;
        let traits_str: String = row.get(4)?;
        let builds_str: String = row.get(5)?;
        Ok(MetaComp {
            cluster_id: row.get(0)?,
            name: row.get(1)?,
            tft_set: row.get(2)?,
            units: serde_json::from_str(&units_str).unwrap_or_default(),
            traits: serde_json::from_str(&traits_str).unwrap_or_default(),
            builds: serde_json::from_str(&builds_str).unwrap_or_default(),
            avg_placement: row.get(6)?,
            pick_count: row.get(7)?,
            levelling: row.get(8)?,
            rank_avg: None,
        })
    })?;
    let mut comps = rows.collect::<Result<Vec<_>, _>>()?;
    rank_comps(conn, &mut comps);
    comps.truncate(limit);
    Ok(comps)
}

pub fn save_augments_dict(conn: &Connection, entries: &[AugmentDictEntry]) -> Result<(), rusqlite::Error> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM augments_dict", [])?;
    for e in entries {
        tx.execute(
            "INSERT OR REPLACE INTO augments_dict
             (api_name, name_en, name_vi, name_ko, desc_en, desc_vi, desc_ko, icon, tier_type, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'))",
            params![e.api_name, e.name_en, e.name_vi, e.name_ko, e.desc_en, e.desc_vi, e.desc_ko, e.icon, e.tier_type],
        )?;
    }
    tx.commit()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetaAugmentRow {
    pub api_name: String,
    pub name_en: String,
    pub name_vi: String,
    #[serde(default)]
    pub name_ko: String,
    pub icon: String,
    pub rarity: String,
    pub tier: String,
    pub category: String,
}

/// Load Set 19 augments joined with curated qualitative tiers (`S/A/B/C/D`, no stats).
pub fn load_meta_augments(conn: &Connection) -> Result<Vec<MetaAugmentRow>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT d.api_name, d.name_en, d.name_vi, d.name_ko, d.icon, d.tier_type,
                COALESCE(t.tier, '') AS tier,
                COALESCE(t.category, '') AS category
         FROM augments_dict d
         LEFT JOIN augment_tiers t ON d.api_name = t.api_name",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(MetaAugmentRow {
            api_name: row.get(0)?,
            name_en: row.get(1)?,
            name_vi: row.get(2)?,
            name_ko: row.get(3)?,
            icon: row.get(4)?,
            rarity: row.get(5)?,
            tier: row.get(6)?,
            category: row.get(7)?,
        })
    })?;
    let mut augments = rows.collect::<Result<Vec<_>, _>>()?;
    rank_augments(conn, &mut augments);
    Ok(augments)
}

pub fn load_augments_dict(conn: &Connection) -> Result<Vec<AugmentDictEntry>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT api_name, name_en, name_vi, name_ko, desc_en, desc_vi, desc_ko, icon, tier_type FROM augments_dict",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(AugmentDictEntry {
            api_name: row.get(0)?,
            name_en: row.get(1)?,
            name_vi: row.get(2)?,
            name_ko: row.get(3)?,
            desc_en: row.get(4)?,
            desc_vi: row.get(5)?,
            desc_ko: row.get(6)?,
            icon: row.get(7)?,
            tier_type: row.get(8)?,
        })
    })?;
    rows.collect()
}

pub fn save_augment_tiers(conn: &Connection, tiers: &[AugmentTierEntry]) -> Result<usize, rusqlite::Error> {
    let tx = conn.unchecked_transaction()?;
    for t in tiers {
        tx.execute(
            "INSERT INTO augment_tiers
             (api_name, tier, stage_2_1, stage_3_2, stage_4_2, category, notes, source, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, datetime('now'))
             ON CONFLICT(api_name) DO UPDATE SET
               tier = excluded.tier,
               stage_2_1 = COALESCE(excluded.stage_2_1, augment_tiers.stage_2_1),
               stage_3_2 = COALESCE(excluded.stage_3_2, augment_tiers.stage_3_2),
               stage_4_2 = COALESCE(excluded.stage_4_2, augment_tiers.stage_4_2),
               category = CASE WHEN excluded.category != '' THEN excluded.category ELSE augment_tiers.category END,
               notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE augment_tiers.notes END,
               source = excluded.source,
               updated_at = datetime('now')",
            params![
                t.api_name,
                t.tier.to_uppercase(),
                t.stage_2_1,
                t.stage_3_2,
                t.stage_4_2,
                t.category,
                t.notes,
                if t.source.is_empty() { "curated" } else { &t.source },
            ],
        )?;
    }
    tx.commit()?;
    Ok(tiers.len())
}

pub fn load_augment_tiers_map(conn: &Connection) -> Result<HashMap<String, AugmentTierEntry>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT api_name, tier, stage_2_1, stage_3_2, stage_4_2, category, notes, source FROM augment_tiers",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(AugmentTierEntry {
            api_name: row.get(0)?,
            tier: row.get(1)?,
            stage_2_1: row.get(2)?,
            stage_3_2: row.get(3)?,
            stage_4_2: row.get(4)?,
            category: row.get(5)?,
            notes: row.get(6)?,
            source: row.get(7)?,
        })
    })?;
    let mut map = HashMap::new();
    for r in rows.flatten() {
        map.insert(r.api_name.clone(), r);
    }
    rank_augment_tiers(conn, &mut map);
    Ok(map)
}

/// Seed curated qualitative tiers (S/A/B/C/D) for Set 19 `DA_*` augments using INSERT OR IGNORE,
/// so the overlay shows real Tier + Playstyle out of the box without overwriting user-imported lists.
pub fn seed_default_tiers_if_empty(conn: &Connection) -> Result<(), rusqlite::Error> {
    let starter: &[(&str, &str, Option<&str>, Option<&str>, Option<&str>, &str, &str)] = &[
        // ── S-Tier Staples ───────────────────────────────────────────
        ("DA_PortableForge", "S", Some("S"), Some("S"), Some("A"), "Item", "High-value Artifact anvil"),
        ("DA_LivingForge", "S", Some("S"), Some("A"), Some("B"), "Item", "Multiple Artifacts across the game"),
        ("DA_RadiantRelic", "S", Some("A"), Some("S"), Some("S"), "Item", "Game-winning Radiant carry item"),
        ("DA_HedgeFund", "S", Some("S"), Some("A"), None, "Econ", "Massive interest scaling for Fast 9"),
        ("DA_LevelUp", "S", Some("S"), Some("S"), Some("A"), "Econ", "Fast 9/10 cap board"),
        ("DA_PrismaticTicket", "S", Some("S"), Some("S"), Some("A"), "Reroll", "Top-tier reroll economy"),
        ("DA_BirthdayPresent", "S", Some("S"), Some("A"), None, "Econ", "Free 2-star unit every level up"),
        ("DA_JeweledLotus_II", "S", Some("A"), Some("S"), Some("S"), "Combat", "Teamwide spell crit scaling"),
        ("DA_BuriedTreasuresIII", "S", Some("S"), Some("A"), Some("B"), "Item", "Massive early item tempo"),
        ("DA_TacticiansKitchen", "S", Some("S"), Some("S"), Some("A"), "Trait", "Random Emblem + Tactician's Cape"),
        ("DA_Flexible", "S", Some("S"), Some("A"), Some("B"), "Trait", "Emblems + teamwide HP scaling"),
        ("DA_ShoppingSpree", "S", Some("S"), Some("S"), Some("A"), "Econ", "Free rerolls on every level up"),
        ("DA_InvestedPlus", "S", Some("S"), Some("A"), None, "Econ", "High-gold reroll & Fast 9 tempo"),
        ("DA_InvestedPlusPlus", "S", Some("S"), Some("A"), None, "Econ", "Massive gold + free rerolls"),
        ("DA_BeltOverflow", "S", Some("A"), Some("S"), Some("S"), "Item", "Huge frontline HP scaling"),
        ("DA_LuckyGloves", "S", Some("A"), Some("S"), Some("S"), "Item", "Ideal Thief's Gloves rolls"),
        ("DA_LuckyGlovesPlus", "S", Some("A"), Some("S"), Some("S"), "Item", "Ideal Thief's Gloves rolls+"),
        ("DA_CursedCrown", "S", Some("S"), Some("S"), Some("A"), "Combat", "+2 team size high-cap board"),
        ("DA_GoldenEgg", "S", None, None, Some("S"), "Econ", "Massive late-game cashout"),
        ("DA_TheTraitTree", "S", Some("S"), Some("A"), None, "Trait", "Dual random Emblems"),
        ("DA_TheTraitTreePlus", "S", Some("S"), Some("A"), None, "Trait", "Dual random Emblems+"),
        // ── A-Tier Strong Picks ──────────────────────────────────────
        ("DA_BirthdayReunion", "A", Some("S"), Some("A"), Some("B"), "Econ", "Strong tempo & unit upgrades"),
        ("DA_TradeSector", "A", Some("S"), Some("A"), Some("B"), "Reroll", "Free reroll every round"),
        ("DA_TradeSectorPlus", "A", Some("S"), Some("A"), Some("B"), "Reroll", "Free reroll + bonus gold"),
        ("DA_PandorasItemsI", "A", Some("S"), Some("A"), Some("B"), "Item", "BIS item flexibility"),
        ("DA_PandorasItemsIIPlus", "A", Some("S"), Some("A"), Some("B"), "Item", "BIS completed item flexibility"),
        ("DA_PandorasItemsIII", "A", Some("S"), Some("A"), Some("B"), "Item", "Radiant BIS flexibility"),
        ("DA_PandorasBench", "A", Some("A"), Some("A"), Some("B"), "Reroll", "3-star 4-cost / reroll line"),
        ("DA_ClearMind", "A", Some("S"), Some("A"), None, "Econ", "Fast 8/9 tempo XP"),
        ("DA_ClutteredMind", "A", Some("S"), Some("A"), None, "Econ", "Fast 8 tempo with full bench"),
        ("DA_PatientStudy", "A", Some("S"), Some("A"), None, "Econ", "Loss-streak to Fast 8/9"),
        ("DA_SalvageBin", "A", Some("S"), Some("A"), Some("B"), "Item", "Flexible BIS item slam early"),
        ("DA_SalvageBinPlus", "A", Some("S"), Some("A"), Some("B"), "Item", "Flexible BIS item slam+"),
        ("DA_JeweledLotus_I", "A", Some("A"), Some("A"), Some("A"), "Combat", "Spell crit for carries"),
        ("DA_CelestialBlessingI", "A", Some("A"), Some("A"), Some("A"), "Combat", "Universal omnivamp + shield"),
        ("DA_CelestialBlessingII", "A", Some("A"), Some("S"), Some("S"), "Combat", "Strong omnivamp + shield"),
        ("DA_CelestialBlessingIII", "A", Some("A"), Some("S"), Some("S"), "Combat", "Massive omnivamp + shield"),
        ("DA_HealingOrbsI", "A", Some("A"), Some("A"), Some("B"), "Combat", "Frontline sustain in fights"),
        ("DA_HealingOrbsII", "A", Some("A"), Some("S"), Some("A"), "Combat", "Strong frontline sustain"),
        ("DA_Epoch", "A", Some("S"), Some("A"), None, "Econ", "Free XP + rerolls each stage"),
        ("DA_EpochPlus", "A", Some("S"), Some("A"), None, "Econ", "Free XP + rerolls each stage+"),
        ("DA_Slammin", "A", Some("S"), Some("A"), None, "Econ", "Winstreak XP when no bench items"),
        ("DA_SlamminPlus", "A", Some("S"), Some("A"), None, "Econ", "Winstreak XP + component"),
        ("DA_BranchingOut", "A", Some("S"), Some("A"), None, "Trait", "Random Emblem + Reforger"),
        ("DA_BranchingOutPlus", "A", Some("S"), Some("A"), None, "Trait", "Random Emblem + Reforger+"),
        ("DA_SpreadingRoots", "A", Some("S"), Some("A"), None, "Trait", "Multiple Emblems for verticals"),
        ("DA_SpreadingRootsPlus", "A", Some("S"), Some("A"), None, "Trait", "Multiple Emblems+"),
        ("DA_BigGrabBag", "A", Some("A"), Some("A"), Some("A"), "Item", "3 random components + gold"),
        ("DA_HeroicGrabBag", "A", Some("A"), Some("A"), Some("A"), "Econ", "Lesser Champion Duplicators + gold"),
        ("DA_HeroicGrabBagPlus", "A", Some("A"), Some("A"), Some("A"), "Econ", "Lesser Duplicators + gold+"),
        ("DA_ItemGrabBag", "A", Some("A"), Some("A"), Some("B"), "Item", "Random completed item"),
        ("DA_SmallGrabBag", "A", Some("A"), Some("B"), Some("B"), "Item", "Component + gold tempo"),
        ("DA_UrfsGrabBag", "A", Some("A"), Some("A"), Some("A"), "Trait", "Spatula + component"),
        ("DA_SwordOverflow", "A", Some("A"), Some("A"), Some("A"), "Item", "AD carry item tempo"),
        ("DA_WandOverflow", "A", Some("A"), Some("A"), Some("A"), "Item", "AP carry item tempo"),
        ("DA_LatentForge", "A", Some("S"), Some("A"), None, "Item", "Delayed Artifact anvil"),
        ("DA_RadiantRascal", "A", Some("A"), Some("A"), Some("A"), "Item", "Radiant Thief's Gloves"),
        ("DA_CallToChaos", "A", None, None, Some("S"), "Econ", "High-roll late game reward"),
        ("DA_BuildABud", "A", Some("S"), None, None, "Econ", "Instant 3-star 1-cost tempo"),
        ("DA_WorththeWait", "A", Some("S"), None, None, "Econ", "Free 1-cost copy every round"),
        ("DA_WorththeWaitII", "A", Some("S"), None, None, "Econ", "Free 2-cost copy every round"),
        ("DA_InvestmentStrategy", "A", Some("S"), Some("A"), None, "Combat", "Permanent HP from interest"),
        ("DA_InvestmentStrategyI", "A", Some("S"), Some("A"), None, "Combat", "Permanent HP from interest"),
        ("DA_CyberneticImplants_Gold", "A", Some("A"), Some("A"), Some("A"), "Combat", "AD + HP for itemized units"),
        ("DA_CyberneticUplink_Gold", "A", Some("A"), Some("A"), Some("A"), "Combat", "Mana + HP for itemized units"),
        ("DA_TonsOfStatsI", "A", Some("A"), Some("A"), Some("A"), "Combat", "All-around team stats"),
        ("DA_TonsOfStatsII", "A", Some("A"), Some("S"), Some("S"), "Combat", "Big all-around team stats"),
        ("DA_AllThatShimmers", "A", Some("S"), Some("A"), None, "Item", "Shimmerscale econ item"),
        ("DA_ShimmerscaleEssence", "A", Some("S"), Some("A"), None, "Item", "Shimmerscale econ tempo"),
        ("DA_ComponentQuest", "A", Some("S"), Some("A"), None, "Item", "Bonus components tempo"),
        ("DA_CookingPot", "A", Some("S"), Some("A"), None, "Combat", "Scaling frontline HP"),
        ("DA_BandOfThievesIIPlus", "A", Some("A"), Some("A"), Some("A"), "Item", "Dual Thief's Gloves tempo"),
        ("DA_BandOfThievesIIPlusPlus", "A", Some("A"), Some("A"), Some("A"), "Item", "Dual Thief's Gloves+"),
        ("DA_LateGameSpecialist", "A", Some("A"), Some("A"), None, "Econ", "Gold spike at Level 9"),
        ("DA_Hustler", "A", Some("S"), Some("B"), None, "Econ", "Aggressive winstreak tempo"),
        ("DA_SilverSpoon", "A", Some("S"), None, None, "Econ", "Fast early level tempo"),
        ("DA_CalculatedLoss", "A", Some("A"), Some("B"), None, "Econ", "Loss-streak gold + free shop"),
        ("DA_RollingForDays", "A", Some("A"), Some("A"), Some("B"), "Econ", "Free rerolls for reroll comps"),
        ("DA_TeamBuilding", "A", Some("A"), Some("A"), Some("B"), "Econ", "Lesser Duplicators for 3-star"),
        ("DA_DoubleTrouble", "A", Some("A"), Some("A"), Some("B"), "Combat", "Strong twin-unit reroll"),
        ("DA_GlassCannon_Gold", "A", Some("A"), Some("A"), Some("A"), "Combat", "High backline damage amp"),
        ("DA_GlassCannon_Silver", "A", Some("A"), Some("A"), Some("B"), "Combat", "Backline damage amp"),
        ("DA_PartialAscension", "A", Some("B"), Some("A"), Some("A"), "Combat", "Extended fight damage amp"),
        // ── B-Tier Solid / Situational ───────────────────────────────
        ("DA_MakeshiftArmorI", "B", Some("A"), Some("B"), Some("C"), "Combat", "Early frontline resists"),
        ("DA_MakeshiftArmorII", "B", Some("A"), Some("B"), Some("B"), "Combat", "Solid unitemized resists"),
        ("DA_YoungAndWildAndFree", "B", Some("A"), Some("B"), Some("B"), "Item", "Carousel priority + gold"),
        ("DA_Recombobulator", "B", None, Some("A"), Some("B"), "Econ", "High-roll board transform"),
        ("DA_Pilfer", "B", Some("A"), Some("B"), None, "Econ", "Free unit copies each round"),
        ("DA_NoScoutNoPivot", "B", Some("A"), None, None, "Combat", "Scaling stats for locked board"),
        ("DA_ConstructACompanion", "B", Some("B"), Some("A"), Some("B"), "Econ", "4-star 1-cost upgrade"),
        ("DA_Warpath", "B", Some("A"), Some("B"), None, "Combat", "Winstreak damage reward"),
        ("DA_StarOfTheShow", "B", Some("A"), Some("B"), Some("B"), "Combat", "Spotlight carry buff"),
        ("DA_SoulAwakening", "B", Some("B"), Some("A"), Some("A"), "Combat", "Scaling AD/AP + true damage"),
    ];

    let tx = conn.unchecked_transaction()?;
    for (api_name, tier, s21, s32, s42, category, notes) in starter {
        tx.execute(
            "INSERT OR IGNORE INTO augment_tiers
             (api_name, tier, stage_2_1, stage_3_2, stage_4_2, category, notes, source, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'starter-curated', datetime('now'))",
            params![api_name, tier, s21, s32, s42, category, notes],
        )?;
    }
    tx.commit()?;
    Ok(())
}
