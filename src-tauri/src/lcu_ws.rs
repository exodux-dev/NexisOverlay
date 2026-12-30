//! Push events from the League client: its documented local WAMP WebSocket
//! (`wss://127.0.0.1:<port>/`, same lockfile credentials as the HTTP API). Champ select (hovers
//! included) and gameflow changes arrive the moment they happen instead of on the next poll.
//!
//! Read-only: the socket only subscribes to events, it never calls anything. The few HTTP
//! requests made here are GETs that seed the state after (re)connecting. While the socket is
//! down, live.rs polls as before; while it's up, polling drops to a slow safety interval.
//! Frame parsing / routing / change detection is in lcu_events.rs (pure, unit-tested).

use crate::lcu::{self, Credentials};
use crate::lcu_events::{self, Frame, Topic};
use crate::{diag, live, AppState};
use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{HeaderValue, AUTHORIZATION, SEC_WEBSOCKET_PROTOCOL};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::Connector;

/// While the socket is up, champ select / client info are still polled this often — but only
/// after this long without any push event — in case an event was missed.
pub const SAFETY_POLL: Duration = Duration::from_secs(30);
/// No credentials yet (client not found by the poller): check again after this.
const NO_CLIENT_WAIT: Duration = Duration::from_secs(2);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// A quiet socket is pinged this often; a ping that can't be sent ends the connection.
const PING_EVERY: Duration = Duration::from_secs(30);
/// Lobby / end-of-game events re-read the gameflow at most this often.
const REFRESH_MIN_GAP: Duration = Duration::from_secs(2);

static CONNECTED: AtomicBool = AtomicBool::new(false);
/// Last push event, ms since [`epoch`] (0 = none yet).
static LAST_EVENT: AtomicU64 = AtomicU64::new(0);

fn epoch() -> Instant {
    static EPOCH: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    *EPOCH.get_or_init(Instant::now)
}

/// The push socket is connected and subscribed.
pub fn is_connected() -> bool {
    CONNECTED.load(Ordering::Relaxed)
}

fn since_last_event() -> Option<Duration> {
    match LAST_EVENT.load(Ordering::Relaxed) {
        0 => None,
        ms => Some(epoch().elapsed().saturating_sub(Duration::from_millis(ms))),
    }
}

/// Should the champ-select poll run now? Always while the socket is down; while it's up only as
/// a safety net (every [`SAFETY_POLL`], and only when no event arrived for that long).
pub fn poll_due(push: bool, last_poll: Option<Instant>) -> bool {
    if !push {
        return true;
    }
    let poll_old = last_poll.map(|t| t.elapsed() >= SAFETY_POLL).unwrap_or(true);
    let quiet = since_last_event().map(|d| d >= SAFETY_POLL).unwrap_or(true);
    poll_old && quiet
}

fn set_connected(up: bool, error: Option<&str>) {
    CONNECTED.store(up, Ordering::Relaxed);
    diag::lcu_socket(up, error);
}

fn creds_slot(app: &AppHandle) -> Option<Credentials> {
    app.state::<AppState>().lcu_creds.lock().ok().and_then(|c| c.clone())
}

/// Runs for the app's lifetime: connect, stream events, reconnect with backoff (1, 2, 5, 10 s).
pub async fn run(app: AppHandle) {
    let mut attempt: u32 = 0;
    loop {
        // Credentials come from the poller's lockfile discovery (lcu.rs), shared via AppState.
        let Some(creds) = creds_slot(&app) else {
            tokio::time::sleep(NO_CLIENT_WAIT).await;
            continue;
        };
        let error = match connect(&creds).await {
            Ok(ws) => {
                attempt = 0;
                session(&app, &creds, ws).await
            }
            Err(e) => e,
        };
        set_connected(false, Some(&error));
        // The client may have restarted (new port / token in a new lockfile): re-read it.
        let fresh = lcu::LcuApi::discover(&app.state::<AppState>().league_path()).await;
        if let (Some(found), Ok(mut slot)) = (fresh, app.state::<AppState>().lcu_creds.lock()) {
            if slot.as_ref() != Some(&found) {
                *slot = Some(found);
                attempt = 0;
            }
        }
        tokio::time::sleep(lcu_events::backoff(attempt)).await;
        attempt = attempt.saturating_add(1);
    }
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Open the socket. Only ever 127.0.0.1: the League client serves it with its own self-signed
/// certificate, so certificate / host-name checks are off for this loopback connection only
/// (same as the shared HTTP client in live.rs). No proxy is involved (direct TCP).
async fn connect(creds: &Credentials) -> Result<Socket, String> {
    let mut req = format!("wss://127.0.0.1:{}/", creds.port()).into_client_request().map_err(|e| e.to_string())?;
    let auth = HeaderValue::from_str(&creds.auth_header()).map_err(|e| e.to_string())?;
    req.headers_mut().insert(AUTHORIZATION, auth);
    req.headers_mut().insert(SEC_WEBSOCKET_PROTOCOL, HeaderValue::from_static("wamp"));
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .map_err(|e| e.to_string())?;
    let connecting = tokio_tungstenite::connect_async_tls_with_config(req, None, true, Some(Connector::NativeTls(tls)));
    match tokio::time::timeout(CONNECT_TIMEOUT, connecting).await {
        Ok(Ok((ws, _))) => Ok(ws),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("connect timed out".into()),
    }
}

/// Subscribe, seed the state, then forward events until the socket closes. Returns why it ended.
async fn session(app: &AppHandle, creds: &Credentials, mut ws: Socket) -> String {
    // Subscribe before seeding: an event racing the seed GETs is applied after them, so the
    // newest state always wins.
    for topic in lcu_events::TOPICS {
        if let Err(e) = ws.send(Message::text(lcu_events::subscribe_frame(topic))).await {
            return format!("subscribe failed: {e}");
        }
    }
    set_connected(true, None);
    seed(app, creds).await;

    let mut last_refresh: Option<Instant> = None;
    loop {
        let msg = match tokio::time::timeout(PING_EVERY, ws.next()).await {
            Ok(Some(Ok(m))) => m,
            Ok(Some(Err(e))) => return e.to_string(),
            Ok(None) => return "closed by the client".into(),
            Err(_) => {
                // Quiet for a while (normal outside champ select): make sure it's still alive.
                if let Err(e) = ws.send(Message::Ping(Default::default())).await {
                    return e.to_string();
                }
                continue;
            }
        };
        let text = match msg {
            Message::Text(t) => t,
            Message::Close(_) => return "closed by the client".into(),
            _ => continue, // pings are answered by the library; binary isn't used by the client
        };
        let Some(Frame::Event(event)) = lcu_events::parse_frame(text.as_str()) else { continue };
        LAST_EVENT.store(epoch().elapsed().as_millis().max(1) as u64, Ordering::Relaxed);
        diag::lcu_event();
        match lcu_events::route(&event.topic) {
            Some(Topic::ChampSelectSession) => {
                live::champ_select_update(app, event.resource());
                // The card offers aren't always pushed: ask for them while you're choosing.
                if live::cards_wanted() {
                    if let Ok(ids) = lcu::get_json(&live::local_client(), creds, lcu_events::SUBSET_PATH).await {
                        live::subset_update(app, ids);
                    }
                }
            }
            Some(Topic::SubsetChampions) => live::subset_update(app, event.resource()),
            Some(Topic::GameflowSession) => live::client_info_update(app, |f| f.gameflow(event.resource())),
            Some(Topic::GameflowPhase) => {
                let phase = event.resource().unwrap_or(Value::Null);
                live::client_info_update(app, |f| f.phase(phase));
            }
            // End-of-game stats (everyone's damage, gold, vision… as the client's stats screen shows
            // them): passed on as-is for the post-game Stats view.
            Some(Topic::EndOfGame) => {
                if let Some(block) = event.resource() {
                    let _ = app.emit("eog-stats", block);
                }
                refresh_gameflow(app, creds, &mut last_refresh).await;
            }
            // Queue picked: re-read the gameflow (queue, mode) right away.
            Some(Topic::Lobby) => refresh_gameflow(app, creds, &mut last_refresh).await,
            None => {}
        }
    }
}

/// Re-read the gameflow (queue, mode) after a lobby change or a finished game, at most every
/// `REFRESH_MIN_GAP`.
async fn refresh_gameflow(app: &AppHandle, creds: &Credentials, last_refresh: &mut Option<Instant>) {
    if last_refresh.is_some_and(|t| t.elapsed() < REFRESH_MIN_GAP) {
        return;
    }
    *last_refresh = Some(Instant::now());
    if let Ok(flow) = lcu::get_json(&live::local_client(), creds, "/lol-gameflow/v1/session").await {
        live::client_info_update(app, |f| f.gameflow(flow));
    }
}

/// Events only report changes: read the current state once after connecting (GET only).
async fn seed(app: &AppHandle, creds: &Credentials) {
    let client = live::local_client();
    let in_game = app.state::<AppState>().in_game.load(Ordering::Relaxed);
    if !in_game {
        if let Ok(session) = lcu::get_json(&client, creds, "/lol-champ-select/v1/session").await {
            let active = session.is_some();
            live::champ_select_update(app, session);
            if active {
                live::subset_update(app, lcu::get_json(&client, creds, lcu_events::SUBSET_PATH).await.ok().flatten());
            }
        }
    }
    let flow = lcu::get_json(&client, creds, "/lol-gameflow/v1/session").await;
    let region = lcu::get_json(&client, creds, "/riotclient/region-locale").await;
    if let (Ok(flow), Ok(region)) = (flow, region) {
        live::client_info_update(app, |f| f.client_state(flow, region));
    }
}
