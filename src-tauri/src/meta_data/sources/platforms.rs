//! `src/config/platforms.json`: which platforms, tabs and filters are on. See `platforms.ts`
//! for what each switch does. Everything here and in the UI reads it through [`platforms`], so
//! that is the place to merge settings saved by the user, once there is a screen for them.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use super::{TierSection, METATFT, SOURCES};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlatformConfig {
    pub id: String,
    pub name: String,
    pub url: String,
    pub logo: String,
    pub enabled: bool,
    pub team_builder: bool,
    pub sections: HashMap<String, SectionConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SectionConfig {
    pub enabled: bool,
    /// Only the UI reads these.
    pub filters: HashMap<String, bool>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ConfigFile {
    default: String,
    platforms: Vec<PlatformConfig>,
}

fn config() -> &'static ConfigFile {
    static CONFIG: OnceLock<ConfigFile> = OnceLock::new();
    // Compiled in, and parsed by a test: it cannot fail on a user's machine.
    CONFIG.get_or_init(|| {
        serde_json::from_str(include_str!("../../../../src/config/platforms.json"))
            .expect("src/config/platforms.json is invalid")
    })
}

/// Platforms switched on that the app can read: MetaTFT, and those with an adapter.
pub fn platforms() -> impl Iterator<Item = &'static PlatformConfig> {
    config()
        .platforms
        .iter()
        .filter(|p| p.enabled && (p.id == METATFT || SOURCES.iter().any(|s| s.id() == p.id)))
}

impl PlatformConfig {
    pub fn covers(&self, section: TierSection) -> bool {
        self.sections.get(section.key()).is_some_and(|s| s.enabled)
    }
}

pub fn platform(id: &str) -> Option<&'static PlatformConfig> {
    platforms().find(|p| p.id == id)
}

/// An unknown or switched-off platform falls back to the default one.
pub fn sanitize_source(value: &str) -> &'static str {
    platform(value).or_else(|| platform(&config().default)).map_or(METATFT, |p| p.id.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_config_file_matches_the_adapters() {
        let ids: Vec<_> = config().platforms.iter().map(|p| p.id.as_str()).collect();
        assert!(ids.contains(&METATFT));
        for id in &ids {
            assert_eq!(ids.iter().filter(|i| i == &id).count(), 1, "{id} listed twice");
            assert!(*id == METATFT || SOURCES.iter().any(|s| s.id() == *id), "{id} has no adapter");
        }
        for source in SOURCES {
            assert!(ids.contains(&source.id()), "{} is not in platforms.json", source.id());
        }
        assert!(platform(&config().default).is_some(), "the default platform is switched off");
        assert_eq!(sanitize_source("gone"), config().default);
    }
}
