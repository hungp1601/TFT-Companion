//! Mock mode: canned Riot responses from `src-tauri/mock/`, embedded for release builds.

use std::path::PathBuf;
use std::sync::OnceLock;

static MOCK_DIR: OnceLock<PathBuf> = OnceLock::new();

fn mock_path() -> &'static PathBuf {
    MOCK_DIR.get_or_init(|| {
        // Only check paths relative to project structure (dev builds).
        // For distributed .exe, embedded fallback via include_str!() is used.
        let candidates = [
            PathBuf::from("src-tauri/mock"),
            PathBuf::from("../src-tauri/mock"),
        ];
        // Also try relative to the Cargo workspace (debug builds)
        if let Some(manifest_dir) = std::env::var_os("CARGO_MANIFEST_DIR") {
            let cargo_mock = PathBuf::from(&manifest_dir).join("mock");
            if cargo_mock.exists() {
                return cargo_mock;
            }
        }
        candidates.iter().find(|p| p.exists()).cloned().unwrap_or_else(|| candidates[0].clone())
    })
}

pub fn read_mock_json<T: serde::de::DeserializeOwned>(filename: &str) -> Result<T, Box<dyn std::error::Error>> {
    let path = mock_path().join(filename);

    // Try file system first (for dev / local builds)
    if let Ok(content) = std::fs::read_to_string(&path) {
        return Ok(serde_json::from_str(&content)?);
    }

    // Fallback: all mock files embedded at compile time via include_str!
    let embedded = match filename {
        "account.json" => Some(include_str!("../mock/account.json")),
        "summoner.json" => Some(include_str!("../mock/summoner.json")),
        "active_shard.json" => Some(include_str!("../mock/active_shard.json")),
        "region.json" => Some(include_str!("../mock/region.json")),
        "match_ids.json" => Some(include_str!("../mock/match_ids.json")),
        "match_detail_1.json" => Some(include_str!("../mock/match_detail_1.json")),
        "match_detail_2.json" => Some(include_str!("../mock/match_detail_2.json")),
        "league_entries.json" => Some(include_str!("../mock/league_entries.json")),
        "challenger_league.json" => Some(include_str!("../mock/challenger_league.json")),
        "grandmaster_league.json" => Some(include_str!("../mock/grandmaster_league.json")),
        "master_league.json" => Some(include_str!("../mock/master_league.json")),
        "league_entries_tier.json" => Some(include_str!("../mock/league_entries_tier.json")),
        "rated_ladder_top.json" => Some(include_str!("../mock/rated_ladder_top.json")),
        "active_game.json" => Some(include_str!("../mock/active_game.json")),
        "platform_status.json" => Some(include_str!("../mock/platform_status.json")),
        _ => None,
    };

    match embedded {
        Some(json) => Ok(serde_json::from_str(json)?),
        None => Err(format!("Mock file '{}' not found on disk and no embedded fallback", filename).into()),
    }
}
