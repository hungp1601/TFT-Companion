use std::collections::HashMap;
use super::matcher::clean_trait_token;
use super::{AugmentTierEntry, MetaComp, MetaCompBuild, MetaItem};

fn has_roman_tier_token(s: &str, token: &str) -> bool {
    let bytes = s.as_bytes();
    let mut offset = 0;
    while let Some(pos) = s[offset..].find(token) {
        let end = offset + pos + token.len();
        if end >= bytes.len() || !bytes[end].is_ascii_alphabetic() {
            return true;
        }
        offset += pos + 1;
    }
    false
}

pub(super) fn infer_augment_rarity(api_name: &str, icon: &str) -> String {
    let s = format!("{} {}", api_name, icon).to_lowercase();
    if has_roman_tier_token(&s, "_iii") || s.contains("prismatic") || s.contains("crown") || s.contains("3.png") {
        "Prismatic".into()
    } else if has_roman_tier_token(&s, "_ii") || s.contains("gold") || s.contains("crest") || s.contains("2.png") {
        "Gold".into()
    } else if has_roman_tier_token(&s, "_i") || s.contains("silver") || s.contains("1.png") {
        "Silver".into()
    } else {
        "Unknown".into()
    }
}

fn extract_cluster_id_from_value(root: &serde_json::Value) -> Option<String> {
    let val = root
        .get("cluster_id")
        .or_else(|| root.pointer("/results/data/cluster_id"))?;
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    val.as_i64().map(|n| n.to_string())
}

pub(super) fn parse_metatft_comps_with_cluster_id(
    raw: &str,
) -> Result<(String, Option<String>, Vec<MetaComp>), String> {
    let root: serde_json::Value = serde_json::from_str(raw)
        .map_err(|e| format!("Invalid MetaTFT JSON: {}", e))?;

    let root_cluster_id = extract_cluster_id_from_value(&root);
    let tft_set = root
        .get("tft_set")
        .and_then(|v| v.as_str())
        .unwrap_or("Unknown")
        .to_string();

    let cluster_details = root
        .pointer("/results/data/cluster_details")
        .and_then(|v| v.as_object())
        .ok_or("Missing results.data.cluster_details in MetaTFT response")?;

    let mut comps = Vec::with_capacity(cluster_details.len());
    for (cluster_id, obj) in cluster_details {
        let name = obj
            .get("name_string")
            .and_then(|v| v.as_str())
            .unwrap_or(cluster_id)
            .to_string();
        let units: Vec<String> = obj
            .get("units_string")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let traits: Vec<String> = obj
            .get("traits_string")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let avg_placement = obj
            .pointer("/overall/avg")
            .and_then(|v| v.as_f64())
            .unwrap_or(4.5);
        let pick_count = obj
            .pointer("/overall/count")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let levelling = obj
            .get("levelling")
            .and_then(|v| v.as_str())
            .unwrap_or("Standard")
            .to_string();

        let mut builds = Vec::new();
        if let Some(arr) = obj.get("builds").and_then(|v| v.as_array()) {
            for b in arr.iter().take(3) {
                let unit = b.get("unit").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let avg = b.get("avg").and_then(|v| v.as_f64()).unwrap_or(4.5);
                let items: Vec<String> = b
                    .get("buildName")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                if !unit.is_empty() {
                    builds.push(MetaCompBuild { unit, items, avg });
                }
            }
        }

        comps.push(MetaComp {
            cluster_id: cluster_id.clone(),
            name,
            tft_set: tft_set.clone(),
            units,
            traits,
            builds,
            avg_placement,
            pick_count,
            levelling,
            rank_avg: None,
        });
    }

    comps.sort_by(|a, b| {
        a.avg_placement
            .partial_cmp(&b.avg_placement)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    Ok((tft_set, root_cluster_id, comps))
}

/// Parse MetaTFT `comps_data?queue=1100` JSON into structured `MetaComp` entries.
#[cfg(test)]
pub fn parse_metatft_comps_json(raw: &str) -> Result<(String, Vec<MetaComp>), String> {
    let (tft_set, _, comps) = parse_metatft_comps_with_cluster_id(raw)?;
    Ok((tft_set, comps))
}

/// Overlay live `comps_stats` (`places: [p1..p8, total]`) onto parsed `MetaComp` entries
/// and re-sort by `avg_placement` ascending so stats match `metatft.com/comps` (`patch=current&days=3`).
pub fn apply_metatft_comps_stats(comps: &mut [MetaComp], raw_stats: &str) -> Result<usize, String> {
    let root: serde_json::Value = serde_json::from_str(raw_stats)
        .map_err(|e| format!("Invalid MetaTFT comps_stats JSON: {}", e))?;
    let results = root
        .get("results")
        .and_then(|v| v.as_array())
        .ok_or("Missing results array in MetaTFT comps_stats response")?;

    let mut stats_map: HashMap<String, (f64, i64)> = HashMap::with_capacity(results.len());
    for entry in results {
        let cluster = match entry.get("cluster") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("").trim().to_string(),
            Some(v) if v.is_i64() => v.as_i64().map(|n| n.to_string()).unwrap_or_default(),
            _ => String::new(),
        };
        if cluster.is_empty() {
            continue;
        }
        let Some(places) = entry.get("places").and_then(|v| v.as_array()) else {
            continue;
        };
        if places.len() < 9 {
            continue;
        }
        let total = places[8].as_i64().unwrap_or(0);
        if total <= 0 {
            continue;
        }
        let mut weighted_sum: f64 = 0.0;
        for (idx, p) in places.iter().take(8).enumerate() {
            let count = p.as_f64().unwrap_or(0.0);
            weighted_sum += ((idx + 1) as f64) * count;
        }
        let avg = ((weighted_sum / (total as f64)) * 100.0).round() / 100.0;
        stats_map.insert(cluster, (avg, total));
    }

    let mut updated = 0usize;
    for comp in comps.iter_mut() {
        if let Some(&(avg, count)) = stats_map.get(&comp.cluster_id) {
            comp.avg_placement = avg;
            comp.pick_count = count;
            updated += 1;
        }
    }

    comps.sort_by(|a, b| {
        a.avg_placement
            .partial_cmp(&b.avg_placement)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    Ok(updated)
}

/// Download URL of a Data Dragon file ("16.24.1/img/..."). Its server reads a plain `+` as a
/// space, so names such as `DA_AllThatShimmers+.png` need it encoded.
pub fn ddragon_file_url(path: &str) -> String {
    format!("https://ddragon.leagueoflegends.com/cdn/{}", path.replace('+', "%2B"))
}

/// Parse Riot Data Dragon `tft-augments.json` (only active current-set augments, ~90KB).
/// Returns map of `api_name -> (name, icon_url, description)`.
pub fn parse_ddragon_augments(
    raw: &str,
    dd_version: &str,
) -> Result<HashMap<String, (String, String, String)>, String> {
    let root: serde_json::Value = serde_json::from_str(raw)
        .map_err(|e| format!("Invalid Data Dragon JSON: {}", e))?;

    let data = root
        .get("data")
        .and_then(|v| v.as_object())
        .ok_or("Missing data object in Data Dragon tft-augments.json")?;

    let mut map = HashMap::with_capacity(data.len());
    for (api_name, obj) in data {
        let name = obj
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if api_name.is_empty() || name.is_empty() {
            continue;
        }
        let desc = obj
            .get("description")
            .or_else(|| obj.get("desc"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let img_full = obj
            .pointer("/image/full")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let icon = if img_full.is_empty() {
            String::new()
        } else {
            format!(
                "https://ddragon.leagueoflegends.com/cdn/{}/img/tft-augment/{}",
                dd_version, img_full
            )
        };
        map.insert(api_name.clone(), (name.to_string(), icon, desc));
    }

    Ok(map)
}

fn classify_item_type(item_name: &str) -> String {
    let lower = item_name.to_lowercase();
    if lower.contains("emblem") {
        "Emblem".into()
    } else if lower.contains("radiant") {
        "Radiant".into()
    } else if lower.contains("artifact") || lower.contains("ornn") {
        "Artifact".into()
    } else {
        "Craftable".into()
    }
}

/// Assign S/A/B/C/D tiers by percentile within each `item_type` group (`Craftable`, `Radiant`,
/// `Artifact`, `Emblem`) so Radiant/Emblem/completed items don't all clump into S-tier.
fn assign_relative_item_tiers(items: &mut [MetaItem]) {
    let mut by_type: HashMap<String, Vec<usize>> = HashMap::new();
    for (idx, it) in items.iter().enumerate() {
        by_type.entry(it.item_type.clone()).or_default().push(idx);
    }
    for indices in by_type.values_mut() {
        indices.sort_by(|&a, &b| {
            items[a]
                .avg_placement
                .partial_cmp(&items[b].avg_placement)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        let n = indices.len();
        if n == 0 {
            continue;
        }
        for (rank, &idx) in indices.iter().enumerate() {
            let pct = (rank as f64) / (n as f64);
            items[idx].tier = if pct < 0.15 {
                "S".into()
            } else if pct < 0.40 {
                "A".into()
            } else if pct < 0.70 {
                "B".into()
            } else if pct < 0.90 {
                "C".into()
            } else {
                "D".into()
            };
        }
    }
}

fn item_tier_from_avg(avg: f64) -> String {
    if avg <= 4.10 {
        "S".into()
    } else if avg <= 4.35 {
        "A".into()
    } else if avg <= 4.55 {
        "B".into()
    } else if avg <= 4.75 {
        "C".into()
    } else {
        "D".into()
    }
}

/// Newest in-game TFT patch MetaTFT has games for, e.g. "19.1c". MetaTFT stats JSON lists the
/// patches it aggregates under `games` (`patch` "19.1", `b_patch_version` "c"). TFT numbers its
/// patches on its own; the Data Dragon version ("16.24.1") follows the League client instead.
pub fn latest_metatft_patch(raw: &str) -> Option<String> {
    let root: serde_json::Value = serde_json::from_str(raw).ok()?;
    root.get("games")?
        .as_array()?
        .iter()
        .filter_map(|g| {
            let patch = g.get("patch")?.as_str()?.trim();
            let (major, minor) = patch.split_once('.')?;
            let key = (major.parse::<u32>().ok()?, minor.parse::<u32>().ok()?);
            let letter = g.get("b_patch_version").and_then(|v| v.as_str()).unwrap_or("").trim();
            Some((key, letter.to_string(), format!("{patch}{letter}")))
        })
        .max_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)))
        .map(|(_, _, label)| label)
}

/// Parse MetaTFT `tft-stat-api/items?queue=1100` JSON and pair with popular units from `comps`.
pub fn parse_metatft_items_json(raw: &str, comps: &[MetaComp]) -> Result<Vec<MetaItem>, String> {
    let root: serde_json::Value = serde_json::from_str(raw)
        .map_err(|e| format!("Invalid MetaTFT items JSON: {}", e))?;
    let results = root
        .get("results")
        .and_then(|v| v.as_array())
        .ok_or("Missing results array in MetaTFT items response")?;

    // Build item -> Vec<(unit, weight)> from MetaTFT comp builds
    let mut item_unit_weights: HashMap<String, HashMap<String, i64>> = HashMap::new();
    for comp in comps {
        for build in &comp.builds {
            for item_id in &build.items {
                *item_unit_weights
                    .entry(item_id.clone())
                    .or_default()
                    .entry(build.unit.clone())
                    .or_insert(0) += comp.pick_count.max(1);
            }
        }
    }

    let mut items = Vec::with_capacity(results.len());
    for entry in results {
        let item_name = entry
            .get("itemName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if item_name.is_empty()
            || item_name.starts_with("DA_18_")
            || item_name.contains("Potion18")
        {
            continue;
        }
        let Some(places) = entry.get("places").and_then(|v| v.as_array()) else {
            continue;
        };
        if places.len() < 8 {
            continue;
        }
        let counts: Vec<i64> = places.iter().map(|v| v.as_i64().unwrap_or(0)).collect();
        let total: i64 = counts.iter().sum();
        if total < 20 {
            continue;
        }
        let weighted_sum: f64 = counts
            .iter()
            .enumerate()
            .map(|(i, &c)| (i as f64 + 1.0) * (c as f64))
            .sum();
        let avg_placement = weighted_sum / (total as f64);
        let win_rate = (counts[0] as f64 / total as f64) * 100.0;
        let top4: i64 = counts.iter().take(4).sum();
        let top4_rate = (top4 as f64 / total as f64) * 100.0;

        // Top 5 recommended units from comp builds (fallback: Radiant -> base item, Emblem -> trait comps)
        let mut unit_scores: Vec<(String, i64)> = item_unit_weights
            .get(&item_name)
            .or_else(|| {
                item_name
                    .strip_suffix("_Radiant")
                    .and_then(|base| item_unit_weights.get(base))
            })
            .map(|m| m.iter().map(|(u, &w)| (u.clone(), w)).collect())
            .unwrap_or_default();

        if unit_scores.is_empty() && item_name.to_lowercase().contains("emblem") {
            let needle = clean_trait_token(&item_name.replace("Emblem", ""));
            if needle.len() >= 3 {
                let mut map: HashMap<String, i64> = HashMap::new();
                for comp in comps {
                    let has_trait = comp.traits.iter().any(|t| clean_trait_token(t).contains(&needle));
                    if has_trait {
                        for u in comp.units.iter().take(5) {
                            *map.entry(u.clone()).or_insert(0) += comp.pick_count.max(1);
                        }
                    }
                }
                unit_scores = map.into_iter().collect();
            }
        }

        unit_scores.sort_by(|a, b| b.1.cmp(&a.1));
        let popular_units: Vec<String> = unit_scores.into_iter().take(5).map(|(u, _)| u).collect();

        items.push(MetaItem {
            tier: item_tier_from_avg(avg_placement),
            item_type: classify_item_type(&item_name),
            item_name,
            name_en: String::new(),
            name_vi: String::new(),
            name_ko: String::new(),
            avg_placement,
            win_rate,
            top4_rate,
            frequency: total,
            popular_units,
        });
    }

    assign_relative_item_tiers(&mut items);

    items.sort_by(|a, b| {
        a.avg_placement
            .partial_cmp(&b.avg_placement)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    Ok(items)
}

/// Fetch top 5 popular Set 19 units for an item via MetaTFT `item_detail` API.

pub fn parse_metatft_augment_tiers_json(raw: &str) -> Result<Vec<AugmentTierEntry>, String> {
    let root: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("Invalid MetaTFT augment tiers JSON: {}", e))?;

    let tier_list = root
        .pointer("/content/content/tierList")
        .and_then(|v| v.as_array())
        .ok_or("Missing content.content.tierList in MetaTFT augment tiers response")?;

    let tags_obj = root.get("tags").and_then(|v| v.as_object());
    let mut entries = Vec::new();

    for group in tier_list {
        let label = group
            .get("label")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_uppercase();
        if !matches!(label.as_str(), "S" | "A" | "B" | "C" | "D") {
            continue;
        }
        let Some(items) = group.get("content").and_then(|v| v.as_array()) else {
            continue;
        };
        for item in items {
            let Some(id) = item.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            if id.is_empty() {
                continue;
            }
            let tag_str = tags_obj
                .and_then(|m| m.get(id))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let tag_lower = tag_str.to_lowercase();
            let category = if tag_lower.contains("reroll") {
                "Reroll"
            } else if tag_lower.contains("econ") {
                "Econ"
            } else if tag_lower.contains("item") {
                "Item"
            } else if tag_lower.contains("trait") {
                "Trait"
            } else if tag_lower.contains("combat") {
                "Combat"
            } else {
                ""
            };
            entries.push(AugmentTierEntry {
                api_name: id.to_string(),
                tier: label.clone(),
                stage_2_1: None,
                stage_3_2: None,
                stage_4_2: None,
                category: category.to_string(),
                notes: String::new(),
                source: "metatft-curated".into(),
            });
        }
    }

    Ok(entries)
}

