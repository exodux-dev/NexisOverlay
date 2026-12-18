import { describe, expect, it } from "vitest";
import { makeFixtureStaticData } from "../dev/fixture";
import { scoutTags } from "../engine/sources/opggProfile";
import { demoKit } from "./demo";

const data = makeFixtureStaticData();

describe("demo stages' sample data", () => {
  it("the loading screen: both teams listed, nothing bought, no clock yet", () => {
    const g = demoKit.game(data, "loading");
    expect(g.loading).toBe(true);
    expect(g.gameTime).toBe(0);
    expect(g.allies).toHaveLength(4);
    expect(g.enemies).toHaveLength(5);
    expect([g.me, ...g.allies, ...g.enemies].every((p) => p.level === 1 && p.items.length === 0)).toBe(true);
  });

  it("dead: you're dead with a respawn timer; in game: alive", () => {
    const dead = demoKit.game(data, "dead");
    expect(dead.me.dead).toBe(true);
    expect(dead.respawnIn).toBeGreaterThan(0);
    const game = demoKit.game(data, "game");
    expect(game.me.dead).toBeUndefined();
    expect(game.loading).toBeUndefined();
    expect(game.me.champion?.id).toBe("Ahri");
  });

  it("champ select: picking (nothing hovered), hovering a champion, locked in on it", () => {
    const zed = data.championsById.get("Zed")!.key;
    const me = (pick?: { hover?: string; locked?: string }) => demoKit.champSelect(data, pick).myTeam!.find((p) => p.cellId === 0)!;
    expect(me()).toMatchObject({ championId: 0, championPickIntent: 0 });
    expect(me({ hover: "Zed" })).toMatchObject({ championId: 0, championPickIntent: zed });
    expect(me({ locked: "Zed" })).toMatchObject({ championId: zed, championPickIntent: 0 });
    expect(demoKit.champSelect(data).myTeam).toHaveLength(5);
    expect(demoKit.champSelect(data).localPlayerCellId).toBe(0);
  });

  it("every player has a sample OP.GG profile, and some get scouting tags", () => {
    const g = demoKit.game(data, "loading");
    const profiles = demoKit.profiles(data);
    const players = [g.me, ...g.allies, ...g.enemies];
    expect(players.every((p) => profiles[p.riotId]?.recent.length)).toBe(true);
    const tagged = players.filter((p) => scoutTags(profiles[p.riotId], { id: p.champion!.id, name: p.champion!.name }, "KIWI").length);
    expect(tagged.length).toBeGreaterThan(3);
  });

  it("the post-game record is marked as the demo's", () => {
    const rec = demoKit.postGame(data);
    expect(rec.id).toBe(demoKit.recordId);
    expect(rec.champion).toBe("Ahri");
    expect(rec.timeline?.samples.length).toBeGreaterThan(10);
    // Everyone's end-of-game stats for the Stats tab: 10 players, you on the first team.
    expect(rec.players).toHaveLength(10);
    expect(rec.players?.filter((p) => p.me)).toEqual([expect.objectContaining({ ch: "Ahri", t: 100, k: rec.kills, d: rec.deaths, a: rec.assists })]);
    expect(rec.players?.filter((p) => p.t === 100).reduce((n, p) => n + (p.k ?? 0), 0)).toBe(rec.teamKills);
  });

  it("the Stat Anvil offer has three cards", () => {
    expect(demoKit.statCards).toHaveLength(3);
  });
});
