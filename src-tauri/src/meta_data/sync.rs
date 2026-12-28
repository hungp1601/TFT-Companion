use crate::hlog;
use rusqlite::Connection;
use std::collections::HashMap;
use std::sync::OnceLock;

use super::matcher::invalidate_meta_cache;
use super::parsers::{
    apply_metatft_comps_stats, infer_augment_rarity, parse_ddragon_augments,
    parse_metatft_augment_tiers_json, parse_metatft_comps_with_cluster_id,
    parse_metatft_items_json, latest_metatft_patch,
};
use super::sources::{fetch_sources, save_sources, sources_missing};
use super::storage::{save_augment_tiers, save_augments_dict, save_meta_comps, save_meta_items};
use super::{AugmentDictEntry, MetaComp, MetaSampleFilter, SyncMetaResult};


pub const METATFT_COMPS_URL: &str = "https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100";
pub const METATFT_COMPS_STATS_URL: &str = "https://api-hc.metatft.com/tft-comps-api/comps_stats";
pub const METATFT_ITEMS_URL: &str = "https://api-hc.metatft.com/tft-stat-api/items?queue=1100";
pub const METATFT_AUGMENT_TIERS_URL: &str = "https://api-hc.metatft.com/tft-stat-api/augments_tiers";
/// `app_settings` key holding the newest in-game TFT patch seen in MetaTFT stats.
pub const META_GAME_PATCH_KEY: &str = "meta_game_patch";
pub const DDRAGON_VERSIONS_URL: &str = "https://ddragon.leagueoflegends.com/api/versions.json";

static META_SYNC_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn meta_sync_client() -> reqwest::Client {
    META_SYNC_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(20))
                .pool_max_idle_per_host(8)
                .user_agent(concat!("HexForge-Companion/", env!("CARGO_PKG_VERSION")))
                .build()
                .unwrap_or_else(|_| reqwest::Client::new())
        })
        .clone()
}


async fn fetch_item_popular_units(client: &reqwest::Client, item_name: &str, sample: &str) -> Vec<String> {
    let url = format!(
        "https://api-hc.metatft.com/tft-stat-api/item_detail?itemName={}&queue=1100{}",
        item_name, sample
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
/// then persist to SQLite. `with_sources` also refreshes the other sites' tier lists, which do not
/// depend on the rank/day sample.
pub async fn sync_all_meta_data(conn: &std::sync::Mutex<Connection>, with_sources: bool) -> SyncMetaResult {
    let client = meta_sync_client();
    // Rank floor + day window the user picked in Rankings (MetaTFT's Diamond+, 3 days by default).
    let sample = conn
        .lock()
        .map(|c| MetaSampleFilter::load(&c))
        .unwrap_or_default()
        .query();
    let items_url = format!("{}{}", METATFT_ITEMS_URL, sample);

    let mut errors = Vec::new();
    let mut comps_synced = 0usize;
    let mut augments_synced = 0usize;
    let mut items_synced = 0usize;
    let mut tft_set = String::from("Unknown");
    let mut game_patch: Option<String> = None;
    let mut parsed_comps: Vec<MetaComp> = Vec::new();

    // Step 1: Fetch MetaTFT comps_data + MetaTFT items + Data Dragon latest version in parallel
    let (comps_res, items_res, ver_res) = tokio::join!(
        client.get(METATFT_COMPS_URL).send(),
        client.get(&items_url).send(),
        client.get(DDRAGON_VERSIONS_URL).send(),
    );

    // Process MetaTFT comps_data + live comps_stats for the chosen sample
    match comps_res {
        Ok(resp) if resp.status().is_success() => match resp.text().await {
            Ok(body) => match parse_metatft_comps_with_cluster_id(&body) {
                Ok((set_name, root_cluster_id, mut comps)) => {
                    tft_set = set_name;
                    let mut stats_url = format!("{}?queue=1100{}", METATFT_COMPS_STATS_URL, sample);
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
                    if !comps.is_empty() {
                        if let Ok(db) = conn.lock() {
                            if let Err(e) = save_meta_comps(&db, &comps) {
                                errors.push(format!("Save comps failed: {}", e));
                            } else {
                                comps_synced = comps.len();
                            }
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

    // Runs alongside the requests below; its results are saved at the end.
    let source_lists = with_sources.then(|| fetch_sources(&client, conn, &tft_set));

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

    // Fetch Data Dragon EN + VI + KO augments AND items in parallel
    let aug_en_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/en_US/tft-augments.json",
        dd_version
    );
    let aug_vi_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/vi_VN/tft-augments.json",
        dd_version
    );
    let aug_ko_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/ko_KR/tft-augments.json",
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
    let item_ko_url = format!(
        "https://ddragon.leagueoflegends.com/cdn/{}/data/ko_KR/tft-item.json",
        dd_version
    );
    let (en_res, vi_res, ko_res, dd_item_en_res, dd_item_vi_res, dd_item_ko_res) = tokio::join!(
        client.get(&aug_en_url).send(),
        client.get(&aug_vi_url).send(),
        client.get(&aug_ko_url).send(),
        client.get(&item_en_url).send(),
        client.get(&item_vi_url).send(),
        client.get(&item_ko_url).send(),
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
    let dd_item_ko = match dd_item_ko_res {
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
            Ok(body) => match {
                game_patch = latest_metatft_patch(&body);
                parse_metatft_items_json(&body, &parsed_comps)
            } {
                Ok(mut items) => {
                    for it in &mut items {
                        if let Some((n_en, _, _)) = dd_item_en.get(&it.item_name) {
                            it.name_en = n_en.clone();
                        }
                        if let Some((n_vi, _, _)) = dd_item_vi.get(&it.item_name) {
                            it.name_vi = n_vi.clone();
                        }
                        if let Some((n_ko, _, _)) = dd_item_ko.get(&it.item_name) {
                            it.name_ko = n_ko.clone();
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
                            let q = sample.clone();
                            join_set.spawn(async move {
                                let units = fetch_item_popular_units(&c, &n, &q).await;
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

                    if !items.is_empty() {
                        if let Ok(db) = conn.lock() {
                            if let Err(e) = save_meta_items(&db, &items) {
                                errors.push(format!("Save items failed: {}", e));
                            } else {
                                items_synced = items.len();
                            }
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

    let ko_map = match ko_res {
        Ok(r) if r.status().is_success() => match r.text().await {
            Ok(t) => parse_ddragon_augments(&t, &dd_version).unwrap_or_default(),
            Err(_) => HashMap::new(),
        },
        _ => {
            errors.push(format!("Failed to fetch Data Dragon {} ko_KR augments", dd_version));
            HashMap::new()
        }
    };

    if !en_map.is_empty() || !vi_map.is_empty() || !ko_map.is_empty() {
        let mut merged: HashMap<String, AugmentDictEntry> = HashMap::new();
        for (api_name, (name_en, icon, desc_en)) in en_map {
            let tier_type = infer_augment_rarity(&api_name, &icon);
            merged.insert(
                api_name.clone(),
                AugmentDictEntry {
                    api_name,
                    name_en,
                    name_vi: String::new(),
                    name_ko: String::new(),
                    desc_en,
                    desc_vi: String::new(),
                    desc_ko: String::new(),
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
                        name_ko: String::new(),
                        desc_en: String::new(),
                        desc_vi,
                        desc_ko: String::new(),
                        icon,
                        tier_type,
                    }
                });
        }
        for (api_name, (name_ko, icon, desc_ko)) in ko_map {
            merged
                .entry(api_name.clone())
                .and_modify(|e| {
                    e.name_ko = name_ko.clone();
                    if !desc_ko.is_empty() {
                        e.desc_ko = desc_ko.clone();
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
                        name_vi: String::new(),
                        name_ko,
                        desc_en: String::new(),
                        desc_vi: String::new(),
                        desc_ko,
                        icon,
                        tier_type,
                    }
                });
        }

        let entries: Vec<AugmentDictEntry> = merged.into_values().collect();
        if !entries.is_empty() {
            if let Ok(db) = conn.lock() {
                if let Err(e) = save_augments_dict(&db, &entries) {
                    errors.push(format!("Save augments dict failed: {}", e));
                } else {
                    augments_synced = entries.len();
                }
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

    if let Some(lists) = source_lists {
        errors.extend(save_sources(conn, lists).await);
    }

    invalidate_meta_cache();

    if let Some(patch) = &game_patch {
        if let Ok(db) = conn.lock() {
            if let Err(e) = crate::db::set_setting(&db, META_GAME_PATCH_KEY, patch) {
                errors.push(format!("Save game patch failed: {}", e));
            }
        }
    }
    let patch_label = game_patch.clone().unwrap_or_else(|| dd_version.clone());

    hlog!(
        "Meta sync complete — set={}, patch={}, comps={}, augments={}, tiers={}, errors={}",
        tft_set,
        patch_label,
        comps_synced,
        augments_synced,
        tiers_synced,
        errors.len()
    );

    SyncMetaResult {
        comps_synced,
        augments_synced,
        items_synced,
        tft_set: format!("{} (Patch {})", tft_set, patch_label),
        game_patch,
        errors,
    }
}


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
    if sources_missing(conn) {
        return true;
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
