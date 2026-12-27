use super::*;

#[test]
fn test_parse_metatft_comps_json() {
    let sample = r#"{
        "tft_set": "TFTSet19",
        "results": {
            "data": {
                "cluster_details": {
                    "430000": {
                        "name_string": "DA_Virtuosos19, DA_Jhin19",
                        "units_string": "DA_Galio19, DA_Jhin19",
                        "traits_string": "DA_Virtuosos19_2, DA_Jazz19_2",
                        "overall": {"count": 49662, "avg": 3.9086},
                        "levelling": "Fast 8",
                        "builds": [
                            {"unit": "DA_Jhin19", "avg": 2.94, "buildName": ["DA_InfinityEdge", "DA_LastWhisper"]}
                        ],
                        "top_augments": []
                    }
                }
            }
        }
    }"#;
    let (set, comps) = parse_metatft_comps_json(sample).unwrap();
    assert_eq!(set, "TFTSet19");
    assert_eq!(comps.len(), 1);
    assert_eq!(comps[0].levelling, "Fast 8");
    assert_eq!(comps[0].units.len(), 2);
    assert_eq!(comps[0].builds[0].items.len(), 2);
}

#[test]
fn test_vietnamese_fuzzy_match() {
    let dict = vec![
        AugmentDictEntry {
            api_name: "TFT_Augment_PandorasItems".into(),
            name_en: "Pandora's Items".into(),
            name_vi: "Hộp Pandora".into(),
            name_ko: "판도라의 아이템".into(),
            desc_en: String::new(),
            desc_vi: String::new(),
            desc_ko: String::new(),
            icon: String::new(),
            tier_type: "Silver".into(),
        },
        AugmentDictEntry {
            api_name: "TFT_Augment_JeweledLotus".into(),
            name_en: "Jeweled Lotus".into(),
            name_vi: "Khảm Bảo Thạch".into(),
            name_ko: "보석 연꽃".into(),
            desc_en: String::new(),
            desc_vi: String::new(),
            desc_ko: String::new(),
            icon: String::new(),
            tier_type: "Gold".into(),
        },
    ];
    // Simulated noisy OCR without Vietnamese tone marks
    let (matched, score) = match_augment_text("Hop Pandora", &dict).unwrap();
    assert_eq!(matched.api_name, "TFT_Augment_PandorasItems");
    assert!(score >= 0.9);

    let (matched_en, _) = match_augment_text("Jeweled Lotuz", &dict).unwrap();
    assert_eq!(matched_en.api_name, "TFT_Augment_JeweledLotus");

    let (matched_ko, score_ko) = match_augment_text("판도라의 아이템", &dict).unwrap();
    assert_eq!(matched_ko.api_name, "TFT_Augment_PandorasItems");
    assert!(score_ko >= 0.9);

    let cached: Vec<CachedAugmentEntry> = dict
        .iter()
        .cloned()
        .map(|entry| CachedAugmentEntry {
            norm_vi: normalize_for_match(&entry.name_vi),
            norm_en: normalize_for_match(&entry.name_en),
            norm_ko: normalize_for_match(&entry.name_ko),
            entry,
        })
        .collect();
    let (cached_ko, _) = match_augment_cached("보석 연꽃", &cached).unwrap();
    assert_eq!(cached_ko.api_name, "TFT_Augment_JeweledLotus");
}

#[test]
fn test_infer_augment_rarity_token_boundary() {
    assert_eq!(parsers::infer_augment_rarity("DA_InvestedPlus", ""), "Unknown");
    assert_eq!(parsers::infer_augment_rarity("DA_ItemGrabBag", ""), "Unknown");
    assert_eq!(parsers::infer_augment_rarity("TFT_Augment_CyberneticImplants_I", ""), "Silver");
    assert_eq!(parsers::infer_augment_rarity("TFT_Augment_CyberneticImplants_II", ""), "Gold");
    assert_eq!(parsers::infer_augment_rarity("TFT_Augment_CyberneticImplants_III", ""), "Prismatic");
}

#[test]
fn latest_metatft_patch_picks_newest_b_patch() {
    let raw = r#"{"games":[
        {"patch":"18.7","b_patch_version":"","count":4576},
        {"patch":"19.1","b_patch_version":"b","count":12617080},
        {"patch":"19.1","b_patch_version":"c","count":31064300}
    ]}"#;
    assert_eq!(latest_metatft_patch(raw).as_deref(), Some("19.1c"));
    // Numeric compare: 19.10 is newer than 19.9.
    let raw = r#"{"games":[{"patch":"19.10","b_patch_version":""},{"patch":"19.9","b_patch_version":"b"}]}"#;
    assert_eq!(latest_metatft_patch(raw).as_deref(), Some("19.10"));
    assert_eq!(latest_metatft_patch(r#"{"results":[]}"#), None);
}

#[test]
fn meta_sample_filter_round_trips_and_sanitizes() {
    let f = MetaSampleFilter::parse("master|7");
    assert_eq!(f, MetaSampleFilter { rank: "MASTER".into(), days: 7 });
    assert_eq!(f.rank_param(), "MASTER,GRANDMASTER,CHALLENGER");
    assert_eq!(MetaSampleFilter::parse(&f.encode()), f);
    assert_eq!(MetaSampleFilter::parse("WOOD|30"), MetaSampleFilter::default());
    assert_eq!(MetaSampleFilter::parse(""), MetaSampleFilter::default());
    assert_eq!(
        MetaSampleFilter::default().query(),
        "&patch=current&days=3&rank=DIAMOND,MASTER,GRANDMASTER,CHALLENGER&permit_filter_adjustment=true"
    );
    assert_eq!(MetaSampleFilter::sanitized("iron", 1).rank_param().split(',').count(), 10);
}

#[test]
fn a_plus_in_an_icon_name_is_encoded() {
    assert_eq!(
        ddragon_file_url("16.24.1/img/tft-augment/DA_AllThatShimmers+.png"),
        "https://ddragon.leagueoflegends.com/cdn/16.24.1/img/tft-augment/DA_AllThatShimmers%2B.png"
    );
}
