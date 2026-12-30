//! Polls Riot's official, read-only Live Client Data API (https://127.0.0.1:2999)
//! and the League Client's champ-select session / gameflow. Nothing is ever written to the game.
//!
//! League client state normally arrives as push events (lcu_ws.rs); the HTTP polling here is the
//! fallback while that socket is down, plus a slow safety poll while it's up. Both feed the same
//! [`Feed`] and the same emit functions below, so the frontend sees identical payloads.

use crate::lcu_events::{ChampChange, Feed, InfoChange};
use crate::{lcu, lcu_ws, AppState};
use serde_json::Value;
use std::sync::atomic::Ordering;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const LIVE_URL: &str = "https://127.0.0.1:2999/liveclientdata/allgamedata";

/// Poll intervals. In game the clock / gold / scoreboard need to stay fresh; idle polling only has
/// to notice the loading screen or champ select. When neither the game nor the League client has
/// been seen for a minute, idle polling slows down further.
const POLL_IN_GAME: Duration = Duration::from_millis(1500);
const POLL_IDLE: Duration = Duration::from_millis(3000);
const POLL_DORMANT: Duration = Duration::from_millis(6000);
const DORMANT_AFTER: Duration = Duration::from_secs(60);
/// An unchanged snapshot is still re-sent this often, so a window that (re)loaded meanwhile
/// (its listener registers only after the static data loaded) catches up.
const RESEND_UNCHANGED: Duration = Duration::from_secs(6);
/// Polls in a row without a snapshot before the game counts as ended (~6 s at the in-game rate).
const MISSES_BEFORE_END: u32 = 4;

/// Client-info poll interval while the push socket is down (it was always 4 s before push events).
const INFO_POLL: Duration = Duration::from_secs(4);

/// Change detection for `champ-select` / `client-info`, shared by the poller and the socket.
fn with_feed<R>(f: impl FnOnce(&mut Feed) -> R) -> R {
    static FEED: Mutex<Option<Feed>> = Mutex::new(None);
    let mut guard = FEED.lock().unwrap_or_else(|e| e.into_inner());
    f(guard.get_or_insert_with(Feed::default))
}

/// New champ-select state from either source (`None` = not in champ select / deleted).
pub fn champ_select_update(app: &AppHandle, session: Option<Value>) {
    if let Some(change) = with_feed(|f| f.champ_select(session)) {
        emit_champ_select(app, change);
    }
}

/// New card offers (ARAM / Mayhem "Pick your champion") from either source. Diagnostics get a
/// line whenever what the client reports changes (what it sent when it isn't a usable list).
pub fn subset_update(app: &AppHandle, ids: Option<Value>) {
    static LAST: Mutex<String> = Mutex::new(String::new());
    let usable = ids.as_ref().and_then(crate::lcu_events::subset_ids);
    let note = match (&ids, &usable) {
        (_, Some(list)) => format!("card offers: {list}"),
        (None, None) => "card offers: none".to_string(),
        (Some(raw), None) => format!("card offers: unreadable {}", raw.to_string().chars().take(300).collect::<String>()),
    };
    if let Ok(mut last) = LAST.lock() {
        if *last != note {
            crate::diag::info("lcu", &note);
            *last = note;
        }
    }
    if let Some(change) = with_feed(|f| f.subset(ids)) {
        emit_champ_select(app, change);
    }
}

/// Champ select is on and you have no champion yet: the card offers are worth asking for, at most
/// every 1.5 s (session updates arrive several times a second).
pub fn cards_wanted() -> bool {
    static LAST: Mutex<Option<std::time::Instant>> = Mutex::new(None);
    if !with_feed(|f| f.picking()) {
        return false;
    }
    let Ok(mut last) = LAST.lock() else { return false };
    if last.is_some_and(|t| t.elapsed() < Duration::from_millis(1500)) {
        return false;
    }
    *last = Some(std::time::Instant::now());
    true
}

/// Apply a client-info update to the shared feed and emit `client-info` if it changed.
pub fn client_info_update(app: &AppHandle, update: impl FnOnce(&mut Feed) -> Option<InfoChange>) {
    if let Some(change) = with_feed(update) {
        emit_client_info(app, change);
    }
}

fn emit_champ_select(app: &AppHandle, change: ChampChange) {
    let state = app.state::<AppState>();
    state.in_champ_select.store(!change.payload.is_null(), Ordering::Relaxed);
    // Champ select just started: bring the overlay up (pick helper, builds).
    if change.started && state.flag("autoShowChampSelect", true) {
        // Default: a small view at the side that doesn't cover champ select (Expand
        // for the full overlay). "Full overlay" setting = the old behaviour.
        if state.flag("champSelectFull", false) {
            crate::show_main(app);
        } else {
            crate::show_main_mini(app);
        }
    }
    let _ = app.emit("champ-select", change.payload);
}

fn emit_client_info(app: &AppHandle, change: InfoChange) {
    if let Some(phase) = &change.new_phase {
        crate::diag::lcu_phase(phase);
        // Champ select is over and the game is loading: get the overlay (full or the compact
        // champ-select view) off the screen right away instead of waiting for the spawn.
        // Once per game: GameStart → InProgress must not re-hide an overlay you reopened.
        static HIDDEN_THIS_GAME: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if !hides_overlay(phase) {
            HIDDEN_THIS_GAME.store(false, Ordering::Relaxed);
        } else if !HIDDEN_THIS_GAME.swap(true, Ordering::Relaxed) && app.state::<AppState>().flag("autoHideInGame", true) {
            crate::hide_main(app);
        }
    }
    let _ = app.emit("client-info", change.info);
}

/// Shared client for the game / League client local APIs. Building a TLS client is not free, so
/// it's built once and cloned (a clone shares the connection pool).
pub fn local_client() -> reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            // The game & client serve localhost with a Riot self-signed certificate.
            // This client is only ever pointed at 127.0.0.1.
            reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                // Never send the LCU token through a system/env proxy or follow a redirect off
                // loopback with certificate checks disabled.
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_millis(2500))
                .build()
                .expect("http client")
        })
        .clone()
}

/// Client phases where the game is loading or running ("Hide when the game starts").
fn hides_overlay(phase: &str) -> bool {
    matches!(phase, "GameStart" | "InProgress")
}

/// Live Client `gameData.gameMode` values with augment / stat-card offers: ARAM: Mayhem ("KIWI",
/// queue 2400) and Arena ("CHERRY", queues 1700 / 1710). Augment scans only run in these.
pub fn is_augment_mode(game_mode: &str) -> bool {
    matches!(game_mode.trim().to_ascii_uppercase().as_str(), "KIWI" | "CHERRY")
}

/// Sleep before the next poll (see the POLL_* constants).
fn poll_interval(in_game: bool, idle_for: Duration) -> Duration {
    if in_game {
        POLL_IN_GAME
    } else if idle_for >= DORMANT_AFTER {
        POLL_DORMANT
    } else {
        POLL_IDLE
    }
}

pub async fn run(app: AppHandle) {
    let client = local_client();
    let mut lcu = lcu::LcuWatcher::default();
    let mut was_in_game = false;
    let mut was_emitting = false;
    let mut last_cs_poll: Option<Instant> = None;
    // Last payload sent to the UI: identical snapshots (loading screen, paused game) aren't re-sent.
    let mut last_emitted: Option<(Value, Instant)> = None;
    // Last time the game or the League client answered (for the dormant poll interval).
    let mut last_seen = Instant::now();
    // Polls in a row without a game snapshot. A single slow or failed poll (game hitch, load
    // spike) mustn't end the game: that would reset the app's game state mid-game.
    let mut misses: u32 = 0;

    loop {
        let (snapshot, answered, error): (Option<Value>, bool, Option<String>) = match client.get(LIVE_URL).send().await {
            Ok(r) if r.status().is_success() => match r.json::<Value>().await {
                Ok(v) => (Some(v), true, None),
                Err(e) => (None, true, Some(format!("unreadable response: {e}"))),
            },
            // 404 during the loading screen / spectating is normal; still record it.
            Ok(r) => (None, true, Some(format!("HTTP {}", r.status().as_u16()))),
            Err(e) => (None, false, (!e.is_connect()).then(|| e.to_string())),
        };
        // During the loading screen the API answers but has no active player yet.
        let in_game_now = snapshot
            .as_ref()
            .map(|v| v.get("activePlayer").map(|a| a.get("championStats").is_some()).unwrap_or(false))
            .unwrap_or(false);


        // During the loading screen the API already lists all 10 players (champions, Riot IDs):
        // forward that too so the app can show your champion and scout players before spawn.
        let has_players = snapshot
            .as_ref()
            .and_then(|v| v.get("allPlayers"))
            .and_then(|p| p.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false);
        let emitting_now = in_game_now || has_players;
        if emitting_now {
            misses = 0;
        } else if was_emitting {
            misses += 1;
        }
        // Grace: keep treating the game as running for a few missed polls (~6 s in game).
        let grace = !emitting_now && was_emitting && misses < MISSES_BEFORE_END;
        let in_game = if grace { was_in_game } else { in_game_now };
        let emitting = emitting_now;

        crate::diag::live_poll(answered, in_game_now, error);
        let state = app.state::<AppState>();
        state.in_game.store(in_game, Ordering::Relaxed);
        if snapshot.is_some() {
            last_seen = Instant::now();
        }
        // The live game's mode (gates the augment scans); kept through the grace polls.
        let mode = snapshot.as_ref().and_then(|v| v.pointer("/gameData/gameMode")).and_then(Value::as_str);
        if mode.is_some() || !(in_game || grace) {
            if let Ok(mut gm) = state.game_mode.lock() {
                let mode = mode.unwrap_or("");
                if gm.as_str() != mode {
                    *gm = mode.to_string();
                }
            }
        }
        if let (true, Some(v)) = (emitting, snapshot) {
            let fresh = match &last_emitted {
                Some((prev, at)) => prev != &v || at.elapsed() >= RESEND_UNCHANGED,
                None => true,
            };
            if fresh {
                let _ = app.emit("live-game", &v);
                last_emitted = Some((v, Instant::now()));
            }
        } else if was_emitting && !grace {
            // Also covers loading screens that never turned into a game (dodge, crash, spectate).
            let _ = app.emit("live-game-ended", ());
            last_emitted = None;
            misses = 0;
        }
        was_emitting = emitting || grace;
        if in_game != was_in_game {
            crate::sync_hud_visibility(&app);
            // Don't leave the overlay over the screen when you spawn.
            if in_game && state.flag("autoHideInGame", true) {
                crate::hide_main(&app);
            }
        }
        was_in_game = in_game;

        let league_path = state.league_path();
        // While push events arrive, these polls only run as a slow safety net (lcu_ws.rs).
        let push = lcu_ws::is_connected();
        if !in_game && lcu_ws::poll_due(push, last_cs_poll) {
            last_cs_poll = Some(Instant::now());
            if let Some(session) = lcu.champ_select(&client, &league_path).await {
                let active = session.is_some();
                champ_select_update(&app, session);
                if active {
                    subset_update(&app, lcu.subset_champions(&client).await);
                }
            }
        }
        let info_every = if push { lcu_ws::SAFETY_POLL } else { INFO_POLL };
        if let Some((flow, region)) = lcu.client_state(&client, &league_path, info_every).await {
            client_info_update(&app, |f| f.client_state(flow, region));
        }
        // Share the client's credentials with the opt-in import commands (league_import.rs).
        if let (Some(found), Ok(mut slot)) = (lcu.credentials(), state.lcu_creds.lock()) {
            if slot.as_ref() != Some(&found) {
                *slot = Some(found);
            }
        }

        let connected = lcu.credentials().is_some() || lcu_ws::is_connected();
        crate::diag::lcu_connected(connected);
        if connected {
            last_seen = Instant::now();
        }

        let wait = poll_interval(in_game || was_emitting, last_seen.elapsed());
        if in_game_now {
            watch_active_player(&app, &client, &mut last_emitted, wait).await;
        } else {
            tokio::time::sleep(wait).await;
        }
    }
}

const ACTIVE_PLAYER_URL: &str = "https://127.0.0.1:2999/liveclientdata/activeplayer";
const ACTIVE_PLAYER_POLL: Duration = Duration::from_millis(250);

/// Between full snapshots (every 1.5 s), check just your own champion (small response) a few
/// times a second, so a level-up or a skill point spent shows on the HUD at once instead of up to
/// 1.5 s late. Only when your level or ability ranks change is the last snapshot patched and re-sent.
async fn watch_active_player(app: &AppHandle, client: &reqwest::Client, last_emitted: &mut Option<(Value, Instant)>, total: Duration) {
    let until = Instant::now() + total;
    while Instant::now() + ACTIVE_PLAYER_POLL <= until {
        tokio::time::sleep(ACTIVE_PLAYER_POLL).await;
        let Some((snap, _)) = last_emitted.as_mut() else { continue };
        let Ok(r) = client.get(ACTIVE_PLAYER_URL).send().await else { continue };
        let Ok(active) = r.json::<Value>().await else { continue };
        if let Some(patched) = patch_active_player(snap, &active) {
            let _ = app.emit("live-game", &patched);
            *last_emitted = Some((patched, Instant::now()));
        }
    }
    if let Some(left) = until.checked_duration_since(Instant::now()) {
        tokio::time::sleep(left).await;
    }
}

/// The snapshot with `activePlayer` replaced, if your level or ability ranks changed.
fn patch_active_player(snap: &Value, active: &Value) -> Option<Value> {
    let old = snap.get("activePlayer")?;
    let key = |v: &Value| (v.get("level").cloned(), v.get("abilities").map(|a| ["Q", "W", "E", "R"].map(|k| a.pointer(&format!("/{k}/abilityLevel")).cloned())));
    if active.get("championStats").is_none() || key(old) == key(active) {
        return None;
    }
    let mut next = snap.clone();
    next["activePlayer"] = active.clone();
    Some(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn active_player_patch_only_on_level_or_rank_change() {
        let snap = serde_json::json!({ "activePlayer": { "level": 3, "championStats": {}, "abilities": { "Q": { "abilityLevel": 1 } } }, "allPlayers": [] });
        let same = serde_json::json!({ "level": 3, "championStats": { "x": 1 }, "abilities": { "Q": { "abilityLevel": 1 } } });
        assert!(patch_active_player(&snap, &same).is_none());
        let up = serde_json::json!({ "level": 4, "championStats": {}, "abilities": { "Q": { "abilityLevel": 1 } } });
        assert_eq!(patch_active_player(&snap, &up).unwrap()["activePlayer"]["level"], 4);
        let skill = serde_json::json!({ "level": 3, "championStats": {}, "abilities": { "Q": { "abilityLevel": 2 } } });
        assert!(patch_active_player(&snap, &skill).is_some());
        assert!(patch_active_player(&snap, &serde_json::json!({})).is_none());
    }
    #[test]
    fn overlay_hides_when_the_game_loads() {
        assert!(hides_overlay("GameStart"));
        assert!(hides_overlay("InProgress"));
        assert!(!hides_overlay("ChampSelect"));
        assert!(!hides_overlay("EndOfGame"));
    }
    #[test]
    fn augment_scans_only_in_mayhem_and_arena() {
        assert!(is_augment_mode("KIWI"));
        assert!(is_augment_mode("CHERRY"));
        assert!(is_augment_mode("kiwi"));
        assert!(!is_augment_mode("ARAM"));
        assert!(!is_augment_mode("CLASSIC"));
        assert!(!is_augment_mode(""));
    }

    #[test]
    fn polls_slow_down_only_when_nothing_runs() {
        assert_eq!(poll_interval(true, Duration::from_secs(600)), POLL_IN_GAME);
        assert_eq!(poll_interval(false, Duration::from_secs(5)), POLL_IDLE);
        assert_eq!(poll_interval(false, DORMANT_AFTER), POLL_DORMANT);
    }
}
