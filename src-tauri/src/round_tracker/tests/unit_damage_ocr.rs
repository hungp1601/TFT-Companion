//! Real Vision OCR through the Swift helper on a captured Damage Meter (macOS only).
//!
//! Fixture: a 2560x1440 in-game frame of the expanded "Sát Thương Gây Ra" panel (rest blacked out)
//! for player "Eddy", plus the 8x8 fingerprints of every Set 19 champion icon. Portraits are
//! matched like the UI does (`matchDamageMeterPortraits`): bottom row skipped, same thresholds.

use crate::augment_scanner::{capture_tft_board_ocr_with_opts, BoardOcrPayload};
use crate::round_tracker::unit_damage::extract_unit_damage;
use image::imageops::FilterType;
use std::path::{Path, PathBuf};

const EXPECTED_DAMAGE: [i64; 7] = [1666, 1077, 967, 796, 466, 463, 415];
const EXPECTED_UNITS: [&str; 7] = [
    "DA_Draven19",
    "DA_Syndra19",
    "DA_Amumu19",
    "DA_Ziggs19",
    "DA_Lillia19",
    "DA_Olaf19",
    "DA_Braum19",
];
// Keep in step with src/utils/portraitMatcher.ts
const COMPARED_BYTES: usize = 7 * 8 * 3;
const MAX_MEAN_DIFF: f64 = 40.0;
const MIN_MARGIN: f64 = 8.0;

fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/damage_meter")
}

/// Vision deadlocks (every worker parked on its task-queue semaphore) when several of these
/// 5-strip captures run at once, as cargo's parallel tests would: one capture at a time, as in the app.
static OCR_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn ocr(path: &Path) -> BoardOcrPayload {
    let _one_at_a_time = OCR_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let p = capture_tft_board_ocr_with_opts(Some(path.to_str().unwrap()), Some("vi"), true, false);
    assert!(p.ok, "OCR failed on {}: {:?}", path.display(), p.error);
    p
}

/// The fixture redrawn at another resolution (as a smaller game window would render it).
fn scaled_fixture(w: u32, h: u32) -> PathBuf {
    let img = image::open(fixture_dir().join("meter_own_board_2560x1440.png")).unwrap();
    let out = std::env::temp_dir().join(format!("hexforge_meter_{}x{}_{}.png", w, h, std::process::id()));
    img.resize_exact(w, h, FilterType::Lanczos3).save(&out).unwrap();
    out
}

fn icon_fingerprints() -> Vec<(String, Vec<u8>)> {
    let raw = std::fs::read_to_string(fixture_dir().join("icon_fingerprints.json")).unwrap();
    let json: serde_json::Value = serde_json::from_str(&raw).unwrap();
    json["icons"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(id, hex)| {
            let hex = hex.as_str().unwrap();
            let bytes = (0..hex.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
                .collect();
            (id.clone(), bytes)
        })
        .collect()
}

/// (best id, best mean diff, lead over the runner-up)
fn match_portrait(patch_b64: &str, icons: &[(String, Vec<u8>)]) -> (String, f64, f64) {
    use base64::Engine;
    let patch = base64::engine::general_purpose::STANDARD.decode(patch_b64).unwrap();
    assert_eq!(patch.len(), 192);
    let mut scored: Vec<(f64, &str)> = icons
        .iter()
        .map(|(id, fp)| {
            let sum: u32 = (0..COMPARED_BYTES).map(|i| patch[i].abs_diff(fp[i]) as u32).sum();
            (sum as f64 / COMPARED_BYTES as f64, id.as_str())
        })
        .collect();
    scored.sort_by(|a, b| a.0.total_cmp(&b.0));
    (scored[0].1.to_string(), scored[0].0, scored[1].0 - scored[0].0)
}

fn assert_reads_meter(payload: &BoardOcrPayload, label: &str) {
    let rows = extract_unit_damage(&payload.lines, &payload.damage_rows, "Eddy")
        .unwrap_or_else(|| panic!("{label}: meter not read; rows={:?}", payload.damage_rows));
    let damage: Vec<i64> = rows.iter().map(|r| r.damage).collect();
    assert_eq!(damage, EXPECTED_DAMAGE, "{label}: damage values");

    let icons = icon_fingerprints();
    for (row, want) in rows.iter().zip(EXPECTED_UNITS) {
        assert!(!row.portrait.is_empty(), "{label}: no portrait for {want}");
        let (got, best, margin) = match_portrait(&row.portrait, &icons);
        assert_eq!(got, want, "{label}: best {best:.1}, lead {margin:.1}");
        assert!(
            best < MAX_MEAN_DIFF && margin >= MIN_MARGIN,
            "{label}: {want} would be rejected by the UI (best {best:.1}, lead {margin:.1})"
        );
    }
}

#[test]
fn reads_damage_and_portraits_at_1440p() {
    let p = ocr(&fixture_dir().join("meter_own_board_2560x1440.png"));
    assert_reads_meter(&p, "2560x1440");
}

#[test]
fn reads_damage_and_portraits_at_1080p() {
    let path = scaled_fixture(1920, 1080);
    let p = ocr(&path);
    let _ = std::fs::remove_file(&path);
    assert_reads_meter(&p, "1920x1080");
}

#[test]
fn scouted_board_is_not_recorded_as_yours() {
    let p = ocr(&fixture_dir().join("meter_own_board_2560x1440.png"));
    assert!(extract_unit_damage(&p.lines, &p.damage_rows, "Emo").is_none());
}

#[test]
fn truncated_owner_name_still_counts() {
    let p = ocr(&fixture_dir().join("meter_own_board_2560x1440.png"));
    assert!(extract_unit_damage(&p.lines, &p.damage_rows, "Eddypahm").is_some());
}

#[test]
fn no_rows_without_the_meter_on_screen() {
    let path = std::env::temp_dir().join(format!("hexforge_meter_blank_{}.png", std::process::id()));
    image::RgbImage::from_pixel(2560, 1440, image::Rgb([30, 34, 36])).save(&path).unwrap();
    let p = ocr(&path);
    let _ = std::fs::remove_file(&path);
    assert!(p.damage_rows.is_empty(), "{:?}", p.damage_rows);
}

/// At 720p the sidebar strip is not upscaled and Vision often misses rows: then nothing is recorded,
/// instead of a board with units missing. How much Vision reads here depends on the macOS release
/// (CI's runner reads more than a local 27.x machine), so a full, correct read is accepted too.
#[test]
fn never_records_partial_meter_at_720p() {
    let path = scaled_fixture(1280, 720);
    let p = ocr(&path);
    let _ = std::fs::remove_file(&path);
    if let Some(rows) = extract_unit_damage(&p.lines, &p.damage_rows, "Eddy") {
        let damage: Vec<i64> = rows.iter().map(|r| r.damage).collect();
        assert_eq!(
            damage,
            EXPECTED_DAMAGE,
            "720p: partial or wrong board recorded; ocr rows={:?}",
            p.damage_rows.iter().map(|r| (&r.text, r.y)).collect::<Vec<_>>()
        );
    }
}
