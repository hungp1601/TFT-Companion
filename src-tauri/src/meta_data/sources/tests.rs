use super::tftacademy::TftAcademy;
use super::*;
use crate::meta_data::{load_augment_tiers_map, load_meta_comps, load_meta_items, save_meta_comps, save_meta_items};
use crate::meta_data::{MetaComp, MetaCompBuild, MetaItem};

fn comp(id: &str, name: &str, units: &[&str], carry: &str, avg: f64) -> MetaComp {
    MetaComp {
        cluster_id: id.into(),
        name: name.into(),
        tft_set: "TFTSet19".into(),
        units: units.iter().map(|u| u.to_string()).collect(),
        traits: vec![],
        builds: vec![MetaCompBuild { unit: carry.into(), items: vec![], avg }],
        avg_placement: avg,
        pick_count: 1000,
        levelling: "Fast 8".into(),
        rank_avg: None,
    }
}

fn guide(title: &str, units: &[&str], carry: &str, tier: &str) -> SourceComp {
    SourceComp {
        title: title.into(),
        units: units.iter().map(|u| u.to_string()).collect(),
        carry: carry.into(),
        tier: tier.into(),
    }
}

fn rank_of(comps: &[MetaComp], id: &str) -> Option<f64> {
    comps.iter().find(|c| c.cluster_id == id)?.rank_avg
}

#[test]
fn academy_comps_skip_hidden_guides_and_unknown_tiers() {
    let raw = r#"{"guides":[
        {"title":"Chordekaiser ","tier":"C","isPublic":true,"mainChampion":{"apiName":"DA_M","cost":5},"finalComp":[{"apiName":"DA_M","items":[]},{"apiName":"DA_O"}]},
        {"title":"Gu Feng","tier":"X","isPublic":true,"mainChampion":null,"finalComp":[{"apiName":"DA_X"}]},
        {"title":"Draft","tier":"S","isPublic":false,"mainChampion":null,"finalComp":[]},
        {"title":"Unranked","tier":"","isPublic":true,"mainChampion":null,"finalComp":[]}
    ]}"#;
    let got = TftAcademy.parse(TierSection::Comps, raw).unwrap().comps;
    assert_eq!(got, vec![guide("Chordekaiser", &["DA_M", "DA_O"], "DA_M", "C"), guide("Gu Feng", &["DA_X"], "", "X")]);
    assert!(TftAcademy.parse(TierSection::Comps, "<html>").is_err());
}

#[test]
fn academy_items_use_the_newest_filled_list_of_each_type() {
    let raw = r#"{"items_tierlists":[
        {"type":"emblems","updated":"2026-12-22","tier":{"S":["DA_E1"],"A":[]}},
        {"type":"emblems","updated":"2026-11-21","tier":{"C":["DA_E1","DA_Old"]}},
        {"type":"radiants","updated":"2026-12-30","tier":{"S":[]}},
        {"type":"radiants","updated":"2026-12-01","tier":{"B":["DA_R"]}}
    ]}"#;
    let mut got = TftAcademy.parse(TierSection::Items, raw).unwrap().entries;
    got.sort_by(|a, b| a.id.cmp(&b.id));
    let got: Vec<_> = got.iter().map(|e| (e.id.as_str(), e.tier.as_str())).collect();
    assert_eq!(got, [("DA_E1", "S"), ("DA_R", "B")]);
}

#[test]
fn academy_augments_keep_overall_and_stage_tiers() {
    let raw = r#"{"augments_tierlists":[
        {"augmenttier":1,"stage":"All","updated":"1","tier":{"A":["DA_X"]}},
        {"augmenttier":1,"stage":"2-1","updated":"2","tier":{"S":["DA_X"]}},
        {"augmenttier":1,"stage":"4-2","updated":"2","tier":{"C":["DA_X","DA_StageOnly"]}}
    ]}"#;
    let got = TftAcademy.parse(TierSection::Augments, raw).unwrap().entries;
    assert_eq!(got, vec![SourceEntry {
        id: "DA_X".into(),
        tier: "A".into(),
        stage_2_1: Some("S".into()),
        stage_3_2: None,
        stage_4_2: Some("C".into()),
    }]);
}

#[test]
fn academy_augments_use_riot_ids() {
    let raw = r#"{"augments_tierlists":[
        {"augmenttier":2,"stage":"All","updated":"1","tier":{"A":["DA_BlindBoxPlus","DA_StrangeDuet"]}},
        {"augmenttier":2,"stage":"3-2","updated":"1","tier":{"S":["DA_BlindBoxPlus"]}}
    ]}"#;
    let mut got = TftAcademy.parse(TierSection::Augments, raw).unwrap().entries;
    got.sort_by(|a, b| a.id.cmp(&b.id));
    let ids: Vec<_> = got.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(ids, ["DA_DangerousDuet", "DA_VIPAccessPlus"]);
    assert_eq!(got[1].stage_3_2.as_deref(), Some("S"));
}

#[test]
fn a_guide_rates_only_the_comp_it_describes() {
    let jax = ["Jax", "Kennen", "Lillia", "Nasus", "KSante"];
    let mut comps = vec![
        comp("main", "DA_Bodyguard19, Jax", &jax, "Jax", 4.33),
        comp("variant", "DA_Bodyguard19, Jax", &["Jax", "Kennen", "Lillia", "Nasus", "Vi"], "Jax", 5.02),
        comp("hero", "Kennen_HeroAugment", &jax, "Kennen", 4.52),
        comp("other", "Zoe", &["Zoe", "Lux", "Kennen"], "Zoe", 4.5),
    ];
    let guides = [
        guide("JAXDD", &jax, "Jax", "A"),
        guide("Electric Kennen", &["Kennen", "Lillia", "Nasus", "KSante", "Ekko"], "Kennen", "X"),
    ];
    rank_comps_with(&mut comps, Some(&guides));
    assert_eq!(rank_of(&comps, "main"), Some(4.30));
    assert_eq!(rank_of(&comps, "variant"), None);
    // Same board as JAXDD, but a hero-augment comp only takes situational guides.
    assert_eq!(rank_of(&comps, "hero"), None);
    assert_eq!(rank_of(&comps, "other"), None);
}

#[test]
fn the_picked_source_decides_the_order() {
    let mut comps = vec![
        comp("situational", "C1", &["C1", "C2"], "C1", 4.05),
        comp("stats", "A1", &["A1", "A2"], "A1", 4.10),
        comp("curated", "B1", &["B1", "B2"], "B1", 4.40),
    ];
    let guides = [
        guide("a", &["A1", "A2"], "A1", "C"),
        guide("b", &["B1", "B2"], "B1", "S"),
        guide("c", &["C1", "C2"], "C1", "X"),
    ];
    let order = |comps: &[MetaComp]| comps.iter().map(|c| c.cluster_id.clone()).collect::<Vec<_>>();

    rank_comps_with(&mut comps, Some(&guides));
    assert_eq!(order(&comps), ["curated", "stats", "situational"]);
    assert_eq!(comps[2].rank_avg, None);
    // The real average is never rewritten.
    assert_eq!((comps[0].rank_avg, comps[0].avg_placement), (Some(4.10), 4.40));

    rank_comps_with(&mut comps, None);
    assert_eq!(order(&comps), ["situational", "stats", "curated"]);
    assert_eq!(comps[1].rank_avg, Some(4.10));
}

#[test]
fn only_the_picked_source_reports_a_failed_list() {
    let conn = crate::db::init_database(":memory:").unwrap();
    let source: &'static dyn TierSource = &TftAcademy;
    let failed = || vec![(source, TierSection::Comps, Err("HTTP 503".to_string()))];
    assert!(save_fetched(&conn, 19, METATFT, failed()).is_empty());
    assert_eq!(save_fetched(&conn, 19, "tftacademy", failed()), ["TFT Academy comps: HTTP 503"]);

    let entry = SourceEntry { id: "DA_R".into(), tier: "S".into(), ..Default::default() };
    let payload = SourcePayload { entries: vec![entry], ..Default::default() };
    assert!(save_fetched(&conn, 19, METATFT, vec![(source, TierSection::Items, Ok(payload))]).is_empty());
    assert_eq!(load_payload(&conn, "tftacademy", TierSection::Items).unwrap().len(), 1);
}

#[test]
fn cached_rows_follow_the_setting_and_ignore_another_sets_list() {
    // Needs both platforms in full; switching one off in platforms.json is not a failure.
    let full = |id: &str| platform(id).is_some_and(|p| TierSection::ALL.iter().all(|s| p.covers(*s)));
    if !full(METATFT) || !full(TftAcademy.id()) {
        eprintln!("skipped: a platform is partly switched off in platforms.json");
        return;
    }
    let conn = crate::db::init_database(":memory:").unwrap();
    save_meta_comps(&conn, &[comp("c", "Jax", &["Jax", "Vi"], "Jax", 4.1)]).unwrap();
    save_meta_items(&conn, &[MetaItem {
        item_name: "DA_I".into(),
        name_en: String::new(),
        name_vi: String::new(),
        name_ko: String::new(),
        tier: "S".into(),
        item_type: "Craftable".into(),
        avg_placement: 4.0,
        win_rate: 10.0,
        top4_rate: 50.0,
        frequency: 100,
        popular_units: vec![],
    }])
    .unwrap();
    assert!(sources_missing(&conn));

    let id = TftAcademy.id();
    let entries = |id: &str, tier: &str| SourcePayload {
        entries: vec![SourceEntry { id: id.into(), tier: tier.into(), stage_2_1: Some("S".into()), ..Default::default() }],
        ..Default::default()
    };
    let comps = SourcePayload { comps: vec![guide("J", &["Jax", "Vi"], "Jax", "C")], ..Default::default() };
    save_payload(&conn, id, TierSection::Comps, 19, &comps).unwrap();
    save_payload(&conn, id, TierSection::Items, 19, &entries("DA_I", "C")).unwrap();
    save_payload(&conn, id, TierSection::Augments, 19, &entries("DA_Aug", "C")).unwrap();
    assert!(!sources_missing(&conn));

    crate::db::set_setting(&conn, META_SOURCE_KEY, METATFT).unwrap();
    assert_eq!(load_meta_items(&conn, 5).unwrap()[0].tier, "S");
    assert!(source_state(&conn).platforms.iter().all(|p| p.ready));

    crate::db::set_setting(&conn, META_SOURCE_KEY, id).unwrap();
    assert_eq!(load_meta_comps(&conn, 5).unwrap()[0].rank_avg, Some(4.70));
    assert_eq!(load_meta_items(&conn, 5).unwrap()[0].tier, "C");
    let augments = load_augment_tiers_map(&conn).unwrap();
    assert_eq!((augments["DA_Aug"].tier.as_str(), augments["DA_Aug"].stage_2_1.as_deref()), ("C", Some("S")));

    crate::db::set_setting(&conn, META_SOURCE_KEY, METATFT).unwrap();
    assert_eq!(load_meta_items(&conn, 5).unwrap()[0].tier, "S");
    assert!(!load_augment_tiers_map(&conn).unwrap().contains_key("DA_Aug"));

    crate::db::set_setting(&conn, META_SOURCE_KEY, id).unwrap();
    save_payload(&conn, id, TierSection::Items, 18, &entries("DA_I", "C")).unwrap();
    assert_eq!(load_meta_items(&conn, 5).unwrap()[0].tier, "S");
}

/// Live check against the real sites: `cargo test --lib live_sources -- --ignored --nocapture`.
/// Set `HEXFORGE_DUMP` to a folder to write the ranked rows of every selection there.
#[tokio::test]
#[ignore]
async fn live_sources_match_the_statistics() {
    let conn = std::sync::Mutex::new(crate::db::init_database(":memory:").unwrap());
    let res = crate::meta_data::sync_all_meta_data(&conn, true).await;
    assert!(res.errors.is_empty(), "{:?}", res.errors);
    let conn = conn.into_inner().unwrap();
    for source in SOURCES.iter().map(|s| s.id()).chain([METATFT]) {
        crate::db::set_setting(&conn, META_SOURCE_KEY, source).unwrap();
        let comps = load_meta_comps(&conn, 100).unwrap();
        let items = load_meta_items(&conn, 200).unwrap();
        let augments = crate::meta_data::load_meta_augments(&conn).unwrap();
        println!("== {source}: {} comps", comps.len());
        for c in &comps {
            println!("{:>5.2} {:?} {}", c.avg_placement, c.rank_avg, c.name);
        }
        let ranked = comps.iter().filter(|c| c.rank_avg.is_some()).count();
        assert!(ranked * 5 > comps.len() * 2, "only {ranked} comps ranked");
        if let Ok(dir) = std::env::var("HEXFORGE_DUMP") {
            let out = serde_json::json!({
                "state": source_state(&conn), "comps": comps, "items": items, "augments": augments, "patch": res.game_patch,
            });
            std::fs::write(format!("{dir}/{source}.json"), out.to_string()).unwrap();
        }
    }
}
