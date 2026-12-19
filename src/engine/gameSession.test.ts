import { describe, expect, it } from "vitest";
import { hashKey, normalizeSession, sessionHasPicks, sessionIdentity, sessionMatches, sessionSignature, SESSION_MAX_AGE_MS, SESSION_VERSION, type SavedSession } from "./gameSession";

const PLAYERS = "Player Five#T1,Player Four#T1,Player One#T1,Player Three#T1,Player Two#T1";
const T0 = Date.UTC(2026, 11, 19, 20, 0, 0);

function saved(over: Partial<SavedSession> = {}, gameTime = 600, now = T0): SavedSession {
  return {
    v: SESSION_VERSION,
    ...sessionIdentity(PLAYERS, "KIWI", gameTime, now),
    savedAt: now,
    myAugments: ["Augment A", "Augment B"],
    offered: [],
    offeredSource: "manual",
    pickOffer: [],
    intel: [],
    toasted: [],
    timeline: null,
    ...over,
  };
}

describe("game session: same game only", () => {
  it("keeps no names: the players are hashed", () => {
    const s = saved();
    expect(s.key).toBe(hashKey(PLAYERS));
    expect(JSON.stringify(s)).not.toContain("Player One");
    expect(hashKey(PLAYERS)).not.toBe(hashKey(PLAYERS.replace("Player One", "Player Six")));
  });

  it("restores into the same game after a restart (game time kept running meanwhile)", () => {
    const s = saved();
    // Nexis back 4 minutes later: the game clock moved on by the same 4 minutes.
    const later = T0 + 240_000;
    expect(sessionMatches(s, sessionIdentity(PLAYERS, "KIWI", 600 + 240, later), later)).toBe(true);
    // A little clock slack (polls, reconnect) is fine.
    expect(sessionMatches(s, sessionIdentity(PLAYERS, "KIWI", 600 + 240 - 20, later), later)).toBe(true);
  });

  it("drops a different game: other players, other mode, or the same players starting another game", () => {
    const s = saved();
    const later = T0 + 120_000;
    expect(sessionMatches(s, sessionIdentity(PLAYERS.replace("Player Two", "Player Nine"), "KIWI", 720, later), later)).toBe(false);
    expect(sessionMatches(s, sessionIdentity(PLAYERS, "ARAM", 720, later), later)).toBe(false);
    // Same lobby, a fresh game (a remake / rematch): it started minutes later.
    const rematch = T0 + 15 * 60_000;
    expect(sessionMatches(s, sessionIdentity(PLAYERS, "KIWI", 90, rematch), rematch)).toBe(false);
  });

  it("drops the same game on another champion", () => {
    const s = saved({ champion: "Ahri" });
    const later = T0 + 120_000;
    const live = sessionIdentity(PLAYERS, "KIWI", 720, later);
    expect(sessionMatches(s, live, later, "Ahri")).toBe(true);
    expect(sessionMatches(s, live, later, "Lux")).toBe(false);
    expect(normalizeSession(JSON.parse(JSON.stringify(s)))?.champion).toBe("Ahri");
  });

  it("drops a save that is too old, from the future or from another version", () => {
    const old = T0 + SESSION_MAX_AGE_MS + 1;
    expect(sessionMatches(saved(), sessionIdentity(PLAYERS, "KIWI", 600 + (old - T0) / 1000, old), old)).toBe(false);
    expect(sessionMatches(saved({ savedAt: T0 + 10 * 60_000 }), sessionIdentity(PLAYERS, "KIWI", 600, T0), T0)).toBe(false);
    expect(sessionMatches(saved({ v: 99 }), sessionIdentity(PLAYERS, "KIWI", 600, T0), T0)).toBe(false);
  });

  it("game time can't go backwards in one game", () => {
    const s = saved();
    expect(sessionMatches(s, { ...sessionIdentity(PLAYERS, "KIWI", 600, T0), gameTime: 500 }, T0)).toBe(false);
  });
});

describe("game session: stored file", () => {
  it("round-trips and validates", () => {
    const s = saved({ offered: ["Augment C"], offeredSource: "auto", intel: [{ id: "x", at: 30, kind: "item", title: "Bought", tone: "info" } as never] });
    const back = normalizeSession(JSON.parse(JSON.stringify(s)));
    expect(back).toEqual(s);
  });

  it("rejects what isn't a session (a cleared file is null)", () => {
    expect(normalizeSession(null)).toBeUndefined();
    expect(normalizeSession({ v: SESSION_VERSION, key: "k" })).toBeUndefined();
    expect(normalizeSession("session")).toBeUndefined();
    // A broken timeline is dropped, the rest kept.
    const s = normalizeSession({ ...saved(), timeline: { timeline: { samples: [] }, owned: "x" } });
    expect(s?.timeline).toBeNull();
    expect(s?.myAugments).toEqual(["Augment A", "Augment B"]);
  });

  it("signature ignores the moving clock, not the picks", () => {
    const a = saved({}, 600, T0);
    const b = saved({}, 601, T0 + 1000);
    expect(sessionSignature(a)).toBe(sessionSignature(b));
    expect(sessionSignature(saved({ myAugments: ["Augment A"] }))).not.toBe(sessionSignature(a));
  });

  it("only tells you about a restore when there's something to restore", () => {
    expect(sessionHasPicks(saved())).toBe(true);
    expect(sessionHasPicks(saved({ myAugments: [] }))).toBe(false);
  });
});
