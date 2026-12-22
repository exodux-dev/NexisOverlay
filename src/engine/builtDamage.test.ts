import { describe, expect, it } from "vitest";
import { makeFixtureStaticData } from "../dev/fixture";
import { asBuilt, itemDamageLean } from "./builtDamage";
import { analyzeEnemies } from "./threat";
import { findChampion } from "./staticData";
import type { PlayerItem, PlayerState } from "./types";

const data = makeFixtureStaticData();
const item = (name: string): PlayerItem => {
  const it = [...data.items.values()].find((i) => i.name === name)!;
  return { id: it.id, name: it.name };
};
const champ = (id: string) => findChampion(data, id)!;
const enemy = (id: string, items: PlayerItem[] = []): PlayerState => {
  const c = asBuilt(champ(id), items, data.items);
  return { championName: id, champion: c, riotId: `${id}#X`, team: "CHAOS", level: 11, items, kills: 0, deaths: 0, assists: 0, isMe: false };
};

describe("what a player is building", () => {
  it("reads the items' offensive stats", () => {
    expect(itemDamageLean([item("Kraken Slayer"), item("The Collector")], data.items).ad).toBe(1);
    expect(itemDamageLean([item("Rabadon's Deathcap"), item("Lich Bane")], data.items).ad).toBe(0);
    const mixed = itemDamageLean([item("Guinsoo's Rageblade"), item("Nashor's Tooth")], data.items).ad;
    expect(mixed).toBeGreaterThan(0.4);
    expect(mixed).toBeLessThan(0.75);
  });

  it("AD Katarina counts as an AD assassin, AP Shaco as an AP one", () => {
    const kat = asBuilt(champ("Katarina"), [item("Kraken Slayer"), item("Youmuu's Ghostblade")], data.items)!;
    expect(kat.damage).toBe("ad");
    expect(kat.archetype).toBe("ad_assassin");
    const shaco = asBuilt(champ("Shaco"), [item("Rabadon's Deathcap"), item("Luden's Echo")], data.items)!;
    expect(shaco.damage).toBe("ap");
    expect(shaco.archetype).toBe("ap_assassin");
  });

  it("keeps the champion as it is without a clear build yet", () => {
    const kat = champ("Katarina");
    expect(asBuilt(kat, [], data.items)).toBe(kat);
    expect(asBuilt(kat, [{ id: 1036, name: "Long Sword" }], data.items)).toBe(kat);
    expect(asBuilt(champ("Zed"), [item("The Collector")], data.items)).toBe(champ("Zed"));
  });

  it("an AD Katarina and AD Shaco: no 'Survive AP burst', the damage reads physical", () => {
    const ad = [item("Kraken Slayer"), item("The Collector")];
    const t = analyzeEnemies([enemy("Katarina", ad), enemy("Shaco", ad)]);
    expect(t.assassinsAp).toBe(0);
    expect(t.assassinsAd).toBe(2);
    expect(t.adShare).toBeGreaterThan(0.9);
    expect(t.burstAd).toEqual(["Katarina", "Shaco"]);
    // Without items, Katarina is still read from her champion (an AP assassin).
    expect(analyzeEnemies([enemy("Katarina"), enemy("Shaco")]).assassinsAp).toBe(1);
  });
});

describe("live game snapshot", () => {
  it("other players are read as built; you never are", async () => {
    const { parseLiveGame } = await import("./live");
    const ad = [item("Kraken Slayer"), item("The Collector")].map((i) => ({ itemID: i.id, displayName: i.name }));
    const p = (riotId: string, team: "ORDER" | "CHAOS") => ({ championName: "Katarina", rawChampionName: "game_character_displayname_Katarina", riotId, team, level: 11, items: ad, scores: { kills: 0, deaths: 0, assists: 0 } });
    const snap = parseLiveGame({ activePlayer: { riotId: "me#1" }, allPlayers: [p("me#1", "ORDER"), p("foe#1", "CHAOS")], gameData: { gameTime: 900 } }, data)!;
    expect(snap.enemies[0].builtAs).toBe("ad");
    expect(snap.enemies[0].champion?.damage).toBe("ad");
    expect(snap.me.builtAs).toBeUndefined();
    expect(snap.me.champion?.damage).toBe("mixed");
  });
});
