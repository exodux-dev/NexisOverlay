//! Pure (I/O-free) part of the League client feed, shared by the HTTP poller (lcu.rs / live.rs)
//! and the push-event socket (lcu_ws.rs):
//!
//!   * WAMP 1 frames as the League client speaks them over its local WebSocket
//!     (`[5, topic]` subscribe, `[8, topic, {data, eventType, uri}]` event),
//!   * topic → handler routing,
//!   * [`Feed`]: the change detection behind the frontend's `champ-select` / `client-info` events,
//!     so both sources produce identical payloads and never emit the same state twice.
//!
//! Depends only on `serde_json` + std so its tests run on any host.

use serde_json::{json, Value};

/// WAMP 1 message type ids used by the League client.
pub const WAMP_WELCOME: u64 = 0;
pub const WAMP_SUBSCRIBE: u64 = 5;
pub const WAMP_EVENT: u64 = 8;

/// The topics the socket subscribes to (read-only: subscriptions never change client state).
pub const TOPICS: [&str; 6] = [
    "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",
    "OnJsonApiEvent_lol-gameflow_v1_session",
    "OnJsonApiEvent_lol-champ-select_v1_session",
    "OnJsonApiEvent_lol-lobby_v2_lobby",
    "OnJsonApiEvent_lol-end-of-game_v1_eog-stats-block",
    "OnJsonApiEvent_lol-lobby-team-builder_champ-select_v1_subset-champion-list",
];

/// The champions offered to you as cards (ARAM / Mayhem "Pick your champion"): champion keys.
pub const SUBSET_PATH: &str = "/lol-lobby-team-builder/champ-select/v1/subset-champion-list";

/// What a subscribed topic means for the feed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Topic {
    /// `data` = the phase string ("Lobby", "ChampSelect", "InProgress"…).
    GameflowPhase,
    /// `data` = the same object `GET /lol-gameflow/v1/session` returns.
    GameflowSession,
    /// `data` = the same object `GET /lol-champ-select/v1/session` returns.
    ChampSelectSession,
    /// Lobby changed (queue picked / left): refresh the client info.
    Lobby,
    /// End-of-game stats arrived (`data` = the eog-stats-block): forward it, refresh the client info.
    EndOfGame,
    /// `data` = the champion keys offered to you as cards (see [`SUBSET_PATH`]).
    SubsetChampions,
}

pub fn route(topic: &str) -> Option<Topic> {
    Some(match topic {
        "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase" => Topic::GameflowPhase,
        "OnJsonApiEvent_lol-gameflow_v1_session" => Topic::GameflowSession,
        "OnJsonApiEvent_lol-champ-select_v1_session" => Topic::ChampSelectSession,
        "OnJsonApiEvent_lol-lobby_v2_lobby" => Topic::Lobby,
        "OnJsonApiEvent_lol-end-of-game_v1_eog-stats-block" => Topic::EndOfGame,
        "OnJsonApiEvent_lol-lobby-team-builder_champ-select_v1_subset-champion-list" => Topic::SubsetChampions,
        _ => return None,
    })
}

/// `[5, "<topic>"]`
pub fn subscribe_frame(topic: &str) -> String {
    json!([WAMP_SUBSCRIBE, topic]).to_string()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EventType {
    Create,
    Update,
    Delete,
}

/// One `[8, topic, payload]` frame.
#[derive(Clone, Debug, PartialEq)]
pub struct Event {
    pub topic: String,
    pub event_type: EventType,
    pub uri: String,
    pub data: Value,
}

impl Event {
    /// The resource after this event: `None` when it was deleted (or the client sent no data).
    pub fn resource(&self) -> Option<Value> {
        match (self.event_type, &self.data) {
            (EventType::Delete, _) | (_, Value::Null) => None,
            (_, d) => Some(d.clone()),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Frame {
    /// `[0, sessionId, protocolVersion, serverIdent]`
    Welcome,
    Event(Event),
    /// Any other well-formed WAMP message (call results, errors…): ignored.
    Other(u64),
}

/// Parse a text frame. `None` = not a WAMP message at all.
pub fn parse_frame(text: &str) -> Option<Frame> {
    let v: Value = serde_json::from_str(text).ok()?;
    let arr = v.as_array()?;
    let kind = arr.first()?.as_u64()?;
    Some(match kind {
        WAMP_WELCOME => Frame::Welcome,
        WAMP_EVENT => {
            let topic = arr.get(1)?.as_str()?.to_string();
            let payload = arr.get(2)?;
            let event_type = match payload.get("eventType").and_then(Value::as_str).unwrap_or("Update") {
                "Create" => EventType::Create,
                "Delete" => EventType::Delete,
                _ => EventType::Update,
            };
            Frame::Event(Event {
                topic,
                event_type,
                uri: payload.get("uri").and_then(Value::as_str).unwrap_or("").to_string(),
                data: payload.get("data").cloned().unwrap_or(Value::Null),
            })
        }
        other => Frame::Other(other),
    })
}

/// A champ-select change to forward to the frontend.
#[derive(Clone, Debug, PartialEq)]
pub struct ChampChange {
    /// The session, or `Value::Null` when champ select ended.
    pub payload: Value,
    /// Champ select just started (no session before this one).
    pub started: bool,
}

/// A client-info change to forward to the frontend.
#[derive(Clone, Debug, PartialEq)]
pub struct InfoChange {
    pub info: Value,
    /// The gameflow phase changed to this (non-empty) value.
    pub new_phase: Option<String>,
}

/// The champion keys in a card list as the client sends it: an array of ids, or of objects with
/// `championId` / `id`. None when there are none.
pub fn subset_ids(v: &Value) -> Option<Value> {
    let list = v.as_array().or_else(|| v.get("championIds").and_then(Value::as_array))?;
    let ids: Vec<Value> = list
        .iter()
        .filter_map(|x| x.as_i64().or_else(|| x.get("championId").or_else(|| x.get("id")).and_then(Value::as_i64)))
        .filter(|id| *id > 0)
        .map(Value::from)
        .collect();
    (!ids.is_empty()).then_some(Value::Array(ids))
}

/// Last state seen from the League client, from whichever source (poll or push) saw it first.
#[derive(Default, Debug)]
pub struct Feed {
    session: Option<Value>,
    had_session: bool,
    /// Champion keys offered as cards (a non-empty array), sent with the session as `subsetChampionIds`.
    subset: Option<Value>,
    flow: Option<Value>,
    region: Option<Value>,
    last_info: Option<Value>,
    last_phase: String,
}

impl Feed {
    /// New champ-select state (`None` = no session / 404 / deleted).
    pub fn champ_select(&mut self, session: Option<Value>) -> Option<ChampChange> {
        match session {
            Some(s) => {
                if self.session.as_ref() == Some(&s) {
                    return None;
                }
                let started = !self.had_session;
                self.session = Some(s);
                self.had_session = true;
                Some(ChampChange { payload: self.payload(), started })
            }
            None => {
                self.session = None;
                self.subset = None;
                if self.had_session {
                    self.had_session = false;
                    return Some(ChampChange { payload: Value::Null, started: false });
                }
                None
            }
        }
    }

    /// New card offers (`None` / nothing usable = none). Re-sends the session when it changed.
    pub fn subset(&mut self, ids: Option<Value>) -> Option<ChampChange> {
        let ids = ids.and_then(|v| subset_ids(&v));
        if self.subset == ids {
            return None;
        }
        self.subset = ids;
        self.session.as_ref()?;
        Some(ChampChange { payload: self.payload(), started: false })
    }

    /// The local player has no champion yet (the card offers matter only then).
    pub fn picking(&self) -> bool {
        let Some(s) = &self.session else { return false };
        let me = s.get("localPlayerCellId").and_then(Value::as_i64);
        let team = s.get("myTeam").and_then(Value::as_array);
        team.and_then(|t| t.iter().find(|p| p.get("cellId").and_then(Value::as_i64) == me))
            .map(|p| p.get("championId").and_then(Value::as_i64).unwrap_or(0) <= 0)
            .unwrap_or(false)
    }

    /// The session as sent to the frontend: with the card offers added when there are any.
    fn payload(&self) -> Value {
        let mut p = self.session.clone().unwrap_or(Value::Null);
        if let (Some(obj), Some(ids)) = (p.as_object_mut(), &self.subset) {
            obj.insert("subsetChampionIds".into(), ids.clone());
        }
        p
    }

    /// A full poll result: gameflow session + region (either may be missing).
    pub fn client_state(&mut self, flow: Option<Value>, region: Option<Value>) -> Option<InfoChange> {
        self.flow = flow;
        self.region = region;
        self.publish()
    }

    /// A pushed gameflow session (`None` = deleted). Keeps the last known region.
    pub fn gameflow(&mut self, flow: Option<Value>) -> Option<InfoChange> {
        self.flow = flow;
        self.publish()
    }

    /// A pushed phase-only change.
    pub fn phase(&mut self, phase: Value) -> Option<InfoChange> {
        match self.flow.as_mut().and_then(Value::as_object_mut) {
            Some(obj) => {
                obj.insert("phase".into(), phase);
            }
            None => self.flow = Some(json!({ "phase": phase })),
        }
        self.publish()
    }

    /// Payload of the `client-info` event (shape unchanged from the poll-only version).
    pub fn info(&self) -> Value {
        build_info(self.flow.as_ref(), self.region.as_ref())
    }

    fn publish(&mut self) -> Option<InfoChange> {
        let info = self.info();
        if self.last_info.as_ref() == Some(&info) {
            return None;
        }
        self.last_info = Some(info.clone());
        let phase = info.get("phase").and_then(Value::as_str).unwrap_or("").to_string();
        let new_phase = (phase != self.last_phase && !phase.is_empty()).then(|| phase.clone());
        self.last_phase = phase;
        Some(InfoChange { info, new_phase })
    }
}

pub fn build_info(flow: Option<&Value>, region: Option<&Value>) -> Value {
    let queue = flow.and_then(|f| f.pointer("/gameData/queue"));
    json!({
        "phase": flow.and_then(|f| f.get("phase")).cloned().unwrap_or(Value::Null),
        "gameMode": queue.and_then(|q| q.get("gameMode")).cloned().unwrap_or(Value::Null),
        "queueId": queue.and_then(|q| q.get("id")).cloned().unwrap_or(Value::Null),
        "mapId": queue.and_then(|q| q.get("mapId")).cloned().unwrap_or(Value::Null),
        "region": region.and_then(|r| r.get("region")).cloned().unwrap_or(Value::Null),
        "platformId": region.and_then(|r| r.get("webRegion")).cloned().unwrap_or(Value::Null),
    })
}

/// Reconnect delays for the socket: 1, 2, 5, then 10 s.
pub fn backoff(attempt: u32) -> std::time::Duration {
    const STEPS: [u64; 4] = [1, 2, 5, 10];
    std::time::Duration::from_secs(STEPS[(attempt as usize).min(STEPS.len() - 1)])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_event_frames() {
        let f = parse_frame(r#"[8,"OnJsonApiEvent_lol-champ-select_v1_session",{"data":{"timer":{"phase":"BAN_PICK"}},"eventType":"Update","uri":"/lol-champ-select/v1/session"}]"#).unwrap();
        let Frame::Event(e) = f else { panic!("not an event") };
        assert_eq!(e.topic, "OnJsonApiEvent_lol-champ-select_v1_session");
        assert_eq!(e.event_type, EventType::Update);
        assert_eq!(e.uri, "/lol-champ-select/v1/session");
        assert_eq!(e.resource(), Some(json!({"timer":{"phase":"BAN_PICK"}})));
        assert_eq!(route(&e.topic), Some(Topic::ChampSelectSession));

        let Frame::Event(d) = parse_frame(r#"[8,"OnJsonApiEvent_lol-champ-select_v1_session",{"data":null,"eventType":"Delete","uri":"/lol-champ-select/v1/session"}]"#).unwrap() else {
            panic!()
        };
        assert_eq!(d.event_type, EventType::Delete);
        assert_eq!(d.resource(), None);
        // A Delete that still carries data is still a delete.
        let Frame::Event(d) = parse_frame(r#"[8,"x",{"data":{"a":1},"eventType":"Delete","uri":"/x"}]"#).unwrap() else { panic!() };
        assert_eq!(d.resource(), None);

        let Frame::Event(p) = parse_frame(r#"[8,"OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",{"data":"ChampSelect","eventType":"Update","uri":"/lol-gameflow/v1/gameflow-phase"}]"#).unwrap() else {
            panic!()
        };
        assert_eq!(p.resource(), Some(json!("ChampSelect")));
    }

    #[test]
    fn parses_other_frames() {
        assert_eq!(parse_frame(r#"[0,"abc",1,"Akka"]"#), Some(Frame::Welcome));
        assert_eq!(parse_frame(r#"[3,"call","x"]"#), Some(Frame::Other(3)));
        assert_eq!(parse_frame(""), None);
        assert_eq!(parse_frame("{}"), None);
        assert_eq!(parse_frame("[]"), None);
        assert_eq!(parse_frame(r#"["8"]"#), None);
        assert_eq!(parse_frame(r#"[8,"topic"]"#), None);
        assert_eq!(parse_frame(r#"[8,1,{}]"#), None);
    }

    #[test]
    fn builds_subscribe_frames_for_every_routed_topic() {
        assert_eq!(subscribe_frame("OnJsonApiEvent_lol-lobby_v2_lobby"), r#"[5,"OnJsonApiEvent_lol-lobby_v2_lobby"]"#);
        for t in TOPICS {
            assert!(route(t).is_some(), "{t} has no handler");
        }
        assert_eq!(route("OnJsonApiEvent"), None);
        assert_eq!(route("OnJsonApiEvent_lol-perks_v1_pages"), None);
    }

    #[test]
    fn champ_select_changes() {
        let mut f = Feed::default();
        assert_eq!(f.champ_select(None), None, "nothing to end");
        let a = json!({"myTeam": [{"championId": 0, "championPickIntent": 22}]});
        assert_eq!(f.champ_select(Some(a.clone())), Some(ChampChange { payload: a.clone(), started: true }));
        assert_eq!(f.champ_select(Some(a.clone())), None, "unchanged");
        let b = json!({"myTeam": [{"championId": 22}]});
        assert_eq!(f.champ_select(Some(b.clone())), Some(ChampChange { payload: b, started: false }));
        assert_eq!(f.champ_select(None), Some(ChampChange { payload: Value::Null, started: false }));
        assert_eq!(f.champ_select(None), None);
        assert!(f.champ_select(Some(a)).unwrap().started, "a new champ select starts again");
    }

    #[test]
    fn card_lists_in_any_shape_the_client_sends() {
        assert_eq!(subset_ids(&json!([22, 254])), Some(json!([22, 254])));
        assert_eq!(subset_ids(&json!([{"championId": 22}, {"id": 254}])), Some(json!([22, 254])));
        assert_eq!(subset_ids(&json!({"championIds": [103]})), Some(json!([103])));
        assert_eq!(subset_ids(&json!([])), None);
        assert_eq!(subset_ids(&json!([0, -1])), None);
        assert_eq!(subset_ids(&json!({"errorCode": "RPC_ERROR"})), None);
    }

    #[test]
    fn picking_until_you_have_a_champion() {
        let mut f = Feed::default();
        assert!(!f.picking(), "no champ select");
        f.champ_select(Some(json!({"localPlayerCellId": 2, "myTeam": [{"cellId": 1, "championId": 99}, {"cellId": 2, "championId": 0}]})));
        assert!(f.picking());
        f.champ_select(Some(json!({"localPlayerCellId": 2, "myTeam": [{"cellId": 2, "championId": 103}]})));
        assert!(!f.picking());
    }

    #[test]
    fn card_offers_ride_along_with_the_session() {
        let mut f = Feed::default();
        assert_eq!(f.subset(Some(json!([22, 254]))), None, "no session yet: nothing to send");
        let a = json!({"myTeam": [{"championId": 0}]});
        let with = json!({"myTeam": [{"championId": 0}], "subsetChampionIds": [22, 254]});
        assert_eq!(f.champ_select(Some(a.clone())).unwrap().payload, with);
        assert_eq!(f.subset(Some(json!([22, 254]))), None, "unchanged");
        assert_eq!(f.subset(Some(json!([]))).unwrap().payload, a, "cards gone");
        assert_eq!(f.subset(None), None);
        assert_eq!(f.subset(Some(json!([103]))).unwrap().payload, json!({"myTeam": [{"championId": 0}], "subsetChampionIds": [103]}));
        f.champ_select(None);
        assert_eq!(f.champ_select(Some(a.clone())).unwrap().payload, a, "a new champ select forgets old cards");
    }

    #[test]
    fn client_info_from_poll_and_push() {
        let mut f = Feed::default();
        let flow = json!({"phase": "Lobby", "gameData": {"queue": {"id": 2400, "gameMode": "KIWI", "mapId": 12}}});
        let region = json!({"region": "EUW", "webRegion": "euw", "locale": "en_GB"});
        let c = f.client_state(Some(flow.clone()), Some(region)).unwrap();
        assert_eq!(c.info, json!({"phase": "Lobby", "gameMode": "KIWI", "queueId": 2400, "mapId": 12, "region": "EUW", "platformId": "euw"}));
        assert_eq!(c.new_phase.as_deref(), Some("Lobby"));
        assert_eq!(f.client_state(Some(flow.clone()), f.region.clone()), None, "unchanged");

        // Phase-only push keeps queue + region.
        let c = f.phase(json!("ChampSelect")).unwrap();
        assert_eq!(c.info["phase"], "ChampSelect");
        assert_eq!(c.info["queueId"], 2400);
        assert_eq!(c.info["region"], "EUW");
        assert_eq!(c.new_phase.as_deref(), Some("ChampSelect"));
        assert_eq!(f.phase(json!("ChampSelect")), None);

        // Gameflow session push keeps region.
        let mut flow2 = flow.clone();
        flow2["phase"] = json!("InProgress");
        let c = f.gameflow(Some(flow2)).unwrap();
        assert_eq!(c.info["phase"], "InProgress");
        assert_eq!(c.info["platformId"], "euw");

        // Session deleted (client logged out): nulls, phase change not reported as a phase.
        let c = f.gameflow(None).unwrap();
        assert_eq!(c.info["phase"], Value::Null);
        assert_eq!(c.info["queueId"], Value::Null);
        assert_eq!(c.new_phase, None);

        // Phase push without a known session.
        let c = f.phase(json!("None")).unwrap();
        assert_eq!(c.info["phase"], "None");
        assert_eq!(c.info["gameMode"], Value::Null);
    }

    #[test]
    fn backoff_ladder() {
        let s: Vec<u64> = (0..6).map(|a| backoff(a).as_secs()).collect();
        assert_eq!(s, vec![1, 2, 5, 10, 10, 10]);
    }
}
