//! Read the picked augment from the icon strip TFT draws at the top-left corner of the player's
//! board: one icon per augment taken, on a dark plate centered under the corner, newest on the
//! right. Swift crops that strip to a fixed STRIP_W x STRIP_H RGB image (`augment_strip` in the
//! board OCR payload); this module finds the icons on it and matches the newest one against the
//! cards that were offered.

use base64::Engine;
use image::{imageops, RgbImage};

/// Size of the strip Swift sends (BoardOcr.swift AUGMENT_STRIP_W / AUGMENT_STRIP_H).
pub const STRIP_W: u32 = 200;
pub const STRIP_H: u32 = 78;

/// Side of the square both images are scaled to before comparing.
const CMP: u32 = 24;
/// A pixel is part of the plate behind the icons when no channel exceeds this.
const DARK_MAX: u8 = 45;
/// Lowest similarity accepted, and how far ahead of the runner-up it must be.
const MIN_SCORE: f32 = 0.60;
const MIN_MARGIN: f32 = 0.15;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IconBox {
    pub x: u32,
    pub y: u32,
    pub size: u32,
}

pub fn decode_strip(b64: &str) -> Option<RgbImage> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
    RgbImage::from_raw(STRIP_W, STRIP_H, bytes)
}

fn is_dark(p: &image::Rgb<u8>) -> bool {
    p.0.iter().all(|&c| c <= DARK_MAX)
}

/// Longest run of dark pixels on row `y`, as (len, start, end inclusive).
fn longest_dark_run(strip: &RgbImage, y: u32) -> (u32, u32, u32) {
    let mut best = (0, 0, 0);
    let mut start: Option<u32> = None;
    for x in 0..=strip.width() {
        let dark = x < strip.width() && is_dark(strip.get_pixel(x, y));
        match (dark, start) {
            (true, None) => start = Some(x),
            (false, Some(s)) => {
                if x - s > best.0 {
                    best = (x - s, s, x - 1);
                }
                start = None;
            }
            _ => {}
        }
    }
    best
}

/// Icons on the dark plate, left to right. Empty when no plate is found (no augment yet, or the
/// corner is covered).
///
/// The plate is found from its top and bottom margins: there every row is dark across the whole
/// plate, while rows through the icons are broken up by their bright artwork (so columns are no
/// use for this either).
pub fn locate_augment_icons(strip: &RgbImage) -> Vec<IconBox> {
    let (w, h) = strip.dimensions();
    if w < 20 || h < 20 {
        return Vec::new();
    }
    let runs: Vec<(u32, u32, u32)> = (0..h).map(|y| longest_dark_run(strip, y)).collect();
    let Some(&(longest, _, _)) = runs.iter().max_by_key(|r| r.0) else {
        return Vec::new();
    };
    if longest < h / 3 {
        return Vec::new();
    }
    // Margin rows: as long as the longest run and in the same place.
    let full: Vec<(u32, u32, u32)> = runs
        .iter()
        .enumerate()
        .filter(|(_, r)| r.0 * 10 >= longest * 9)
        .map(|(y, r)| (y as u32, r.1, r.2))
        .collect();
    let mut starts: Vec<u32> = full.iter().map(|r| r.1).collect();
    let mut ends: Vec<u32> = full.iter().map(|r| r.2).collect();
    starts.sort_unstable();
    ends.sort_unstable();
    let (x0, x1) = (starts[starts.len() / 2], ends[ends.len() / 2]);
    let rows: Vec<u32> = full
        .iter()
        .filter(|r| r.1.abs_diff(x0) <= 3 && r.2.abs_diff(x1) <= 3)
        .map(|r| r.0)
        .collect();
    if rows.len() < 4 {
        return Vec::new();
    }
    let (y0, y1) = (rows[0], rows[rows.len() - 1]);
    let size = (y1 - y0 + 1) as f32;
    let plate_w = (x1 - x0 + 1) as f32;
    // An icon is ~50px on a 1440p screen, i.e. ~0.65 of the strip height; the plate is centered.
    if !(0.36..=0.95).contains(&(size / h as f32)) || x0 > w / 2 + 10 || x1 + 10 < w / 2 {
        return Vec::new();
    }
    let n = (plate_w / size).round();
    if !(1.0..=4.0).contains(&n) || (plate_w - n * size).abs() > size * 0.35 {
        return Vec::new();
    }
    let n = n as u32;
    let step = plate_w / n as f32;
    let side = step.min(size).round() as u32;
    (0..n)
        .map(|i| IconBox {
            x: x0 + (i as f32 * step).round() as u32,
            y: y0,
            size: side,
        })
        .collect()
}

/// Mean-centered, unit-length RGB vector of `img` after trimming `inset` of each side.
fn signature(img: &RgbImage, inset: f32) -> Option<Vec<f32>> {
    let (w, h) = img.dimensions();
    let mx = (w as f32 * inset) as u32;
    let my = (h as f32 * inset) as u32;
    if w <= 2 * mx + 4 || h <= 2 * my + 4 {
        return None;
    }
    let inner = imageops::crop_imm(img, mx, my, w - 2 * mx, h - 2 * my).to_image();
    let small = imageops::resize(&inner, CMP, CMP, imageops::FilterType::Triangle);
    let mut v: Vec<f32> = small.as_raw().iter().map(|&c| c as f32).collect();
    let mean = v.iter().sum::<f32>() / v.len() as f32;
    v.iter_mut().for_each(|c| *c -= mean);
    let norm = v.iter().map(|c| c * c).sum::<f32>().sqrt();
    if norm < 1e-3 {
        return None;
    }
    v.iter_mut().for_each(|c| *c /= norm);
    Some(v)
}

fn similarity(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

/// Which of `candidates` (api_name, icon image) the icon at `icon` shows. `None` unless the best
/// is clearly similar and clearly ahead of the others. Returns the api name and its score.
pub fn match_augment_icon(
    strip: &RgbImage,
    icon: &IconBox,
    candidates: &[(String, RgbImage)],
) -> Option<(String, f32)> {
    if icon.x + icon.size > strip.width() || icon.y + icon.size > strip.height() {
        return None;
    }
    let tile = imageops::crop_imm(strip, icon.x, icon.y, icon.size, icon.size).to_image();
    let tile_sig = signature(&tile, 0.08)?;
    let mut scored: Vec<(f32, &str)> = candidates
        .iter()
        .filter_map(|(api, img)| {
            // The game draws the icon a little zoomed in compared with the source art.
            [0.08f32, 0.15]
                .iter()
                .filter_map(|&inset| signature(img, inset))
                .map(|sig| similarity(&tile_sig, &sig))
                .reduce(f32::max)
                .map(|s| (s, api.as_str()))
        })
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let (best, api) = *scored.first()?;
    let second = scored.get(1).map(|s| s.0).unwrap_or(-1.0);
    (best >= MIN_SCORE && best - second >= MIN_MARGIN).then(|| (api.to_string(), best))
}

/// Whether the strip is ours. `earlier` = our augment rounds before this one, in order, with
/// the pick when it is known for sure. While scouting another board the strip shows that
/// player's augments, which fails this check unless they took the very same ones.
/// - With known earlier picks, they must all be on the strip, left of the newest icon, in the
///   same order. Other icons may sit between them (an augment that grants another augment, or a
///   round we did not record).
/// - With none known (first augment, or none read for sure), all there is to go on is the count:
///   one icon per augment round.
/// Returns how many earlier picks were confirmed, or `None` when the strip is not ours.
pub fn earlier_icons_match(
    strip: &RgbImage,
    icons: &[IconBox],
    earlier: &[Option<(String, RgbImage)>],
) -> Option<usize> {
    let Some((_, older)) = icons.split_last() else {
        return None;
    };
    let known: Vec<&(String, RgbImage)> = earlier.iter().flatten().collect();
    if known.is_empty() {
        return (icons.len() == earlier.len() + 1).then_some(0);
    }
    let mut next = 0;
    for pick in &known {
        let found = older[next..]
            .iter()
            .position(|icon| match_augment_icon(strip, icon, std::slice::from_ref(*pick)).is_some())?;
        next += found + 1;
    }
    Some(known.len())
}
