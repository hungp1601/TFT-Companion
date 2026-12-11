//! Players in streamer mode ("Hide names"): the lobby sources (TFT.log, LCU, Live Client API) give
//! them no name at all (`nameVisibilityType: HIDDEN`, empty `gameName`), and the game shows a
//! stand-in name in the sidebar instead (their tactician's, e.g. "Dango"). Without a roster entry
//! their HP is never read. A sidebar row with an HP number whose name matches no roster player is
//! adopted as such a player once it has been read in several frames over more than one round.

use std::collections::HashMap;

use super::ocr::{norm_name, parse_ocr_hp_token, score_lobby_name_match, short_name, tokens_similar};
use crate::augment_scanner::BoardOcrLine;

const MAX_LOBBY: usize = 8;
/// Frames a stand-in name must be read in before it joins the roster...
const MIN_HITS: u32 = 4;
/// ...and distinct rounds: a popup or tooltip can sit over the sidebar for a whole round.
const MIN_STAGES: usize = 2;

#[derive(Debug, Default)]
struct Sighting {
    display: String,
    hits: u32,
    stages: Vec<String>,
}

#[derive(Debug, Default)]
pub(super) struct HiddenPlayerTracker {
    seen: HashMap<String, Sighting>,
    /// Stand-in names added to the roster this match, in order.
    pub(super) adopted: Vec<String>,
}

/// Names in the sidebar's name column that sit on a row with an HP number and match neither you
/// nor any roster player.
pub(super) fn unknown_sidebar_names(lines: &[BoardOcrLine], lobby_players: &[String], self_short: &str) -> Vec<String> {
    let in_sidebar = |l: &BoardOcrLine| l.y >= 0.13 && l.y <= 0.90;
    let hp_rows: Vec<(f64, f64)> = lines
        .iter()
        .filter(|l| in_sidebar(l) && l.x >= 0.88 && parse_ocr_hp_token(&l.text).is_some())
        .map(|l| (l.x, l.y))
        .collect();

    let self_norm = norm_name(self_short);
    let roster: Vec<String> = lobby_players.iter().map(|p| norm_name(&short_name(p))).collect();
    let mut out: Vec<String> = Vec::new();
    for l in lines.iter().filter(|l| in_sidebar(l) && l.x >= 0.82 && l.x < 0.95) {
        let text = l.text.trim();
        if parse_ocr_hp_token(text).is_some() {
            continue;
        }
        // "Dango 58": name and HP read as one line
        let (name, merged_hp) = match text.rsplit_once(char::is_whitespace) {
            Some((n, last)) if parse_ocr_hp_token(last).is_some() => (n.trim(), true),
            _ => (text, false),
        };
        let nn = norm_name(name);
        if nn.chars().count() < 3 || !nn.chars().any(char::is_alphabetic) {
            continue;
        }
        let has_hp = merged_hp || hp_rows.iter().any(|&(hx, hy)| hx > l.x && (hy - l.y).abs() <= 0.025);
        if !has_hp {
            continue;
        }
        let known = (!self_norm.is_empty() && score_lobby_name_match(&nn, &self_norm).is_some())
            || roster.iter().any(|pn| score_lobby_name_match(&nn, pn).is_some());
        if known || out.iter().any(|o| norm_name(o) == nn) {
            continue;
        }
        out.push(name.to_string());
    }
    out
}

/// Count this frame's unknown sidebar names (read during `stage`) and add the ones seen often
/// enough to `lobby_players`. Returns the names added.
pub(super) fn observe_hidden_names(
    tr: &mut HiddenPlayerTracker,
    lobby_players: &mut Vec<String>,
    self_short: &str,
    names: &[String],
    stage: &str,
) -> Vec<String> {
    // Without a roster every name is "unknown": nothing to tell a stand-in from a real player.
    let self_norm = norm_name(self_short);
    let opponents = lobby_players.iter().filter(|p| norm_name(&short_name(p)) != self_norm).count();
    if opponents < 2 {
        return Vec::new();
    }
    let mut added = Vec::new();
    for name in names {
        if lobby_players.len() >= MAX_LOBBY {
            break;
        }
        let nn = norm_name(name);
        // An OCR variant of a name already adopted ("Dang0" for "Dango")
        if tr.adopted.iter().any(|a| tokens_similar(&norm_name(a), &nn)) {
            continue;
        }
        let s = tr.seen.entry(nn).or_insert_with(|| Sighting {
            display: name.clone(),
            ..Default::default()
        });
        s.hits += 1;
        if !s.stages.iter().any(|x| x == stage) {
            s.stages.push(stage.to_string());
        }
        if s.hits >= MIN_HITS && s.stages.len() >= MIN_STAGES {
            let display = s.display.clone();
            lobby_players.push(display.clone());
            tr.adopted.push(display.clone());
            added.push(display);
        }
    }
    added
}

/// Roster size from the lobby sources alone (adopted stand-in names left out).
pub(super) fn known_roster_len(tr: &HiddenPlayerTracker, lobby_players: &[String]) -> usize {
    lobby_players.iter().filter(|p| !tr.adopted.contains(p)).count()
}

/// A fuller roster from the lobby sources, plus the adopted stand-in names it does not cover.
pub(super) fn merge_roster(tr: &HiddenPlayerTracker, fresh: &[String]) -> Vec<String> {
    let mut out: Vec<String> = fresh.to_vec();
    for a in &tr.adopted {
        if out.len() >= MAX_LOBBY {
            break;
        }
        let an = norm_name(a);
        if !out.iter().any(|p| norm_name(&short_name(p)) == an) {
            out.push(a.clone());
        }
    }
    out
}
