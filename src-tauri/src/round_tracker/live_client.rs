//! TFT Live Client API (127.0.0.1:2999): roster, your name, HP, gold and level when it answers.

use std::sync::OnceLock;
use std::time::Duration;

static LIVE_CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();

fn shared_live_client() -> Option<&'static reqwest::Client> {
    LIVE_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                .timeout(Duration::from_secs(2))
                .pool_max_idle_per_host(2)
                .build()
                .ok()
        })
        .as_ref()
}

pub(super) struct LiveClientSnapshot {
    pub(super) self_riot_id: String,
    pub(super) lobby_players: Vec<String>,
    pub(super) self_hp: Option<i64>,
    pub(super) gold: Option<i64>,
    pub(super) level: Option<i64>,
}

pub(super) async fn poll_live_client_api() -> Option<LiveClientSnapshot> {
    let client = shared_live_client()?;

    let resp = client
        .get("https://127.0.0.1:2999/liveclientdata/playerlist")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let arr = resp.json::<serde_json::Value>().await.ok()?;
    let list = arr.as_array()?;
    if list.is_empty() {
        return None;
    }

    let mut lobby_players = Vec::new();
    for item in list {
        let g = item.get("riotIdGameName").and_then(|v| v.as_str()).unwrap_or("").trim();
        let t = item.get("riotIdTagLine").and_then(|v| v.as_str()).unwrap_or("").trim();
        let full = if !g.is_empty() && !t.is_empty() {
            format!("{}#{}", g, t)
        } else if !g.is_empty() {
            g.to_string()
        } else {
            item.get("riotId")
                .or_else(|| item.get("summonerName"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        if !full.is_empty() {
            lobby_players.push(full);
        }
    }

    let (name_res, active_res) = tokio::join!(
        client.get("https://127.0.0.1:2999/liveclientdata/activeplayername").send(),
        client.get("https://127.0.0.1:2999/liveclientdata/activeplayer").send(),
    );

    let active_name = match name_res {
        Ok(r) if r.status().is_success() => r.json::<String>().await.unwrap_or_default(),
        _ => String::new(),
    };

    let (self_hp, gold, level) = match active_res {
        Ok(r) if r.status().is_success() => {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                let hp = v
                    .get("championStats")
                    .and_then(|cs| cs.get("currentHealth"))
                    .and_then(|x| x.as_f64())
                    .map(|x| x.round() as i64)
                    .filter(|&x| (0..=135).contains(&x));
                let g = v.get("currentGold").and_then(|x| x.as_f64()).map(|x| x.round() as i64);
                let l = v.get("level").and_then(|x| x.as_i64());
                (hp, g, l)
            } else {
                (None, None, None)
            }
        }
        _ => (None, None, None),
    };

    Some(LiveClientSnapshot {
        self_riot_id: active_name,
        lobby_players,
        self_hp,
        gold,
        level,
    })
}
