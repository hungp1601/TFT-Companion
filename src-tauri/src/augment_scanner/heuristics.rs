use crate::meta_data::{AugmentDictEntry, MetaCacheSnapshot};


fn contains_word(hay: &str, needle: &str) -> bool {
    if needle.is_empty() || hay.len() < needle.len() {
        return false;
    }
    let bytes = hay.as_bytes();
    let mut start = 0;
    while let Some(pos) = hay[start..].find(needle) {
        let abs = start + pos;
        let end = abs + needle.len();
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let right_ok = end == bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        start = abs + 1;
    }
    false
}

fn strip_html_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

pub(super) fn infer_qualitative_tier_and_category(
    entry: &AugmentDictEntry,
    cache: &MetaCacheSnapshot,
) -> (Option<String>, Option<String>) {
    let clean_desc = strip_html_tags(&entry.desc_en).to_lowercase();
    let name_lower = entry.name_en.to_lowercase();
    let text = format!("{} {}", name_lower, clean_desc);

    // 1. Trait Circlet / Crown / Crest / Emblem / PrismaticTour augments -> map from Emblem item tier
    let is_trait = contains_word(&name_lower, "circlet")
        || contains_word(&name_lower, "crown")
        || contains_word(&name_lower, "crest")
        || contains_word(&text, "emblem")
        || name_lower.contains("prismatic tour");
    if is_trait {
        let trait_word = name_lower
            .replace("circlet", "")
            .replace("crown", "")
            .replace("crest", "")
            .replace("prismatic tour+", "")
            .replace("prismatic tour", "")
            .trim()
            .to_string();
        if trait_word.len() >= 3 {
            if let Some(emblem) = cache.items.iter().find(|it| {
                it.item.item_type.eq_ignore_ascii_case("Emblem")
                    && (it.item.name_en.to_lowercase().contains(&trait_word)
                        || it.item.item_name.to_lowercase().contains(&trait_word))
            }) {
                return (Some(emblem.item.tier.clone()), Some("Trait".into()));
            }
        }
        return (Some("A".into()), Some("Trait".into()));
    }

    // 2. Hero augments -> A-tier Combat
    if entry.api_name.contains("HeroAugment") {
        return (Some("A".into()), Some("Combat".into()));
    }

    // 3. Weighted word-boundary playstyle classification (prevents false positives like
    //    "explode" matching "xp", "star level" matching "level", or minor gold bonuses overriding Combat/Item)
    let mut combat_score: i32 = 0;
    let mut item_score: i32 = 0;
    let mut reroll_score: i32 = 0;
    let mut econ_score: i32 = 0;

    // Combat signals
    for kw in [
        "attack damage",
        "ability power",
        "attack speed",
        "magic resist",
        "critical strike",
        "true damage",
        "magic damage",
        "physical damage",
        "damage amp",
        "max health",
        "bonus health",
        "combat start",
        "in combat",
        "start of combat",
    ] {
        if text.contains(kw) {
            combat_score += 3;
        }
    }
    for kw in [
        "armor",
        "omnivamp",
        "shield",
        "shields",
        "heal",
        "healing",
        "durability",
        "stun",
        "burn",
        "wound",
        "shred",
        "sunder",
        "execute",
        "takedown",
        "takedowns",
        "crit",
        "mana",
        "damage",
    ] {
        if contains_word(&text, kw) {
            combat_score += 2;
        }
    }

    // Item signals
    for kw in [
        "component anvil",
        "completed item",
        "artifact anvil",
        "radiant item",
        "support item",
        "item component",
        "thief's gloves",
        "magnetic remover",
        "champion duplicator",
        "masterwork upgrade",
        "frying pan",
    ] {
        if text.contains(kw) {
            item_score += 4;
        }
    }
    for kw in ["anvil", "artifact", "radiant", "reforger", "spatula", "ornn", "components"] {
        if contains_word(&text, kw) {
            item_score += 3;
        }
    }
    if contains_word(&text, "component") || contains_word(&text, "item") || contains_word(&text, "items") {
        item_score += 1;
    }

    // Reroll signals (distinct from Fast 8 / Economy)
    for kw in [
        "shop refresh",
        "shop refreshes",
        "free reroll",
        "free rerolls",
        "refresh your shop",
        "rerolling",
        "rolling",
    ] {
        if text.contains(kw) {
            reroll_score += 4;
        }
    }
    for kw in ["reroll", "rerolls", "3-star", "three-star"] {
        if contains_word(&text, kw) {
            reroll_score += 3;
        }
    }

    // Economy / Leveling signals (word-boundary safe: never matches "explode" or "star level")
    for kw in [
        "max interest",
        "buy xp",
        "gain xp",
        "bonus xp",
        "reach level",
        "level up",
        "player health",
        "tactician",
        "lose streak",
        "win streak",
        "gold per",
        "interest",
    ] {
        if text.contains(kw) {
            econ_score += 4;
        }
    }
    if contains_word(&text, "xp") || contains_word(&text, "experience") {
        econ_score += 3;
    }
    if contains_word(&text, "gold") {
        // Minor gold kickers on combat/item augments shouldn't beat clear combat/item signals
        econ_score += 2;
    }

    let best = [
        ("Combat", combat_score),
        ("Item", item_score),
        ("Reroll", reroll_score),
        ("Econ", econ_score),
    ]
    .into_iter()
    .max_by_key(|(_, score)| *score);

    let cat = match best {
        Some((label, score)) if score > 0 => label,
        _ => "Flex",
    };

    (Some("B".into()), Some(cat.into()))
}
