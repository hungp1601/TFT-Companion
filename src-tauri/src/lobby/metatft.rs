use crate::commands::{parse_rating_text, url_encode_segment};
use super::{DetectedPlayer, LobbyPlayerProfile};

/// Extract previous season rank from MetaTFT's `rating_history` object.
/// Keys look like `"TFTSet18"`, `"TFTSet17"`, `"TFTSet9_2"`.
/// Returns `(set_label, end_rank, peak_rank)` e.g. `("Set 18", "GRANDMASTER I 581 LP", "CHALLENGER I 1852 LP")`.
pub fn parse_previous_season(root: &serde_json::Value) -> (String, String, String) {
    let Some(rh) = root.get("rating_history").and_then(|v| v.as_object()) else {
        return (String::new(), String::new(), String::new());
    };

    let current_set = root
        .get("matches")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|m| m.get("tft_set"))
        .and_then(|v| v.as_str())
        .unwrap_or("");

    let mut best: Option<(f64, String, String, String)> = None;

    for (set_key, queues) in rh {
        if !current_set.is_empty() && set_key.eq_ignore_ascii_case(current_set) {
            continue;
        }
        // Parse numeric version from keys like "TFTSet18" or "TFTSet9_2"
        let stripped = set_key.trim_start_matches("TFTSet");
        let parts: Vec<&str> = stripped.split('_').collect();
        let major: f64 = match parts.first().and_then(|s| s.parse::<f64>().ok()) {
            Some(n) => n,
            None => continue,
        };
        let minor: f64 = parts
            .get(1)
            .and_then(|s| s.parse::<f64>().ok())
            .unwrap_or(0.0);
        let version_score = major + minor * 0.1;

        let Some(entry) = queues.get("1100").or_else(|| queues.get("1160")) else {
            continue;
        };
        let rating_text = entry
            .get("rating_text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let peak_rating = entry
            .get("peak_rating")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();

        if rating_text.is_empty() && peak_rating.is_empty() {
            continue;
        }

        let label = if minor > 0.0 {
            format!("Set {}.{}", major as i64, minor as i64)
        } else {
            format!("Set {}", major as i64)
        };

        if best.as_ref().map_or(true, |(score, _, _, _)| version_score > *score) {
            best = Some((version_score, label, rating_text, peak_rating));
        }
    }

    match best {
        Some((_, label, rating, peak)) => (label, rating, peak),
        None => (String::new(), String::new(), String::new()),
    }
}


/// Fetch one player's public TFT profile from MetaTFT (current rank, winrate, top4%, prev season).
pub(super) async fn fetch_single_lobby_profile(
    client: reqwest::Client,
    platform: String,
    dp: DetectedPlayer,
) -> LobbyPlayerProfile {
    let riot_id = if dp.tag_line.is_empty() {
        dp.game_name.clone()
    } else {
        format!("{}#{}", dp.game_name, dp.tag_line)
    };

    let mut fallback = LobbyPlayerProfile {
        riot_id: riot_id.clone(),
        game_name: dp.game_name.clone(),
        tag_line: dp.tag_line.clone(),
        is_self: dp.is_self,
        profile_icon_id: 0,
        tier: "UNRANKED".into(),
        rank: String::new(),
        league_points: 0,
        rating_text: "Unranked".into(),
        rating_numeric: 0,
        peak_rating: String::new(),
        prev_season_set: String::new(),
        prev_season_rank: String::new(),
        prev_season_peak: String::new(),
        games: 0,
        wins: 0,
        top4: 0,
        win_rate: 0.0,
        top4_rate: 0.0,
        avg_placement: 0.0,
        loaded: false,
    };

    if dp.tag_line.is_empty() {
        return fallback;
    }

    let url = format!(
        "https://api.metatft.com/public/profile/lookup_by_riotid/{}/{}/{}",
        platform.to_uppercase(),
        url_encode_segment(&dp.game_name),
        url_encode_segment(&dp.tag_line),
    );

    let Ok(resp) = client.get(&url).send().await else {
        return fallback;
    };
    if !resp.status().is_success() {
        return fallback;
    }
    let Ok(root) = resp.json::<serde_json::Value>().await else {
        return fallback;
    };

    let icon_id = root
        .pointer("/summoner/profile_icon_id")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    let rating_text = root
        .pointer("/ranked/rating_text")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let rating_numeric = root
        .pointer("/ranked/rating_numeric")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let peak_rating = root
        .pointer("/ranked/peak_rating")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let (tier, rank, lp) = if rating_text.is_empty() {
        ("UNRANKED".to_string(), String::new(), 0)
    } else {
        parse_rating_text(&rating_text)
    };

    // Season stats (queue 1100 = Ranked TFT)
    let placements: Vec<i64> = root
        .pointer("/ranked_season_stats/1100/placements")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
        .unwrap_or_default();

    let mut games: i64 = placements.iter().sum();
    let wins: i64 = placements.first().copied().unwrap_or(0);
    let top4: i64 = placements.iter().take(4).sum();
    let avg_placement = if games > 0 {
        let weighted: i64 = placements
            .iter()
            .enumerate()
            .map(|(idx, &cnt)| (idx as i64 + 1) * cnt)
            .sum();
        (weighted as f64 / games as f64 * 100.0).round() / 100.0
    } else {
        0.0
    };

    if games == 0 {
        games = root
            .pointer("/ranked/num_games")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
    }

    let win_rate = if games > 0 {
        (wins as f64 / games as f64 * 1000.0).round() / 10.0
    } else {
        0.0
    };
    let top4_rate = if games > 0 {
        (top4 as f64 / games as f64 * 1000.0).round() / 10.0
    } else {
        0.0
    };

    let (prev_set, prev_rank, prev_peak) = parse_previous_season(&root);

    fallback.profile_icon_id = icon_id;
    fallback.tier = tier;
    fallback.rank = rank;
    fallback.league_points = lp;
    fallback.rating_text = if rating_text.is_empty() {
        "Unranked".into()
    } else {
        rating_text
    };
    fallback.rating_numeric = rating_numeric;
    fallback.peak_rating = peak_rating;
    fallback.prev_season_set = prev_set;
    fallback.prev_season_rank = prev_rank;
    fallback.prev_season_peak = prev_peak;
    fallback.games = games;
    fallback.wins = wins;
    fallback.top4 = top4;
    fallback.win_rate = win_rate;
    fallback.top4_rate = top4_rate;
    fallback.avg_placement = avg_placement;
    fallback.loaded = true;
    fallback
}

