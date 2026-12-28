mod augment;
mod augment_icon;
mod gold_roll;
mod hidden_players;
mod hp;
mod match_replay;
mod ocr;
mod scenarios;
mod session_resume;
mod shop_streak;
mod unit_damage;
#[cfg(target_os = "macos")]
mod unit_damage_ocr;

use crate::augment_scanner::{BoardOcrLine, DetectedAugmentSlot};

pub(super) fn line(text: &str, x: f64, y: f64) -> BoardOcrLine {
    BoardOcrLine {
        text: text.to_string(),
        x,
        y,
        w: 0.05,
        h: 0.03,
        confidence: 0.9,
    }
}

pub(super) fn line_h(text: &str, x: f64, y: f64, h: f64) -> BoardOcrLine {
    BoardOcrLine {
        text: text.to_string(),
        x,
        y,
        w: 0.03,
        h,
        confidence: 0.95,
    }
}

pub(super) fn mock_slot(index: usize, api: &str, name_vi: &str, rarity: &str, tier: &str, ax: f64) -> DetectedAugmentSlot {
    DetectedAugmentSlot {
        index,
        raw_text: name_vi.to_string(),
        confidence: 0.96,
        matched_api_name: Some(api.to_string()),
        name_vi: name_vi.to_string(),
        name_en: api.to_string(),
        name_ko: api.to_string(),
        icon: String::new(),
        rarity: rarity.to_string(),
        tier: tier.to_string(),
        stage_2_1: None,
        stage_3_2: None,
        stage_4_2: None,
        category: "Econ".to_string(),
        notes: String::new(),
        related_comps: vec![],
        popular_units: vec![],
        avg_placement: None,
        match_score: 0.98,
        anchor_x: Some(ax),
        anchor_y: Some(0.50),
    }
}
