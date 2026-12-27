use rusqlite::Connection;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock, RwLock};

use super::storage::{
    load_augment_tiers_map, load_augments_dict, load_meta_comps, load_meta_items,
};
use super::sources::offered_stages;
use super::{AugmentDictEntry, AugmentTierEntry, MetaComp, MetaItem};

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

pub(super) fn clean_trait_token(raw: &str) -> String {
    let no_tier = raw.rsplit_once('_').map(|(a, _)| a).unwrap_or(raw);
    let no_prefix = no_tier.split_once('_').map(|(_, b)| b).unwrap_or(no_tier);
    no_prefix
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .collect::<String>()
        .to_lowercase()
}

/// Normalize text for fuzzy matching (lowercase + strip Vietnamese diacritics & punctuation, keeping Hangul/alphanumerics).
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
            c if c.is_alphanumeric() || c == ' ' => c,
            _ => ' ',
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Pre-normalized dictionary entry cached in RAM to avoid repeated SQLite reads
/// and repeated diacritic normalization on every OCR scan.
#[derive(Debug, Clone)]
pub struct CachedAugmentEntry {
    pub entry: AugmentDictEntry,
    pub norm_vi: String,
    pub norm_en: String,
    pub norm_ko: String,
}

#[derive(Debug, Clone)]
pub struct CachedMetaItem {
    pub item: MetaItem,
    pub norm_vi: String,
    pub norm_en: String,
    pub norm_ko: String,
}

#[derive(Debug, Clone)]
pub struct MetaCacheSnapshot {
    pub dict: Vec<CachedAugmentEntry>,
    pub tiers: HashMap<String, AugmentTierEntry>,
    /// The rounds each augment is offered on, where a source tells.
    pub offered: HashMap<String, Vec<&'static str>>,
    pub comps: Vec<MetaComp>,
    pub items: Vec<CachedMetaItem>,
}

static META_CACHE: OnceLock<RwLock<Option<Arc<MetaCacheSnapshot>>>> = OnceLock::new();
static META_CACHE_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn cache_cell() -> &'static RwLock<Option<Arc<MetaCacheSnapshot>>> {
    META_CACHE.get_or_init(|| RwLock::new(None))
}

/// Clear the in-memory meta cache (called after sync_meta_data or import_augment_tiers).
pub fn invalidate_meta_cache() {
    META_CACHE_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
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

    let load_gen = META_CACHE_GEN.load(std::sync::atomic::Ordering::SeqCst);

    let (dict_raw, tiers, offered, comps, items_raw) = match db.lock() {
        Ok(conn) => (
            load_augments_dict(&conn).unwrap_or_default(),
            load_augment_tiers_map(&conn).unwrap_or_default(),
            offered_stages(&conn),
            load_meta_comps(&conn, 65).unwrap_or_default(),
            load_meta_items(&conn, 250).unwrap_or_default(),
        ),
        Err(_) => (vec![], HashMap::new(), HashMap::new(), vec![], vec![]),
    };

    let dict = dict_raw
        .into_iter()
        .map(|entry| {
            let norm_vi = normalize_for_match(&entry.name_vi);
            let norm_en = normalize_for_match(&entry.name_en);
            let norm_ko = normalize_for_match(&entry.name_ko);
            CachedAugmentEntry {
                entry,
                norm_vi,
                norm_en,
                norm_ko,
            }
        })
        .collect();

    let items = items_raw
        .into_iter()
        .map(|item| {
            let norm_vi = normalize_for_match(&item.name_vi);
            let norm_en = normalize_for_match(&item.name_en);
            let norm_ko = normalize_for_match(&item.name_ko);
            CachedMetaItem {
                item,
                norm_vi,
                norm_en,
                norm_ko,
            }
        })
        .collect();

    let snap = Arc::new(MetaCacheSnapshot {
        dict,
        tiers,
        offered,
        comps,
        items,
    });
    if let Ok(mut guard) = cache_cell().write() {
        if META_CACHE_GEN.load(std::sync::atomic::Ordering::SeqCst) == load_gen {
            *guard = Some(Arc::clone(&snap));
        }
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

/// Below this an augment title is another text. In the logs of real matches everything from 0.78 to
/// 0.85 was wrong: names the dictionary lacks, or cards caught mid-flip.
const MIN_AUGMENT_SCORE: f64 = 0.86;

/// Jaro-Winkler alone favours a shared start: "nhan 21 vang" scores 0.89 against "nhan ban".
const MIN_AUGMENT_SIMILARITY: f64 = 0.65;

fn score_augment_title(norm_query: &str, norm_cand: &str) -> f64 {
    let score = score_normalized_match(norm_query, norm_cand);
    let contained = norm_query.contains(norm_cand) || norm_cand.contains(norm_query);
    if contained || strsim::normalized_levenshtein(norm_query, norm_cand) >= MIN_AUGMENT_SIMILARITY {
        score
    } else {
        0.0
    }
}

/// The same title with its parts swapped: the game and Riot's data have disagreed between
/// "Nhạc Hội Muôn Màu Pentakill" and "Pentakill Nhạc Hội Muôn Màu".
fn score_swapped_title(norm_query: &str, norm_cand: &str) -> f64 {
    let words: Vec<&str> = norm_cand.split(' ').collect();
    // Short titles would find a swapped twin by accident.
    if words.len() < 4 {
        return 0.0;
    }
    (1..words.len())
        .map(|i| [&words[i..], &words[..i]].concat().join(" "))
        .map(|swapped| strsim::normalized_levenshtein(norm_query, &swapped))
        .filter(|score| *score >= 0.9)
        .fold(0.0, f64::max)
}

fn has_non_ascii(s: &str) -> bool {
    !s.is_ascii()
}

fn is_query_too_short(norm_query: &str) -> bool {
    if has_non_ascii(norm_query) {
        norm_query.chars().count() < 2
    } else {
        norm_query.len() < 3
    }
}

/// Fast fuzzy-match OCR text against cached Set 19 MetaItems (for Item Anvil / Armory overlay).
pub fn match_item_cached<'a>(
    ocr_text: &str,
    items: &'a [CachedMetaItem],
) -> Option<(&'a MetaItem, f64)> {
    let norm_query = normalize_for_match(ocr_text);
    if is_query_too_short(&norm_query) {
        return None;
    }

    let mut best: Option<(&MetaItem, f64)> = None;
    for cached in items {
        for norm_cand in [&cached.norm_vi, &cached.norm_en, &cached.norm_ko] {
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
    if is_query_too_short(&norm_query) {
        return None;
    }

    best_augment(&norm_query, dict, score_augment_title)
        .or_else(|| best_augment(&norm_query, dict, score_swapped_title))
}

fn best_augment<'a>(
    norm_query: &str,
    dict: &'a [CachedAugmentEntry],
    score_title: fn(&str, &str) -> f64,
) -> Option<(&'a AugmentDictEntry, f64)> {
    let mut best: Option<(&AugmentDictEntry, f64, u32)> = None;
    for cached in dict {
        // Prioritize Set 19 (`DA_*`, `TFT19_*`) over older sets when titles collide
        let set_prio = extract_set_priority(&cached.entry.api_name);
        for norm_cand in [&cached.norm_vi, &cached.norm_en, &cached.norm_ko] {
            let score = score_title(norm_query, norm_cand);
            if score >= MIN_AUGMENT_SCORE {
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

/// Some augments share a title, or differ only by the "+" that matching ignores: "Tons of Stats!"
/// comes in two strengths, "Trade Sector" has a "+" version for later rounds. Of those titled like
/// `entry`, returns the one that best fits the card.
pub fn same_title_version<'a>(
    entry: &'a AugmentDictEntry,
    title: &str,
    detail: &str,
    stage: Option<&str>,
    cache: &'a MetaCacheSnapshot,
) -> &'a AugmentDictEntry {
    let Some(own) = cache.dict.iter().find(|c| c.entry.api_name == entry.api_name) else { return entry };
    // Titles are compared in the language that was read: only one may be shared
    let read = normalize_for_match(title);
    let score_vi = score_augment_title(&read, &own.norm_vi);
    let score_en = score_augment_title(&read, &own.norm_en);
    let score_ko = score_augment_title(&read, &own.norm_ko);
    let lang = if score_ko >= score_vi && score_ko >= score_en && !own.norm_ko.is_empty() {
        2
    } else if score_vi >= score_en {
        0
    } else {
        1
    };
    let named = |c: &'a CachedAugmentEntry| match lang {
        2 => (&c.norm_ko, &c.entry.name_ko),
        0 => (&c.norm_vi, &c.entry.name_vi),
        _ => (&c.norm_en, &c.entry.name_en),
    };
    let mut left: Vec<_> = cache.dict.iter().filter(|c| !named(c).0.is_empty() && named(c).0 == named(own).0).collect();
    if left.len() < 2 {
        return entry;
    }

    fn keep<T: Copy>(left: &mut Vec<T>, fits: impl Fn(T) -> bool) {
        if left.iter().any(|c| fits(*c)) {
            left.retain(|c| fits(*c));
        }
    }
    let pluses = |text: &str| text.matches('+').count();
    // A "+" may be missed on screen, but not made up
    keep(&mut left, |c| pluses(named(c).1) >= pluses(title));
    if let Some(stage) = stage {
        keep(&mut left, |c| cache.offered.get(&c.entry.api_name).is_some_and(|on| on.contains(&stage)));
    }
    keep(&mut left, |c| pluses(named(c).1) == pluses(title));
    // Same title on the same round: only the description tells them apart
    let detail = normalize_for_match(detail);
    let shared = |c: &CachedAugmentEntry| {
        let text = normalize_for_match(match lang {
            2 => &c.entry.desc_ko,
            0 => &c.entry.desc_vi,
            _ => &c.entry.desc_en,
        });
        let words: HashSet<&str> = text.split(' ').collect();
        detail.split(' ').filter(|w| words.contains(w)).count()
    };
    let most = left.iter().map(|c| shared(c)).max();
    left.iter().find(|c| Some(shared(c)) == most).map_or(entry, |c| &c.entry)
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
        for candidate in [&entry.name_vi, &entry.name_en, &entry.name_ko] {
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

