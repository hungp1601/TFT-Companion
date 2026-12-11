use crate::round_tracker::augment_icon::*;
use image::RgbImage;

fn fixture(name: &str) -> RgbImage {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/augment_icons")
        .join(name);
    image::open(&p).unwrap_or_else(|e| panic!("{}: {}", p.display(), e)).to_rgb8()
}

fn candidates(names: &[&str]) -> Vec<(String, RgbImage)> {
    names
        .iter()
        .map(|n| (format!("DA_{}", n), fixture(&format!("DA_{}.png", n))))
        .collect()
}

#[test]
fn strip_roundtrips_through_base64_rgb() {
    use base64::Engine;
    let strip = fixture("strip_2-1_urf.png");
    let b64 = base64::engine::general_purpose::STANDARD.encode(strip.as_raw());
    let decoded = decode_strip(&b64).expect("decodes");
    assert_eq!(decoded.dimensions(), (STRIP_W, STRIP_H));
    assert_eq!(decoded.as_raw(), strip.as_raw());
    assert!(decode_strip("AAAA").is_none(), "wrong size is rejected");
}

#[test]
fn locates_one_icon_at_2_1_and_two_at_3_2() {
    let one = locate_augment_icons(&fixture("strip_2-1_urf.png"));
    assert_eq!(one.len(), 1, "{:?}", one);
    let center = one[0].x + one[0].size / 2;
    assert!((96..=108).contains(&center), "{:?}", one);

    let two = locate_augment_icons(&fixture("strip_3-2_urf_promised.png"));
    assert_eq!(two.len(), 2, "{:?}", two);
    assert!(two[0].x < two[1].x);
}

#[test]
fn newest_icon_matches_the_picked_augment() {
    let strip = fixture("strip_2-1_urf.png");
    let icons = locate_augment_icons(&strip);
    let cands = candidates(&["CarveAPath", "KickStart", "URF"]);
    let (api, score) = match_augment_icon(&strip, icons.last().unwrap(), &cands).expect("match");
    assert_eq!(api, "DA_URF", "score {}", score);

    let strip = fixture("strip_3-2_urf_promised.png");
    let icons = locate_augment_icons(&strip);
    let cands = candidates(&["AllThatShimmers", "EpochPlus", "PromisedProtection"]);
    let (api, _) = match_augment_icon(&strip, icons.last().unwrap(), &cands).expect("match");
    assert_eq!(api, "DA_PromisedProtection");
}

#[test]
fn no_match_when_newest_icon_is_not_among_the_offered_cards() {
    // The modal closed via "View Board": the strip still ends with the previous round's augment.
    let strip = fixture("strip_2-1_urf.png");
    let icons = locate_augment_icons(&strip);
    let cands = candidates(&["CarveAPath", "KickStart", "CheatCode"]);
    assert!(match_augment_icon(&strip, icons.last().unwrap(), &cands).is_none());
}

#[test]
fn empty_board_corner_has_no_icons() {
    let mut strip = fixture("strip_2-1_urf.png");
    for p in strip.pixels_mut() {
        *p = image::Rgb([90, 120, 70]);
    }
    assert!(locate_augment_icons(&strip).is_empty());
}


#[test]
fn three_icons_at_4_2_newest_is_gilded_steel() {
    let strip = fixture("strip_4-2_three.png");
    let icons = locate_augment_icons(&strip);
    assert_eq!(icons.len(), 3, "{:?}", icons);
    let cands = candidates(&["GildedSteel", "AllThatShimmers", "EpochPlus"]);
    let (api, _) = match_augment_icon(&strip, icons.last().unwrap(), &cands).expect("match");
    assert_eq!(api, "DA_GildedSteel");
}

fn known(name: &str) -> Option<(String, RgbImage)> {
    Some((format!("DA_{}", name), fixture(&format!("DA_{}.png", name))))
}

#[test]
fn own_board_is_recognised_from_earlier_picks() {
    let strip = fixture("strip_4-2_three.png");
    let icons = locate_augment_icons(&strip);
    // Our 2-1 and 3-2 picks are on the strip: this is our board, two picks confirm it.
    assert_eq!(earlier_icons_match(&strip, &icons, &[known("URF"), known("PromisedProtection")]), Some(2));
    // 2-1 pick unknown: only 3-2 can be checked.
    assert_eq!(earlier_icons_match(&strip, &icons, &[None, known("PromisedProtection")]), Some(1));
}

#[test]
fn someone_elses_board_is_rejected_while_scouting() {
    let strip = fixture("strip_4-2_three.png");
    let icons = locate_augment_icons(&strip);
    // We took Cheat Code at 2-1, so a strip starting with U.R.F belongs to another player.
    assert_eq!(earlier_icons_match(&strip, &icons, &[known("CheatCode"), known("PromisedProtection")]), None);
    // Our known picks in the wrong order are not our strip either.
    assert_eq!(earlier_icons_match(&strip, &icons, &[known("PromisedProtection"), known("URF")]), None);
}

#[test]
fn extra_icons_do_not_block_a_strip_that_holds_our_known_picks() {
    let strip = fixture("strip_4-2_three.png");
    let icons = locate_augment_icons(&strip);
    // Only one augment round recorded before (an augment granted another one, or a round was
    // missed): our known 2-1 pick is still on the strip, so it is ours.
    assert_eq!(earlier_icons_match(&strip, &icons, &[known("URF")]), Some(1));
}

#[test]
fn with_no_known_pick_the_icon_count_must_fit_our_rounds() {
    let strip = fixture("strip_4-2_three.png");
    let icons = locate_augment_icons(&strip);
    assert_eq!(earlier_icons_match(&strip, &icons, &[None, None]), Some(0));
    assert_eq!(earlier_icons_match(&strip, &icons, &[None]), None);
}
