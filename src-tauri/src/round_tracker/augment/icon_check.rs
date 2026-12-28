//! Confirms the picked augment from its icon on the board.

use super::*;

/// The cards of an offer that just closed, waiting for the picked one's icon to show up in the
/// strip at the top-left corner of the board.
#[derive(Debug, Clone)]
pub(in crate::round_tracker) struct AugmentIconCheck {
    stage: String,
    /// (api_name, icon url)
    candidates: Vec<(String, String)>,
    /// Our picks before this round, in order: (api_name, icon url) when known.
    earlier: Vec<Option<(String, String)>>,
    /// Pick read on the previous strip: a pick is only taken when two reads in a row agree.
    last_read: Option<String>,
    deadline_ms: i64,
}

/// One of our augment rounds this match and the pick, when known.
#[derive(Debug, Clone)]
pub(in crate::round_tracker) struct OwnAugment {
    stage: String,
    pick: Option<(String, String)>,
}

/// The pick and its icon, only when it is known for sure (read from the board icon or seen
/// clicked): a guess from the cursor position must not decide whose board a strip is.
fn picked_with_icon(choice: &RoundAugmentChoice) -> Option<(String, String)> {
    if !matches!(choice.picked_source.as_deref(), Some("icon") | Some("click")) {
        return None;
    }
    let api = choice.picked_api_name.as_deref()?;
    let opt = choice
        .offered
        .iter()
        .find(|o| o.api_name.eq_ignore_ascii_case(api))?;
    (!opt.icon.trim().is_empty()).then(|| (opt.api_name.clone(), opt.icon.clone()))
}

pub(in crate::round_tracker) fn record_own_augment(history: &mut Vec<OwnAugment>, stage: &str, choice: &RoundAugmentChoice) {
    let pick = picked_with_icon(choice);
    match history.iter_mut().find(|h| h.stage == stage) {
        Some(h) => h.pick = pick,
        None => history.push(OwnAugment {
            stage: stage.to_string(),
            pick,
        }),
    }
}

/// How long after the offer closes the strip is checked: the pick shows up within seconds, and
/// stopping before combat keeps an opponent's strip (when you play on their board) out of it.
const ICON_CHECK_WINDOW_MS: i64 = 25_000;

impl AugmentIconCheck {
    pub(super) fn for_choice(
        stage: &str,
        choice: &RoundAugmentChoice,
        history: &[OwnAugment],
        now: i64,
    ) -> Option<Self> {
        let earlier: Vec<Option<(String, String)>> = history
            .iter()
            .take_while(|h| h.stage != stage)
            .map(|h| h.pick.clone())
            .collect();
        let candidates: Vec<(String, String)> = choice
            .offered
            .iter()
            .filter(|o| !o.icon.trim().is_empty())
            .map(|o| (o.api_name.clone(), o.icon.clone()))
            .collect();
        (!candidates.is_empty()).then(|| Self {
            stage: stage.to_string(),
            candidates,
            earlier,
            last_read: None,
            deadline_ms: now + ICON_CHECK_WINDOW_MS,
        })
    }
}

static ICON_IMAGES: Mutex<Option<std::collections::HashMap<String, image::RgbImage>>> =
    Mutex::new(None);

/// Load an augment icon from the local asset cache (the same files the `hexasset` protocol
/// serves), downloading it into the cache when missing.
async fn load_augment_icon(url: &str) -> Option<image::RgbImage> {
    if let Some(img) = ICON_IMAGES
        .lock()
        .ok()
        .and_then(|g| g.as_ref().and_then(|m| m.get(url).cloned()))
    {
        return Some(img);
    }
    let rel = url.split("/cdn/").nth(1)?.trim_start_matches('/');
    if rel.is_empty() || rel.contains("..") {
        return None;
    }
    let local = crate::app_data_dir().join("assets").join(rel);
    let bytes = match tokio::fs::read(&local).await {
        Ok(b) => b,
        Err(_) => {
            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(5))
                .build()
                .ok()?;
            let resp = client
                .get(crate::meta_data::ddragon_file_url(rel))
                .send()
                .await
                .ok()?;
            if !resp.status().is_success() {
                return None;
            }
            let b = resp.bytes().await.ok()?.to_vec();
            if let Some(parent) = local.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            let _ = tokio::fs::write(&local, &b).await;
            b
        }
    };
    let img = image::load_from_memory(&bytes).ok()?.to_rgb8();
    if let Ok(mut g) = ICON_IMAGES.lock() {
        let m = g.get_or_insert_with(Default::default);
        if m.len() > 64 {
            m.clear();
        }
        m.insert(url.to_string(), img.clone());
    }
    Some(img)
}

/// Read the picked augment from the icon strip on the board (newest icon, rightmost) and record
/// it with source "icon". This also catches picks the game made itself when the timer ran out,
/// and corrects a wrong click/cursor guess.
pub(in crate::round_tracker) async fn verify_pick_from_icon_strip(app: &AppHandle, strip_b64: &str, now: i64) {
    let check = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let Some(st) = guard.as_mut() else { return };
        // While the offer is open the newest icon is still last round's.
        if st.active_augment_round.is_some() {
            return;
        }
        match st.augment_icon_check.as_ref() {
            Some(c) if now <= c.deadline_ms => c.clone(),
            Some(_) => {
                st.augment_icon_check = None;
                return;
            }
            None => return,
        }
    };
    let Some(strip) = augment_icon::decode_strip(strip_b64) else {
        return;
    };
    let icons = augment_icon::locate_augment_icons(&strip);
    let Some(newest) = icons.last() else {
        return;
    };
    // While scouting, the strip is the scouted player's: it must hold our earlier picks in order
    // (or, with none known, one icon per augment round we have had).
    let mut earlier = Vec::with_capacity(check.earlier.len());
    for e in &check.earlier {
        earlier.push(match e {
            Some((api, url)) => load_augment_icon(url).await.map(|img| (api.clone(), img)),
            None => None,
        });
    }
    let Some(confirmed_earlier) = augment_icon::earlier_icons_match(&strip, &icons, &earlier) else {
        return;
    };
    let mut candidates = Vec::with_capacity(check.candidates.len());
    for (api, url) in &check.candidates {
        if let Some(img) = load_augment_icon(url).await {
            candidates.push((api.clone(), img));
        }
    }
    let Some((api, score)) = augment_icon::match_augment_icon(&strip, newest, &candidates) else {
        return;
    };

    let updated = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let Some(st) = guard.as_mut() else { return };
        // Same pick on two reads in a row (~1s apart), so one frame of a board switch is not enough.
        match st.augment_icon_check.as_mut() {
            Some(c) if c.stage == check.stage => {
                if c.last_read.as_deref() != Some(api.as_str()) {
                    c.last_read = Some(api.clone());
                    return;
                }
            }
            _ => return,
        }
        st.augment_icon_check = None;
        let Some(sid) = st.session_id.clone() else { return };
        let Some((stage, choice)) = st.last_finalized_augment.as_mut() else {
            return;
        };
        if *stage != check.stage {
            return;
        }
        // With no earlier pick to prove this is our board (first augment, or earlier picks
        // unknown), a scouted board could show a card we were offered too: keep a pick we saw
        // the player click, and let match history settle it after the game.
        if confirmed_earlier == 0
            && choice.picked_source.as_deref() == Some("click")
            && !choice
                .picked_api_name
                .as_deref()
                .is_some_and(|p| p.eq_ignore_ascii_case(&api))
        {
            hlog!(
                "RoundTracker: board icon on {} reads {} but the click picked {:?}; keeping the click (board not proven ours)",
                stage,
                api,
                choice.picked_api_name
            );
            return;
        }
        let Some(opt) = choice
            .offered
            .iter()
            .find(|o| o.api_name.eq_ignore_ascii_case(&api))
            .cloned()
        else {
            return;
        };
        let previous = (choice.picked_api_name.clone(), choice.picked_source.clone());
        choice.picked_api_name = Some(opt.api_name.clone());
        choice.picked_name_vi = Some(opt.name_vi.clone());
        choice.picked_name_en = Some(opt.name_en.clone());
        choice.picked_name_ko = Some(opt.name_ko.clone());
        choice.picked_source = Some("icon".to_string());
        let stage_now = stage.clone();
        let choice_now = choice.clone();
        record_own_augment(&mut st.augment_history, &stage_now, &choice_now);
        (sid, stage_now, choice_now, previous)
    };
    let (session_id, stage, choice, (prev_pick, prev_source)) = updated;
    hlog!(
        "RoundTracker: augment pick on {} read from board icon: {} (score {:.2}, {} icons, {} earlier confirmed; was {:?} via {:?})",
        stage,
        api,
        score,
        icons.len(),
        confirmed_earlier,
        prev_pick,
        prev_source
    );
    let state = app.state::<AppState>();
    if let Ok(conn) = state.db.lock() {
        let _ = db::upsert_round_augment_choice(&conn, &session_id, &stage, &choice, now);
    }
    let _ = app.emit("round-tracker-updated", &session_id);
}
