//! The languages of the app and the game. To add one, add a row to `LANGUAGES` here, in
//! macos-helper/Languages.swift and in src/i18n/languages.ts (docs/ARCHITECTURE.md lists the steps).

use std::ops::RangeInclusive;
use std::sync::atomic::{AtomicUsize, Ordering};

pub struct Language {
    /// The same code as in the app's settings.
    pub code: &'static str,
    /// Riot's Data Dragon folder for it.
    pub ddragon: &'static str,
    /// Whether the background scans must be told to read it. The default reads Vietnamese and English.
    pub scan_in: bool,
    /// The characters, for a script where one or two of them make a whole name ("진").
    pub short_names: Option<RangeInclusive<char>>,
    /// Words before the number of your level ("Lv. 6"), in lower case.
    pub level_before: &'static [&'static str],
    /// Words after it ("4레벨").
    pub level_after: &'static [&'static str],
    /// Text near the shop that is no champion, the way `norm_name` writes it.
    pub shop_noise: &'static [&'static str],
}

/// How many languages there are: names come as one text each, in the order of `LANGUAGES`.
pub const COUNT: usize = 3;

pub static LANGUAGES: [Language; COUNT] = [
    Language {
        code: "en",
        ddragon: "en_US",
        scan_in: false,
        short_names: None,
        level_before: &["level", "lv"],
        level_after: &[],
        shop_noise: &[
            "view", "board", "viewboard", "hide", "show", "reroll", "refresh", "close", "cancel", "confirm",
            "clear", "copy", "paste", "save", "settings", "options", "surrender", "exit", "continue", "play",
            "again", "playagain", "victory", "defeat", "lock", "unlock", "team", "planner", "teamplanner",
        ],
    },
    Language {
        code: "vi",
        ddragon: "vi_VN",
        scan_in: false,
        short_names: None,
        level_before: &["cấp", "cap"],
        level_after: &[],
        shop_noise: &[
            "xem", "ban", "dau", "xembandau", "doi", "lai", "doilai", "dong", "huy", "luu", "thoat", "tiep",
            "tuc", "tieptuc", "khoa", "mokhoa", "cai", "dat", "caidat", "dauhang", "thang", "thua",
            "chienthang", "thatbai", "lammoi",
        ],
    },
    Language {
        code: "ko",
        ddragon: "ko_KR",
        scan_in: true,
        short_names: Some('\u{AC00}'..='\u{D7A3}'),
        level_before: &[],
        level_after: &["레벨"],
        // Buy, XP, buy XP, refresh, lock, sell, shop, gold, choose one
        shop_noise: &["구매", "경험치", "경험치구매", "새로고침", "잠금", "판매", "상점", "골드", "하나선택"],
    },
];

/// Whether `c` can be a name all by itself.
pub fn is_short_name(c: char) -> bool {
    LANGUAGES.iter().any(|l| l.short_names.as_ref().is_some_and(|r| r.contains(&c)))
}

/// The language the app is shown in, as a place in `LANGUAGES`. The background scans have no window to ask.
static SHOWN: AtomicUsize = AtomicUsize::new(0);

/// Returns the language when the app was in another one before.
pub fn set_shown(code: &str) -> Option<&'static Language> {
    let new = LANGUAGES.iter().position(|l| l.code == code).unwrap_or(0);
    (SHOWN.swap(new, Ordering::Relaxed) != new).then_some(&LANGUAGES[new])
}

/// The language to read the screen in when the caller names none. None is the default one.
pub fn scan_language() -> Option<&'static str> {
    let shown = &LANGUAGES[SHOWN.load(Ordering::Relaxed)];
    shown.scan_in.then_some(shown.code)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The screen reader and the web views have tables of their own: a new language needs all three.
    #[test]
    fn every_table_has_the_same_languages() {
        let codes = |source: &str, before: &str, after: &str| {
            let mut found: Vec<String> = source
                .lines()
                .filter_map(|l| Some(l.trim().strip_prefix(before)?.split_once(after)?.0.to_string()))
                .collect();
            found.sort();
            found
        };
        let mut ours: Vec<String> = LANGUAGES.iter().map(|l| l.code.to_string()).collect();
        ours.sort();
        assert_eq!(codes(include_str!("../macos-helper/Languages.swift"), "code: \"", "\""), ours);
        assert_eq!(codes(include_str!("../../src/i18n/languages.ts"), "code: \"", "\""), ours);
    }
}
