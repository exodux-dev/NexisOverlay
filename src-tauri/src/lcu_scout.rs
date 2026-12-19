//! Player scouting from the League client's own match history (read-only LCU GETs, the same data
//! the client shows when you open someone's profile). Used for the loading-screen tags when OP.GG
//! leaves the recent matches out.
//!
//! Endpoints used (GET only, nothing is ever written):
//!   GET /lol-gameflow/v1/session                                   (puuids of the players in your game)
//!   GET /lol-summoner/v1/alias/lookup?gameName=..&tagLine=..       (Riot ID → puuid)
//!   GET /lol-summoner/v1/summoners?name=Name%23TAG                 (older clients: Riot ID → puuid)
//!   GET /lol-match-history/v1/products/lol/{puuid}/matches?begIndex=0&endIndex=N

use crate::league_import;
use serde_json::Value;
use tauri::AppHandle;

/// Most games fetched per player (one page).
pub const MAX_GAMES: u32 = 20;

/// A puuid as the client uses it: 36–100 chars of letters, digits, '-' and '_' (UUID-like or
/// Riot's 78-char base64url ids). Anything else never reaches a URL.
pub fn valid_puuid(p: &str) -> bool {
    (36..=100).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// "Name#TAG" → (name, tag). Names are 1–32 chars, tags 1–10, no control characters.
pub fn split_riot_id(id: &str) -> Option<(String, String)> {
    let (name, tag) = id.trim().rsplit_once('#')?;
    let (name, tag) = (name.trim(), tag.trim());
    let ok = |s: &str, max: usize| !s.is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control);
    if !ok(name, 32) || !ok(tag, 10) || tag.contains('#') {
        return None;
    }
    Some((name.to_string(), tag.to_string()))
}

/// Percent-encode a query value (RFC 3986 unreserved characters kept, everything else as UTF-8 bytes).
pub fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn history_path(puuid: &str, count: u32) -> Result<String, String> {
    if !valid_puuid(puuid) {
        return Err("invalid puuid".into());
    }
    let end = count.clamp(1, MAX_GAMES) - 1;
    Ok(format!("/lol-match-history/v1/products/lol/{puuid}/matches?begIndex=0&endIndex={end}"))
}

fn same_name(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

/// The puuid of `name#tag` in a gameflow session (gameData.teamOne / teamTwo), if listed there.
pub fn puuid_from_gameflow(session: &Value, name: &str, tag: &str) -> Option<String> {
    let data = session.get("gameData")?;
    let s = |p: &Value, k: &str| p.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    for team in ["teamOne", "teamTwo"] {
        for p in data.get(team).and_then(Value::as_array).into_iter().flatten() {
            let (gn, tl) = match (s(p, "gameName"), s(p, "tagLine")) {
                (g, t) if !g.is_empty() && !t.is_empty() => (g, t),
                _ => match (s(p, "riotIdGameName"), s(p, "riotIdTagLine")) {
                    (g, t) if !g.is_empty() && !t.is_empty() => (g, t),
                    _ => match split_riot_id(&s(p, "summonerName")) {
                        Some(x) => x,
                        None => continue,
                    },
                },
            };
            if same_name(&gn, name) && same_name(&tl, tag) {
                let puuid = s(p, "puuid");
                if valid_puuid(&puuid) {
                    return Some(puuid);
                }
            }
        }
    }
    None
}

fn puuid_of(v: &Value) -> Option<String> {
    let p = v.get("puuid").and_then(Value::as_str)?;
    valid_puuid(p).then(|| p.to_string())
}

/// The puuid for a Riot ID ("Name#TAG"): from your current game, else the client's summoner lookup.
#[tauri::command]
pub async fn lcu_puuid(app: AppHandle, riot_id: String) -> Result<String, String> {
    let (name, tag) = split_riot_id(&riot_id).ok_or("invalid Riot ID")?;
    let api = league_import::api(&app, false).await?;
    if let Ok(session) = api.get("/lol-gameflow/v1/session").await {
        if let Some(p) = puuid_from_gameflow(&session, &name, &tag) {
            return Ok(p);
        }
    }
    let alias = format!("/lol-summoner/v1/alias/lookup?gameName={}&tagLine={}", encode(&name), encode(&tag));
    if let Some(p) = api.get(&alias).await.ok().as_ref().and_then(puuid_of) {
        return Ok(p);
    }
    let legacy = format!("/lol-summoner/v1/summoners?name={}", encode(&format!("{name}#{tag}")));
    api.get(&legacy).await.ok().as_ref().and_then(puuid_of).ok_or_else(|| "player not found".to_string())
}

/// A player's recent games from the client's match history (raw JSON, newest first, ≤ 20).
/// Hidden histories come back as an error (or an empty list), never a panic.
#[tauri::command]
pub async fn lcu_player_history(app: AppHandle, puuid: String, count: u32) -> Result<Value, String> {
    let path = history_path(&puuid, count)?;
    let api = league_import::api(&app, false).await?;
    api.get(&path).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_puuids() {
        assert!(valid_puuid("00000000-0000-0000-0000-000000000001"));
        assert!(valid_puuid(&"a_B-9".repeat(16)));
        assert!(!valid_puuid("short"));
        assert!(!valid_puuid("00000000-0000-0000-0000-00000000000/"));
        assert!(!valid_puuid("00000000-0000-0000-0000-000000000001?x=1"));
        assert!(!valid_puuid("../../../lol-summoner/v1/current-summoner"));
        assert!(!valid_puuid(&"a".repeat(101)));
        assert!(history_path("bad/../x", 20).is_err());
        assert_eq!(
            history_path("00000000-0000-0000-0000-000000000001", 50).unwrap(),
            "/lol-match-history/v1/products/lol/00000000-0000-0000-0000-000000000001/matches?begIndex=0&endIndex=19"
        );
        assert!(history_path("00000000-0000-0000-0000-000000000001", 0).unwrap().ends_with("endIndex=0"));
    }

    #[test]
    fn splits_and_encodes_riot_ids() {
        assert_eq!(split_riot_id(" Player One#X1 "), Some(("Player One".into(), "X1".into())));
        assert_eq!(split_riot_id("NoTag"), None);
        assert_eq!(split_riot_id("#TAG"), None);
        assert_eq!(split_riot_id("Name#"), None);
        assert_eq!(split_riot_id("Na\nme#X"), None);
        assert_eq!(split_riot_id(&format!("{}#X", "a".repeat(33))), None);
        assert_eq!(encode("Pläyer #1&a=b/"), "Pl%C3%A4yer%20%231%26a%3Db%2F");
    }

    #[test]
    fn finds_puuids_in_the_gameflow_session() {
        let s = json!({ "gameData": {
            "teamOne": [{ "gameName": "Player", "tagLine": "X", "puuid": "00000000-0000-0000-0000-000000000001" }],
            "teamTwo": [
                { "summonerName": "Other#Y", "puuid": "00000000-0000-0000-0000-000000000002" },
                { "riotIdGameName": "Bad", "riotIdTagLine": "Z", "puuid": "../x" }
            ]
        }});
        assert_eq!(puuid_from_gameflow(&s, "player", "x").as_deref(), Some("00000000-0000-0000-0000-000000000001"));
        assert_eq!(puuid_from_gameflow(&s, "Other", "Y").as_deref(), Some("00000000-0000-0000-0000-000000000002"));
        assert_eq!(puuid_from_gameflow(&s, "Bad", "Z"), None);
        assert_eq!(puuid_from_gameflow(&json!(null), "Player", "X"), None);
    }
}
