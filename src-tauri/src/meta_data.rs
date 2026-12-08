use crate::hlog;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock, RwLock};

pub const METATFT_COMPS_URL: &str = "https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100";
pub const METATFT_COMPS_STATS_URL: &str = "https://api-hc.metatft.com/tft-comps-api/comps_stats";
pub const METATFT_ITEMS_URL: &str = "https://api-hc.metatft.com/tft-stat-api/items?queue=1100";
pub const METATFT_AUGMENT_TIERS_URL: &str = "https://api-hc.metatft.com/tft-stat-api/augments_tiers";
pub const DDRAGON_VERSIONS_URL: &str = "https://ddragon.leagueoflegends.com/api/versions.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AugmentDictEntry {
    pub api_name: String,
    pub name_en: String,
    pub name_vi: String,
    pub desc_en: String,
    pub desc_vi: String,
    pub icon: String,
    pub tier_type: String, // "Silver" | "Gold" | "Prismatic" | "Unknown"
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetaItem {
    pub item_name: String,
    #[serde(default)]
    pub name_en: String,
    #[serde(default)]
    pub name_vi: String,
    pub tier: String,      // "S" | "A" | "B" | "C" | "D"
    pub item_type: String, // "Emblem" | "Radiant" | "Artifact" | "Craftable"
    pub avg_placement: f64,
    pub win_rate: f64,
    pub top4_rate: f64,
    pub frequency: i64,
    pub popular_units: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncMetaResult {
    pub comps_synced: usize,
    pub augments_synced: usize,
    pub items_synced: usize,
    pub tft_set: String,
    pub errors: Vec<String>,
}

fn infer_augment_rarity(api_name: &str, icon: &str) -> String {
    let s = format!("{} {}", api_name, icon).to_lowercase();
    if s.contains("_iii") || s.contains("prismatic") || s.contains("crown") || s.contains("3.png") {
        "Prismatic".into()
    } else if s.contains("_ii") || s.contains("gold") || s.contains("crest") || s.contains("2.png") {
        "Gold".into()
    } else if s.contains("_i") || s.contains("silver") || s.contains("1.png") {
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

fn parse_metatft_comps_with_cluster_id(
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
pub fn parse_metatft_comps_json(raw: &str) -> Result<(String, Vec<MetaComp>), String> {
    let (tft_set, _, comps) = parse_metatft_comps_with_cluster_id(raw)?;
    Ok((tft_set, comps))
}

/// Extract root `cluster_id` (e.g. `"430"`) from MetaTFT `comps_data` JSON.
pub fn extract_metatft_cluster_id(raw: &str) -> Option<String> {
    let root: serde_json::Value = serde_json::from_str(raw).ok()?;
    extract_cluster_id_from_value(&root)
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
async fn fetch_item_popular_units(client: &reqwest::Client, item_name: &str) -> Vec<String> {
    let url = format!(
        "https://api-hc.metatft.com/tft-stat-api/item_detail?itemName={}&queue=1100",
        item_name
    );
    let Ok(resp) = client.get(&url).send().await else {
        return vec![];
    };
    if !resp.status().is_success() {
        return vec![];
    }
    let Ok(body) = resp.text().await else {
        return vec![];
    };
    let Ok(root) = serde_json::from_str::<serde_json::Value>(&body) else {
        return vec![];
    };
    let Some(units) = root.get("units").and_then(|v| v.as_array()) else {
        return vec![];
    };

    let mut scored: Vec<(String, i64)> = units
        .iter()
        .filter_map(|u| {
            let name = u.get("unit").and_then(|v| v.as_str())?;
            // Skip stale Set 18 units from rolling 3-day window
            if name.starts_with("DA_18_") || name.ends_with("18") {
                return None;
            }
            let total: i64 = u
                .get("places")
                .and_then(|v| v.as_array())?
                .iter()
                .map(|p| p.as_i64().unwrap_or(0))
                .sum();
            if total < 10 {
                return None;
            }
            Some((name.to_string(), total))
        })
        .collect();

    scored.sort_by(|a, b| b.1.cmp(&a.1));
    scored.into_iter().take(5).map(|(u, _)| u).collect()
}

/// Fetch MetaTFT comps_data, MetaTFT items stats, and Riot Data Dragon active-set augment dictionaries (EN + VI),
/// then persist to SQLite.
pub async fn sync_all_meta_data(conn: &std::sync::Mutex<Connection>) -> SyncMetaResult {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("HexForge-Companion/0.6.1")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let mut errors = Vec::new();
    let mut comps_synced = 0usize;
    let mut augments_synced = 0usize;
    let mut items_synced = 0usize;
    let mut tft_set = String::from("Unknown");
    let mut parsed_comps: Vec<MetaComp> = Vec::new();

    // Step 1: Fetch MetaTFT comps_data + MetaTFT items + Data Dragon latest version in parallel
    let (comps_res, items_res, ver_res) = tokio::join!(
        client.get(METATFT_COMPS_URL).send(),
        client.get(METATFT_ITEMS_URL).send(),
        client.get(DDRAGON_VERSIONS_URL).send(),
    );

    // Process MetaTFT comps_data + live comps_stats (patch=current&days=3)
    match comps_res {
        Ok(resp) if resp.status().is_success() => match resp.text().await {
            Ok(body) => match parse_metatft_comps_with_cluster_id(&body) {
                Ok((set_name, root_cluster_id, mut comps)) => {
                    tft_set = set_name;
                    let mut stats_url = format!(
                        "{}?queue=1100&patch=current&days=3",
                        METATFT_COMPS_STATS_URL
                    );
                    if let Some(cid) = root_cluster_id {
                        stats_url.push_str(&format!("&cluster_id={}", cid));
                    }
                    match client.get(&stats_url).send().await {
                        Ok(sr) if sr.status().is_success() => {
                            if let Ok(stats_body) = sr.text().await {
                                match apply_metatft_comps_stats(&mut comps, &stats_body) {
                                    Ok(n) => hlog!("Applied live MetaTFT comps_stats to {} comps", n),
                                    Err(e) => errors.push(e),
                                }
                            }
                        }
                        Ok(sr) => errors.push(format!("MetaTFT stats HTTP {}", sr.status())),
                        Err(e) => errors.push(format!("MetaTFT stats failed: {}", e)),
                    }
                    if let Ok(db) = conn.lock() {
                        if let Err(e) = save_meta_comps(&db, &comps) {
                            errors.push(format!("Save comps failed: {}", e));
                        } else {
                            comps_synced = comps.len();
                        }
                    }
                    parsed_comps = comps;
                }
                Err(e) => errors.push(e),
            },
            Err(e) => errors.push(format!("Read MetaTFT body failed: {}", e)),
        },
        Ok(resp) => errors.push(format!("MetaTFT HTTP {}", resp.status())),
        Err(e) => errors.push(format!("MetaTFT request failed: {}", e)),
    }

    // Resolve latest Data Dragon patch version (e.g. "16.23.1")
    let dd_version = match ver_res {
        Ok(r) if r.status().is_success() => r
            .json::<Vec<String>>()
            .await
            .ok()
            .and_then(|v| v.into_iter().next())
            .unwrap_or_else(|| "16.23.1".into()),
        _ => "16.23.1".into(),
    };

    // Fetch Data Dragon EN + VI augments AND items in parallel (~270KB total)
    let aug_en_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/en_US/tft-augments.json",
        dd_version
    );
    let aug_vi_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/vi_VN/tft-augments.json",
        dd_version
    );
    let item_en_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/en_US/tft-item.json",
        dd_version
    );
    let item_vi_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/vi_VN/tft-item.json",
        dd_version
    );
    let (en_res, vi_res, dd_item_en_res, dd_item_vi_res) = tokio::join!(
        client.get(&aug_en_url).send(),
        client.get(&aug_vi_url).send(),
        client.get(&item_en_url).send(),
        client.get(&item_vi_url).send(),
    );

    let dd_item_en = match dd_item_en_res {
        Ok(r) if r.status().is_success() => r
            .text()
            .await
            .ok()
            .and_then(|t| parse_ddragon_augments(&t, &dd_version).ok())
            .unwrap_or_default(),
        _ => HashMap::new(),
    };
    let dd_item_vi = match dd_item_vi_res {
        Ok(r) if r.status().is_success() => r
            .text()
            .await
            .ok()
            .and_then(|t| parse_ddragon_augments(&t, &dd_version).ok())
            .unwrap_or_default(),
        _ => HashMap::new(),
    };

    // Process MetaTFT items tier list + enrich Artifacts/items missing popular_units via item_detail
    match items_res {
        Ok(resp) if resp.status().is_success() => match resp.text().await {
            Ok(body) => match parse_metatft_items_json(&body, &parsed_comps) {
                Ok(mut items) => {
                    for it in &mut items {
                        if let Some((n_en, _, _)) = dd_item_en.get(&it.item_name) {
                            it.name_en = n_en.clone();
                        }
                        if let Some((n_vi, _, _)) = dd_item_vi.get(&it.item_name) {
                            it.name_vi = n_vi.clone();
                        }
                    }

                    // Identify items (mainly 32 Artifacts) without popular_units and fetch in parallel batches of 8
                    let missing_indices: Vec<(usize, String)> = items
                        .iter()
                        .enumerate()
                        .filter(|(_, it)| it.popular_units.is_empty())
                        .map(|(i, it)| (i, it.item_name.clone()))
                        .collect();

                    for chunk in missing_indices.chunks(8) {
                        let mut join_set = tokio::task::JoinSet::new();
                        for (idx, name) in chunk {
                            let c = client.clone();
                            let i = *idx;
                            let n = name.clone();
                            join_set.spawn(async move {
                                let units = fetch_item_popular_units(&c, &n).await;
                                (i, units)
                            });
                        }
                        while let Some(res) = join_set.join_next().await {
                            if let Ok((idx, units)) = res {
                                if !units.is_empty() {
                                    items[idx].popular_units = units;
                                }
                            }
                        }
                    }

                    if let Ok(db) = conn.lock() {
                        if let Err(e) = save_meta_items(&db, &items) {
                            errors.push(format!("Save items failed: {}", e));
                        } else {
                            items_synced = items.len();
                        }
                    }
                }
                Err(e) => errors.push(e),
            },
            Err(e) => errors.push(format!("Read MetaTFT items body failed: {}", e)),
        },
        Ok(resp) => errors.push(format!("MetaTFT items HTTP {}", resp.status())),
        Err(e) => errors.push(format!("MetaTFT items request failed: {}", e)),
    }

    let en_map = match en_res {
        Ok(r) if r.status().is_success() => match r.text().await {
            Ok(t) => parse_ddragon_augments(&t, &dd_version).unwrap_or_default(),
            Err(_) => HashMap::new(),
        },
        _ => {
            errors.push(format!("Failed to fetch Data Dragon {} en_US augments", dd_version));
            HashMap::new()
        }
    };

    let vi_map = match vi_res {
        Ok(r) if r.status().is_success() => match r.text().await {
            Ok(t) => parse_ddragon_augments(&t, &dd_version).unwrap_or_default(),
            Err(_) => HashMap::new(),
        },
        _ => {
            errors.push(format!("Failed to fetch Data Dragon {} vi_VN augments", dd_version));
            HashMap::new()
        }
    };

    if !en_map.is_empty() || !vi_map.is_empty() {
        let mut merged: HashMap<String, AugmentDictEntry> = HashMap::new();
        for (api_name, (name_en, icon, desc_en)) in en_map {
            let tier_type = infer_augment_rarity(&api_name, &icon);
            merged.insert(
                api_name.clone(),
                AugmentDictEntry {
                    api_name,
                    name_en,
                    name_vi: String::new(),
                    desc_en,
                    desc_vi: String::new(),
                    icon,
                    tier_type,
                },
            );
        }
        for (api_name, (name_vi, icon, desc_vi)) in vi_map {
            merged
                .entry(api_name.clone())
                .and_modify(|e| {
                    e.name_vi = name_vi.clone();
                    if !desc_vi.is_empty() {
                        e.desc_vi = desc_vi.clone();
                    }
                    if e.icon.is_empty() {
                        e.icon = icon.clone();
                    }
                })
                .or_insert_with(|| {
                    let tier_type = infer_augment_rarity(&api_name, &icon);
                    AugmentDictEntry {
                        api_name,
                        name_en: String::new(),
                        name_vi,
                        desc_en: String::new(),
                        desc_vi,
                        icon,
                        tier_type,
                    }
                });
        }

        let entries: Vec<AugmentDictEntry> = merged.into_values().collect();
        if let Ok(db) = conn.lock() {
            // Replace old-set dictionary with clean active-set augments
            let _ = db.execute("DELETE FROM augments_dict", []);
            if let Err(e) = save_augments_dict(&db, &entries) {
                errors.push(format!("Save augments dict failed: {}", e));
            } else {
                augments_synced = entries.len();
            }
        }
    }

    // 4. Live MetaTFT Curated Augment Tier List (361 Set 19 augments, qualitative S/A/B/C/D only — Riot compliant)
    let mut tiers_synced = 0usize;
    match client.get(METATFT_AUGMENT_TIERS_URL).send().await {
        Ok(resp) if resp.status().is_success() => match resp.text().await {
            Ok(body) => match parse_metatft_augment_tiers_json(&body) {
                Ok(tiers) if !tiers.is_empty() => {
                    if let Ok(db) = conn.lock() {
                        match save_augment_tiers(&db, &tiers) {
                            Ok(n) => tiers_synced = n,
                            Err(e) => errors.push(format!("Save augment tiers failed: {}", e)),
                        }
                    }
                }
                Ok(_) => {}
                Err(e) => errors.push(format!("Parse MetaTFT augment tiers failed: {}", e)),
            },
            Err(e) => errors.push(format!("Read MetaTFT augment tiers body failed: {}", e)),
        },
        Ok(resp) => errors.push(format!("MetaTFT augment tiers HTTP {}", resp.status())),
        Err(e) => errors.push(format!("MetaTFT augment tiers network error: {}", e)),
    }

    invalidate_meta_cache();

    hlog!(
        "Meta sync complete — set={}, patch={}, comps={}, augments={}, tiers={}, errors={}",
        tft_set,
        dd_version,
        comps_synced,
        augments_synced,
        tiers_synced,
        errors.len()
    );

    SyncMetaResult {
        comps_synced,
        augments_synced,
        items_synced,
        tft_set: format!("{} (Patch {})", tft_set, dd_version),
        errors,
    }
}

pub fn save_meta_items(conn: &Connection, items: &[MetaItem]) -> Result<(), rusqlite::Error> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM meta_items", [])?;
    for it in items {
        tx.execute(
            "INSERT OR REPLACE INTO meta_items
             (item_name, name_en, name_vi, tier, item_type, avg_placement, win_rate, top4_rate, frequency, popular_units_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, datetime('now'))",
            params![
                it.item_name,
                it.name_en,
                it.name_vi,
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
pub fn is_meta_cache_stale(conn: &Connection, max_age_mins: i64) -> bool {
    let tables = ["meta_comps", "meta_items", "augments_dict"];
    for tbl in tables {
        let sql = format!(
            "SELECT COUNT(*), MAX(updated_at) FROM {}",
            tbl
        );
        let row: Result<(i64, Option<String>), _> =
            conn.query_row(&sql, [], |r| Ok((r.get(0)?, r.get(1)?)));
        match row {
            Ok((count, Some(_))) if count > 0 => {
                let stale_sql = format!(
                    "SELECT CASE WHEN MAX(updated_at) < datetime('now', '-{} minutes') THEN 1 ELSE 0 END FROM {}",
                    max_age_mins, tbl
                );
                let is_old: i64 = conn.query_row(&stale_sql, [], |r| r.get(0)).unwrap_or(1);
                if is_old == 1 {
                    return true;
                }
            }
            _ => return true,
        }
    }
    // Trigger immediate sync if live MetaTFT curated augment tiers haven't been fetched yet
    let curated_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM augment_tiers WHERE source = 'metatft-curated'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if curated_count == 0 {
        return true;
    }
    // Trigger immediate sync if augment descriptions haven't been populated yet (needed for playstyle classification)
    let desc_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM augments_dict WHERE desc_en != ''",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if desc_count == 0 {
        return true;
    }
    false
}

/// Parse MetaTFT's curated qualitative Augment Tier List (`/tft-stat-api/augments_tiers`).
/// Contains editorial S/A/B/C/D tiers only (no win-rate or placement numbers).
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

pub fn load_meta_items(conn: &Connection, limit: usize) -> Result<Vec<MetaItem>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT item_name, name_en, name_vi, tier, item_type, avg_placement, win_rate, top4_rate, frequency, popular_units_json
         FROM meta_items
         ORDER BY avg_placement ASC
         LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit as i64], |row| {
        let units_str: String = row.get(9)?;
        Ok(MetaItem {
            item_name: row.get(0)?,
            name_en: row.get(1)?,
            name_vi: row.get(2)?,
            tier: row.get(3)?,
            item_type: row.get(4)?,
            avg_placement: row.get(5)?,
            win_rate: row.get(6)?,
            top4_rate: row.get(7)?,
            frequency: row.get(8)?,
            popular_units: serde_json::from_str(&units_str).unwrap_or_default(),
        })
    })?;
    rows.collect()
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
         FROM meta_comps
         ORDER BY avg_placement ASC
         LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit as i64], |row| {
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
        })
    })?;
    rows.collect()
}

pub fn save_augments_dict(conn: &Connection, entries: &[AugmentDictEntry]) -> Result<(), rusqlite::Error> {
    let tx = conn.unchecked_transaction()?;
    for e in entries {
        tx.execute(
            "INSERT OR REPLACE INTO augments_dict
             (api_name, name_en, name_vi, desc_en, desc_vi, icon, tier_type, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, datetime('now'))",
            params![e.api_name, e.name_en, e.name_vi, e.desc_en, e.desc_vi, e.icon, e.tier_type],
        )?;
    }
    tx.commit()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetaAugmentRow {
    pub api_name: String,
    pub name_en: String,
    pub name_vi: String,
    pub icon: String,
    pub rarity: String,
    pub tier: String,
    pub category: String,
}

/// Load Set 19 augments joined with curated qualitative tiers (`S/A/B/C/D`, no stats).
pub fn load_meta_augments(conn: &Connection) -> Result<Vec<MetaAugmentRow>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT d.api_name, d.name_en, d.name_vi, d.icon, d.tier_type,
                COALESCE(t.tier, 'B') AS tier,
                COALESCE(t.category, '') AS category
         FROM augments_dict d
         LEFT JOIN augment_tiers t ON d.api_name = t.api_name
         ORDER BY
           CASE COALESCE(t.tier, 'B')
             WHEN 'S' THEN 0
             WHEN 'A' THEN 1
             WHEN 'B' THEN 2
             WHEN 'C' THEN 3
             WHEN 'D' THEN 4
             ELSE 5
           END ASC,
           d.name_en ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(MetaAugmentRow {
            api_name: row.get(0)?,
            name_en: row.get(1)?,
            name_vi: row.get(2)?,
            icon: row.get(3)?,
            rarity: row.get(4)?,
            tier: row.get(5)?,
            category: row.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn load_augments_dict(conn: &Connection) -> Result<Vec<AugmentDictEntry>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT api_name, name_en, name_vi, desc_en, desc_vi, icon, tier_type FROM augments_dict",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(AugmentDictEntry {
            api_name: row.get(0)?,
            name_en: row.get(1)?,
            name_vi: row.get(2)?,
            desc_en: row.get(3)?,
            desc_vi: row.get(4)?,
            icon: row.get(5)?,
            tier_type: row.get(6)?,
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

/// Find top matching meta comps when an augment references a trait (e.g. Emblem / Crest / Crown).
pub fn find_related_comps(aug_api_name: &str, aug_name_en: &str, comps: &[MetaComp]) -> Vec<String> {
    let needle = format!("{} {}", aug_api_name, aug_name_en).to_lowercase();
    let mut matched = Vec::new();
    for comp in comps {
        let hit = comp.traits.iter().any(|t| {
            let cleaned = clean_trait_token(t);
            cleaned.len() >= 4 && needle.contains(&cleaned)
        });
        if hit {
            matched.push(format!("{} (Avg {:.2} • {})", comp.name, comp.avg_placement, comp.levelling));
            if matched.len() >= 2 {
                break;
            }
        }
    }
    matched
}

/// Find top 5 recommended Set 19 champion IDs ("Popular with") for an augment.
/// Prioritizes carries from comps matching the augment's trait; falls back to top meta carries
/// matching the augment's playstyle (Fast 8 / Reroll / general top comps).
pub fn find_related_units(
    aug_api_name: &str,
    aug_name_en: &str,
    category: &str,
    comps: &[MetaComp],
) -> Vec<String> {
    let needle = format!("{} {}", aug_api_name, aug_name_en).to_lowercase();
    let mut unit_weights: HashMap<String, i64> = HashMap::new();

    // 1. Direct trait match (Emblem / Crest / Crown / Trait augments)
    for comp in comps {
        let hit = comp.traits.iter().any(|t| {
            let cleaned = clean_trait_token(t);
            cleaned.len() >= 4 && needle.contains(&cleaned)
        });
        if hit {
            for b in &comp.builds {
                *unit_weights.entry(b.unit.clone()).or_insert(0) += comp.pick_count.max(1) * 2;
            }
            for u in comp.units.iter().take(5) {
                *unit_weights.entry(u.clone()).or_insert(0) += comp.pick_count.max(1);
            }
        }
    }

    // 2. Playstyle fallback (Econ -> Fast 8/9 carries; otherwise top S-tier meta carries)
    if unit_weights.is_empty() {
        let want_fast = category.eq_ignore_ascii_case("Econ")
            || needle.contains("xp")
            || needle.contains("level")
            || needle.contains("rich");
        for comp in comps.iter().take(18) {
            if want_fast && !comp.levelling.to_lowercase().contains("fast") {
                continue;
            }
            for b in comp.builds.iter().take(2) {
                *unit_weights.entry(b.unit.clone()).or_insert(0) += comp.pick_count.max(1);
            }
        }
    }

    // 3. Final fallback: top carries across top 10 comps
    if unit_weights.is_empty() {
        for comp in comps.iter().take(10) {
            for b in comp.builds.iter().take(2) {
                *unit_weights.entry(b.unit.clone()).or_insert(0) += comp.pick_count.max(1);
            }
        }
    }

    let mut scored: Vec<(String, i64)> = unit_weights.into_iter().collect();
    scored.sort_by(|a, b| b.1.cmp(&a.1));
    scored.into_iter().take(5).map(|(u, _)| u).collect()
}

fn clean_trait_token(raw: &str) -> String {
    let no_tier = raw.rsplit_once('_').map(|(a, _)| a).unwrap_or(raw);
    let no_prefix = no_tier.split_once('_').map(|(_, b)| b).unwrap_or(no_tier);
    no_prefix
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .collect::<String>()
        .to_lowercase()
}

/// Normalize text for fuzzy matching (lowercase + strip Vietnamese diacritics & punctuation).
pub fn normalize_for_match(input: &str) -> String {
    input
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'à' | 'á' | 'ạ' | 'ả' | 'ã' | 'â' | 'ầ' | 'ấ' | 'ậ' | 'ẩ' | 'ẫ' | 'ă' | 'ằ' | 'ắ' | 'ặ' | 'ẳ' | 'ẵ' => 'a',
            'è' | 'é' | 'ẹ' | 'ẻ' | 'ẽ' | 'ê' | 'ề' | 'ế' | 'ệ' | 'ể' | 'ễ' => 'e',
            'ì' | 'í' | 'ị' | 'ỉ' | 'ĩ' => 'i',
            'ò' | 'ó' | 'ọ' | 'ỏ' | 'õ' | 'ô' | 'ồ' | 'ố' | 'ộ' | 'ổ' | 'ỗ' | 'ơ' | 'ờ' | 'ớ' | 'ợ' | 'ở' | 'ỡ' => 'o',
            'ù' | 'ú' | 'ụ' | 'ủ' | 'ũ' | 'ư' | 'ừ' | 'ứ' | 'ự' | 'ử' | 'ữ' => 'u',
            'ỳ' | 'ý' | 'ỵ' | 'ỷ' | 'ỹ' => 'y',
            'đ' => 'd',
            c if c.is_ascii_alphanumeric() || c == ' ' => c,
            _ => ' ',
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Pre-normalized dictionary entry cached in RAM to avoid repeated SQLite reads
/// and repeated Vietnamese diacritic normalization on every OCR scan.
#[derive(Debug, Clone)]
pub struct CachedAugmentEntry {
    pub entry: AugmentDictEntry,
    pub norm_vi: String,
    pub norm_en: String,
}

#[derive(Debug, Clone)]
pub struct CachedMetaItem {
    pub item: MetaItem,
    pub norm_vi: String,
    pub norm_en: String,
}

#[derive(Debug, Clone)]
pub struct MetaCacheSnapshot {
    pub dict: Vec<CachedAugmentEntry>,
    pub tiers: HashMap<String, AugmentTierEntry>,
    pub comps: Vec<MetaComp>,
    pub items: Vec<CachedMetaItem>,
}

static META_CACHE: OnceLock<RwLock<Option<Arc<MetaCacheSnapshot>>>> = OnceLock::new();

fn cache_cell() -> &'static RwLock<Option<Arc<MetaCacheSnapshot>>> {
    META_CACHE.get_or_init(|| RwLock::new(None))
}

/// Clear the in-memory meta cache (called after sync_meta_data or import_augment_tiers).
pub fn invalidate_meta_cache() {
    if let Ok(mut guard) = cache_cell().write() {
        *guard = None;
    }
}

/// Return the cached snapshot from RAM, loading from SQLite only once on cache miss.
pub fn get_or_load_meta_cache(db: &std::sync::Mutex<Connection>) -> Arc<MetaCacheSnapshot> {
    if let Ok(guard) = cache_cell().read() {
        if let Some(ref snap) = *guard {
            return Arc::clone(snap);
        }
    }

    let (dict_raw, tiers, comps, items_raw) = match db.lock() {
        Ok(conn) => (
            load_augments_dict(&conn).unwrap_or_default(),
            load_augment_tiers_map(&conn).unwrap_or_default(),
            load_meta_comps(&conn, 65).unwrap_or_default(),
            load_meta_items(&conn, 250).unwrap_or_default(),
        ),
        Err(_) => (vec![], HashMap::new(), vec![], vec![]),
    };

    let dict = dict_raw
        .into_iter()
        .map(|entry| {
            let norm_vi = normalize_for_match(&entry.name_vi);
            let norm_en = normalize_for_match(&entry.name_en);
            CachedAugmentEntry {
                entry,
                norm_vi,
                norm_en,
            }
        })
        .collect();

    let items = items_raw
        .into_iter()
        .map(|item| {
            let norm_vi = normalize_for_match(&item.name_vi);
            let norm_en = normalize_for_match(&item.name_en);
            CachedMetaItem {
                item,
                norm_vi,
                norm_en,
            }
        })
        .collect();

    let snap = Arc::new(MetaCacheSnapshot {
        dict,
        tiers,
        comps,
        items,
    });
    if let Ok(mut guard) = cache_cell().write() {
        *guard = Some(Arc::clone(&snap));
    }
    snap
}

fn score_normalized_match(norm_query: &str, norm_cand: &str) -> f64 {
    if norm_cand.is_empty() {
        return 0.0;
    }
    if norm_query == norm_cand {
        return 1.0;
    }
    let min_len = norm_query.len().min(norm_cand.len()) as f64;
    let max_len = norm_query.len().max(norm_cand.len()) as f64;
    let ratio = min_len / max_len;

    if norm_query.starts_with(norm_cand) && norm_cand.len() >= 5 && ratio >= 0.60 {
        return 0.88 + 0.10 * ratio;
    }
    if (norm_query.contains(norm_cand) || norm_cand.contains(norm_query))
        && min_len >= 5.0
        && ratio >= 0.55
    {
        return 0.82 + 0.12 * ratio;
    }
    strsim::jaro_winkler(norm_query, norm_cand)
}

/// Fast fuzzy-match OCR text against cached Set 19 MetaItems (for Item Anvil / Armory overlay).
pub fn match_item_cached<'a>(
    ocr_text: &str,
    items: &'a [CachedMetaItem],
) -> Option<(&'a MetaItem, f64)> {
    let norm_query = normalize_for_match(ocr_text);
    if norm_query.len() < 3 {
        return None;
    }

    let mut best: Option<(&MetaItem, f64)> = None;
    for cached in items {
        for norm_cand in [&cached.norm_vi, &cached.norm_en] {
            let score = score_normalized_match(&norm_query, norm_cand);
            if score >= 0.78 && best.map(|(_, s)| score > s).unwrap_or(true) {
                best = Some((&cached.item, score));
            }
        }
    }
    best
}

/// Fast fuzzy-match using pre-normalized RAM cache (<0.1ms per query).
pub fn match_augment_cached<'a>(
    ocr_text: &str,
    dict: &'a [CachedAugmentEntry],
) -> Option<(&'a AugmentDictEntry, f64)> {
    let norm_query = normalize_for_match(ocr_text);
    if norm_query.len() < 3 {
        return None;
    }

    let mut best: Option<(&AugmentDictEntry, f64, u32)> = None;
    for cached in dict {
        // Prioritize Set 19 (`DA_*`, `TFT19_*`) over older sets when titles collide
        let set_prio = extract_set_priority(&cached.entry.api_name);
        for norm_cand in [&cached.norm_vi, &cached.norm_en] {
            let score = score_normalized_match(&norm_query, norm_cand);
            if score >= 0.78 {
                let better = match best {
                    None => true,
                    Some((_, bs, bp)) => score > bs + 0.001 || ((score - bs).abs() <= 0.001 && set_prio > bp),
                };
                if better {
                    best = Some((&cached.entry, score, set_prio));
                }
            }
        }
    }
    best.map(|(e, s, _)| (e, s))
}

fn extract_set_priority(api_name: &str) -> u32 {
    if api_name.starts_with("DA_") {
        return 200;
    }
    if api_name.starts_with("TFT19_") {
        return 190;
    }
    if api_name.starts_with("TFT_Augment_") {
        return 100;
    }
    if let Some(rest) = api_name.strip_prefix("TFT") {
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = digits.parse::<u32>() {
            return n;
        }
    }
    0
}

/// Fuzzy-match an OCR text string against the augment dictionary (both VI and EN).
#[allow(dead_code)]
pub fn match_augment_text<'a>(
    ocr_text: &str,
    dict: &'a [AugmentDictEntry],
) -> Option<(&'a AugmentDictEntry, f64)> {
    let norm_query = normalize_for_match(ocr_text);
    if norm_query.len() < 3 {
        return None;
    }

    let mut best: Option<(&AugmentDictEntry, f64)> = None;
    for entry in dict {
        for candidate in [&entry.name_vi, &entry.name_en] {
            if candidate.is_empty() {
                continue;
            }
            let norm_cand = normalize_for_match(candidate);
            if norm_cand.is_empty() {
                continue;
            }
            let score = if norm_query == norm_cand {
                1.0
            } else if norm_query.contains(&norm_cand) || norm_cand.contains(&norm_query) {
                0.92
            } else {
                strsim::jaro_winkler(&norm_query, &norm_cand)
            };
            if score >= 0.75 && best.map(|(_, s)| score > s).unwrap_or(true) {
                best = Some((entry, score));
            }
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_metatft_comps_json() {
        let sample = r#"{
            "tft_set": "TFTSet19",
            "results": {
                "data": {
                    "cluster_details": {
                        "430000": {
                            "name_string": "DA_Virtuosos19, DA_Jhin19",
                            "units_string": "DA_Galio19, DA_Jhin19",
                            "traits_string": "DA_Virtuosos19_2, DA_Jazz19_2",
                            "overall": {"count": 49662, "avg": 3.9086},
                            "levelling": "Fast 8",
                            "builds": [
                                {"unit": "DA_Jhin19", "avg": 2.94, "buildName": ["DA_InfinityEdge", "DA_LastWhisper"]}
                            ],
                            "top_augments": []
                        }
                    }
                }
            }
        }"#;
        let (set, comps) = parse_metatft_comps_json(sample).unwrap();
        assert_eq!(set, "TFTSet19");
        assert_eq!(comps.len(), 1);
        assert_eq!(comps[0].levelling, "Fast 8");
        assert_eq!(comps[0].units.len(), 2);
        assert_eq!(comps[0].builds[0].items.len(), 2);
    }

    #[test]
    fn test_vietnamese_fuzzy_match() {
        let dict = vec![
            AugmentDictEntry {
                api_name: "TFT_Augment_PandorasItems".into(),
                name_en: "Pandora's Items".into(),
                name_vi: "Hộp Pandora".into(),
                desc_en: String::new(),
                desc_vi: String::new(),
                icon: String::new(),
                tier_type: "Silver".into(),
            },
            AugmentDictEntry {
                api_name: "TFT_Augment_JeweledLotus".into(),
                name_en: "Jeweled Lotus".into(),
                name_vi: "Khảm Bảo Thạch".into(),
                desc_en: String::new(),
                desc_vi: String::new(),
                icon: String::new(),
                tier_type: "Gold".into(),
            },
        ];
        // Simulated noisy OCR without Vietnamese tone marks
        let (matched, score) = match_augment_text("Hop Pandora", &dict).unwrap();
        assert_eq!(matched.api_name, "TFT_Augment_PandorasItems");
        assert!(score >= 0.9);

        let (matched_en, _) = match_augment_text("Jeweled Lotuz", &dict).unwrap();
        assert_eq!(matched_en.api_name, "TFT_Augment_JeweledLotus");
    }
}
