//! Per-unit damage from TFT's Damage Meter ("Sát Thương Gây Ra" / "Damage Dealt"), kept per round.
//!
//! The Swift helper sends every number it read in the right-hand sidebar together with the portrait
//! fingerprint just left of it. Only numbers stacked under the meter's header count, and only while
//! the meter shows your own board (the header's owner line is your name, not a scouted player's).

use super::ocr::{norm_name, tokens_similar};
use crate::augment_scanner::{BoardOcrLine, DamageMeterRow};
use crate::db::UnitDamageEntry;

/// A round opens with a ~30s planning phase: no combat yet, so whatever the meter shows then is the
/// previous round's fight (its leftover, or its last hits landing after the label flipped).
const PRE_COMBAT_MS: i64 = 20_000;
/// A single unit never deals this much in one round; such a value is a misread.
const MAX_UNIT_DAMAGE: i64 = 200_000;
const MAX_ROWS: usize = 12;
/// How far below the header the meter's rows reach (12 rows ~0.045 apart).
const LIST_SPAN: f64 = 0.6;
/// The meter climbs every OCR pass during combat: store at most this often (shared DB mutex).
const WRITE_INTERVAL_MS: i64 = 3_000;

fn is_damage_dealt_header(text: &str) -> bool {
    let n = norm_name(text);
    // "Gây Ra" also comes back as "Gầy Ka" on small windows; "Nhận Vào" (taken) has no "gay"
    (n.contains("thuong") && n.contains("gay")) || n.contains("damagedealt")
}

/// "967" → 967, "1.666" / "1,666" → 1666. Anything else (OCR noise, decimals) is rejected.
pub(super) fn parse_damage_number(raw: &str) -> Option<i64> {
    let t = raw.trim();
    if t.is_empty() {
        return None;
    }
    if t.chars().all(|c| c.is_ascii_digit()) {
        return if t.len() <= 6 { t.parse().ok() } else { None };
    }
    let sep = if t.contains('.') { '.' } else { ',' };
    if t.contains('.') && t.contains(',') {
        return None;
    }
    let groups: Vec<&str> = t.split(sep).collect();
    let (first, rest) = groups.split_first()?;
    if first.is_empty() || first.len() > 3 || !first.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if rest.is_empty() || rest.len() > 2 {
        return None;
    }
    if !rest.iter().all(|g| g.len() == 3 && g.chars().all(|c| c.is_ascii_digit())) {
        return None;
    }
    groups.concat().parse().ok()
}

/// Read the Damage Meter's rows when it is open on your own board's "Damage Dealt" tab.
pub(super) fn extract_unit_damage(
    lines: &[BoardOcrLine],
    rows: &[DamageMeterRow],
    self_short: &str,
) -> Option<Vec<UnitDamageEntry>> {
    let header = lines.iter().find(|l| is_damage_dealt_header(&l.text))?;

    // The meter names whose board it shows right above the header.
    let self_norm = norm_name(self_short);
    if !self_norm.is_empty() {
        let owner = lines
            .iter()
            .filter(|l| {
                l.y < header.y
                    && header.y - l.y < 0.045
                    && (l.x - header.x).abs() < 0.03
                    && parse_damage_number(&l.text).is_none()
            })
            .max_by(|a, b| a.y.total_cmp(&b.y))?;
        let owner_norm = norm_name(&owner.text);
        // Long names are cut off with an ellipsis ("Eddypah…"): a 3+ char prefix counts.
        let truncated = owner_norm.chars().count() >= 3 && self_norm.starts_with(&owner_norm);
        if owner_norm.is_empty()
            || !(owner_norm == self_norm || truncated || tokens_similar(&owner_norm, &self_norm))
        {
            return None;
        }
    }

    let mut candidates: Vec<(&DamageMeterRow, i64)> = rows
        .iter()
        .filter(|r| r.y > header.y + header.h * 0.5 && r.x >= header.x - 0.02 && r.x <= header.x + 0.12)
        .filter_map(|r| parse_damage_number(&r.text).map(|d| (r, d)))
        .filter(|(_, d)| *d <= MAX_UNIT_DAMAGE)
        .collect();
    candidates.sort_by(|a, b| a.0.y.total_cmp(&b.0.y));

    // Rows hang off the header one after another (~0.045 apart). A skipped or out-of-order row is
    // a misread: drop the whole reading rather than store a board with a unit missing (its share
    // of the damage would be wrong too). A better frame comes along within a second or two.
    let mut out: Vec<UnitDamageEntry> = Vec::new();
    let mut last_y = header.y;
    for (row, damage) in candidates {
        let gap = row.y - last_y;
        if gap < 0.015 {
            continue; // a second read of the same row
        }
        if row.y - header.y > LIST_SPAN {
            break; // below the meter
        }
        if gap > if out.is_empty() { 0.09 } else { 0.07 } {
            return None;
        }
        if out.last().is_some_and(|prev| damage > prev.damage) {
            return None;
        }
        last_y = row.y;
        out.push(UnitDamageEntry {
            portrait: row.patch.clone(),
            damage,
        });
        if out.len() >= MAX_ROWS {
            break;
        }
    }
    (!out.is_empty()).then_some(out)
}

fn total(entries: &[UnitDamageEntry]) -> i64 {
    entries.iter().map(|e| e.damage).sum()
}

fn same_values(a: &[UnitDamageEntry], b: &[UnitDamageEntry]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.damage == y.damage)
}

/// Best Damage Meter reading of the current round, and of the round before it.
#[derive(Debug, Default)]
pub(super) struct UnitDamageTracker {
    stage: Option<String>,
    best: Vec<UnitDamageEntry>,
    stage_started_ms: i64,
    prev_stage: Option<String>,
    prev_best: Vec<UnitDamageEntry>,
    /// Newest improvement not yet written to SQLite.
    pending: Option<(String, Vec<UnitDamageEntry>)>,
    last_write_ms: i64,
}

/// Queue `update` (from [`observe`]) and return what is due to be written now: an improvement for
/// another stage than the queued one flushes the queued one at once, otherwise writes are spaced
/// `WRITE_INTERVAL_MS` apart. Call every tick, even without a reading, so the last value lands.
pub(super) fn take_due_writes(
    tr: &mut UnitDamageTracker,
    update: Option<(String, Vec<UnitDamageEntry>)>,
    now: i64,
) -> Vec<(String, Vec<UnitDamageEntry>)> {
    let mut due = Vec::new();
    if let Some(update) = update {
        if let Some(queued) = tr.pending.take() {
            if queued.0 != update.0 {
                due.push(queued);
            }
        }
        tr.pending = Some(update);
    }
    if tr.pending.is_some() && now.saturating_sub(tr.last_write_ms) >= WRITE_INTERVAL_MS {
        due.extend(tr.pending.take());
    }
    if !due.is_empty() {
        tr.last_write_ms = now;
    }
    due
}

/// The improvement still waiting to be written (the session is closing).
pub(super) fn take_pending(tr: &mut UnitDamageTracker) -> Option<(String, Vec<UnitDamageEntry>)> {
    tr.pending.take()
}

/// Track the stage on every tick (meter visible or not), so a round's start time is when it began,
/// not when the meter was first seen in it.
pub(super) fn sync_stage(tr: &mut UnitDamageTracker, stage: &str, now: i64) {
    if tr.stage.as_deref() == Some(stage) {
        return;
    }
    if tr.stage.is_some() {
        tr.prev_stage = tr.stage.take();
        tr.prev_best = std::mem::take(&mut tr.best);
    }
    tr.stage = Some(stage.to_string());
    tr.best.clear();
    tr.stage_started_ms = now;
}

/// Feed one meter reading taken during `stage`. Returns the (stage, rows) to store when it improved
/// a round's record.
///
/// The meter keeps the last fight on screen after it ends, often into the next round's planning
/// phase. During the round's fight and right after it (label unchanged) a reading is this round's;
/// in the first `PRE_COMBAT_MS` of a round (planning, or a carousel: `pre_combat`) it can only be the
/// previous round's. Within a round damage only climbs: a higher total replaces the record, a much
/// lower one means a new fight started and the record so far was a leftover.
pub(super) fn observe(
    tr: &mut UnitDamageTracker,
    stage: &str,
    pre_combat: bool,
    reading: Vec<UnitDamageEntry>,
    now: i64,
) -> Option<(String, Vec<UnitDamageEntry>)> {
    sync_stage(tr, stage, now);

    let planning = pre_combat || now.saturating_sub(tr.stage_started_ms) < PRE_COMBAT_MS;
    if planning && tr.prev_stage.is_some() {
        if !tr.prev_best.is_empty() && total(&reading) <= total(&tr.prev_best) {
            return None;
        }
        tr.prev_best = reading.clone();
        return tr.prev_stage.clone().map(|s| (s, reading));
    }

    // Still the previous fight on screen while planning drags on
    if tr.best.is_empty() && !tr.prev_best.is_empty() && same_values(&reading, &tr.prev_best) {
        return None;
    }

    let (new_total, best_total) = (total(&reading), total(&tr.best));
    let improved = tr.best.is_empty() || new_total > best_total;
    let combat_restarted = !tr.best.is_empty() && new_total * 2 < best_total;
    if !(improved || combat_restarted) || reading == tr.best {
        return None;
    }
    tr.best = reading.clone();
    Some((stage.to_string(), reading))
}
