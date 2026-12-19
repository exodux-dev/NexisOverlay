// League sells one item per unique passive (Last Whisper, Hydra, Spellblade…): no build the planner
// suggests may hold two of a group — core options, build order, situational list, swaps.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeFixtureRaw } from "../dev/fixture";
import { ARCHETYPE_BUILDS, CHAMPION_BUILDS } from "../data/itemKb";
import { itemGroup, uniqueByGroup } from "./augmentItems";
import { recommendBuild, type BuildContext, type BuildPlan } from "./build";
import { assembleStaticData, findChampion, findItem } from "./staticData";
import { analyzeEnemies } from "./threat";
import type { ChampionStats, Item, PlayerState, StaticData } from "./types";
import { variantsFor } from "./variants";
import { setLanguage } from "../i18n";
import { te } from "../i18nText";

const raw = makeFixtureRaw();
// The shared fixture has two Hydras; Ultra Hydra needs the third.
raw.items["3748"] = {
  name: "Titanic Hydra",
  gold: { base: 3300, total: 3300, sell: 2310, purchasable: true },
  tags: ["Health", "Damage", "Active"],
  maps: { "11": true, "12": true, "30": false },
  image: { full: "3748.png" },
  from: ["3077", "1011"],
};
raw.items["3077"].into = [...(raw.items["3077"].into ?? []), "3748"];
const data = assembleStaticData(raw.version, raw.champions, raw.items, raw.runes, raw.spells);
const byName = (n: string) => [...data.items.values()].find((i) => i.name === n)!;
const id = (n: string) => byName(n).id;

const noThreat = analyzeEnemies([]);
const enemy = (champ: string): PlayerState =>
  ({ championName: champ, champion: findChampion(data, champ)!, riotId: `${champ}#X`, team: "CHAOS", level: 11, items: [], kills: 0, deaths: 0, assists: 0, isMe: false }) as PlayerState;
const healers = analyzeEnemies([enemy("Soraka"), enemy("Aatrox"), enemy("Vladimir")]);
const me = (champ: string, items: string[]): PlayerState =>
  ({
    championName: champ,
    champion: findChampion(data, champ)!,
    riotId: "Me#TEST",
    team: "ORDER",
    level: 16,
    items: items.map((n) => ({ id: id(n), name: n })),
    kills: 2,
    deaths: 2,
    assists: 2,
    isMe: true,
  }) as PlayerState;

const statsWith = (builds: string[][], items: Record<string, number> = {}): ChampionStats => ({
  games: 10000,
  wins: 5000,
  source: "opgg",
  builds: builds.map((b, i) => ({ items: b.map(id), games: 3000 - i * 500, wins: 1560 - i * 250 })),
  items: Object.fromEntries(Object.entries(items).map(([n, games]) => [String(id(n)), { games, wins: Math.round(games * 0.56) }])),
});
const plan = (champ: string, extra: Partial<BuildContext> = {}): BuildPlan =>
  recommendBuild({ data, champion: findChampion(data, champ)!, threat: noThreat, mode: "sr", gold: 0, ...extra });
const names = (items: Array<{ name: string } | { item: Item }>) => items.map((x) => ("item" in x ? x.item.name : x.name));

/** No two items of one unique-passive group in `items`. */
function expectUnique(d: StaticData, items: Item[], label: string) {
  const groups = items.map((it) => itemGroup(d, it)).filter(Boolean);
  expect(new Set(groups).size, `${label}: ${items.map((i) => i.name).join(", ")}`).toBe(groups.length);
}

describe("one item per unique passive", () => {
  it("Last Whisper covers Lord Dominik's Regards and Mortal Reminder (curated), not Serylda's Grudge", () => {
    expect(itemGroup(data, byName("Lord Dominik's Regards"))).toBe("lastWhisper");
    expect(itemGroup(data, byName("Mortal Reminder"))).toBe("lastWhisper");
    expect(itemGroup(data, byName("Serylda's Grudge"))).toBeUndefined();
    expect(names(uniqueByGroup(data, [byName("Lord Dominik's Regards"), byName("Infinity Edge"), byName("Mortal Reminder")]))).toEqual([
      "Lord Dominik's Regards",
      "Infinity Edge",
    ]);
  });

  it("a top build with LDR and Mortal Reminder keeps LDR and backfills with the build's next item", () => {
    const stats = statsWith(
      [
        ["Infinity Edge", "Lord Dominik's Regards", "Mortal Reminder", "Phantom Dancer"],
        ["Infinity Edge", "Mortal Reminder", "Lord Dominik's Regards"],
      ],
      { "Mortal Reminder": 4000, "Lord Dominik's Regards": 4000, "Infinity Edge": 9000, "Phantom Dancer": 3000, "Runaan's Hurricane": 2000 },
    );
    const p = plan("Jinx", { stats });
    expect(names(p.coreOptions[0].items)).toEqual(["Infinity Edge", "Lord Dominik's Regards", "Phantom Dancer"]);
    expect(names(p.coreOptions[1].items)).toEqual(["Infinity Edge", "Mortal Reminder"]);
    const order = names(p.order);
    expect(order).toContain("Lord Dominik's Regards");
    expect(order).not.toContain("Mortal Reminder");
    expect(p.order).toHaveLength(6);
    for (const o of p.coreOptions) expectUnique(data, o.items, "core option");
    expectUnique(data, p.order.map((r) => r.item), "order");
  });

  it("an urgent anti-heal counter takes the Last Whisper slot instead of adding a second", () => {
    const stats = statsWith([["Infinity Edge", "Lord Dominik's Regards", "Phantom Dancer"]], { "Infinity Edge": 9000, "Lord Dominik's Regards": 4000 });
    const p = plan("Jinx", { stats, threat: healers });
    // Mortal Reminder (anti-heal) sits where LDR was: third, after the first item and boots.
    expect(names(p.order).slice(0, 4)).toEqual(["Infinity Edge", "Berserker's Greaves", "Mortal Reminder", "Phantom Dancer"]);
    expect(p.order[2].reasons[0]).toBe("Replaces Lord Dominik's Regards: same Last Whisper passive");
    expect(names(p.order)).not.toContain("Lord Dominik's Regards");
    expect(names(p.situational)).not.toContain("Lord Dominik's Regards");
    expectUnique(data, p.order.map((r) => r.item), "order");
  });

  it("with LDR built, Mortal Reminder is never added: only a swap that sells LDR", () => {
    const six = ["Infinity Edge", "Lord Dominik's Regards", "Phantom Dancer", "Rapid Firecannon", "Runaan's Hurricane", "Berserker's Greaves"];
    const p = plan("Jinx", { threat: healers, me: me("Jinx", six) });
    expect(names(p.order)).not.toContain("Mortal Reminder");
    expect(names(p.situational)).not.toContain("Mortal Reminder");
    const mrSwap = p.swaps.find((s) => s.buy.item.name === "Mortal Reminder");
    expect(mrSwap?.sell.name).toBe("Lord Dominik's Regards");
    for (const s of p.swaps) {
      const after = [...six.map(byName).filter((i) => i.id !== s.sell.id), s.buy.item];
      expectUnique(data, after, `swap ${s.sell.name} → ${s.buy.item.name}`);
    }
  });

  it("two Hydras in a top build: the first stays, the next item fills the slot", () => {
    const stats = statsWith([["Profane Hydra", "Ravenous Hydra", "Black Cleaver", "Sterak's Gage"]], {
      "Ravenous Hydra": 6000,
      "Profane Hydra": 6000,
      "Titanic Hydra": 3000,
      "Black Cleaver": 5000,
    });
    const p = plan("Darius", { stats });
    expect(names(p.coreOptions[0].items)).toEqual(["Profane Hydra", "Black Cleaver", "Sterak's Gage"]);
    const hydras = p.order.filter((r) => itemGroup(data, r.item) === "hydra");
    expect(names(hydras)).toEqual(["Profane Hydra"]);
    expect(p.order).toHaveLength(6);
    expectUnique(data, p.order.map((r) => r.item), "order");
  });

  it("Ultra Hydra still wants all three Hydras", () => {
    const stats = statsWith([["Profane Hydra", "Ravenous Hydra", "Titanic Hydra"]], { "Ravenous Hydra": 6000, "Profane Hydra": 6000, "Titanic Hydra": 3000 });
    const p = plan("Darius", { stats, mode: "aram", augments: ["Ultra Hydra"] });
    expect(names(p.coreOptions[0].items)).toEqual(["Profane Hydra", "Ravenous Hydra", "Titanic Hydra"]);
    expect(p.order.filter((r) => itemGroup(data, r.item) === "hydra")).toHaveLength(3);
  });

  it("every champion's plan (fixture) holds one item per group, in the order and the situational list", () => {
    for (const champ of data.champions.values()) {
      for (const threat of [noThreat, healers]) {
        const p = plan(champ.id, { threat });
        expectUnique(data, p.order.map((r) => r.item), `${champ.id} order`);
        const planned = new Set(p.order.map((r) => r.item.id));
        expectUnique(data, [...p.order.map((r) => r.item), ...p.situational.map((r) => r.item).filter((i) => !planned.has(i.id))], `${champ.id} order + situational`);
      }
    }
  });
});

describe("curated cores", () => {
  // Full Data Dragon item list, so every curated name resolves.
  const dd = (f: string) => JSON.parse(readFileSync(new URL(`../../e2e/fixtures/ddragon/${f}`, import.meta.url), "utf8"));
  const full = assembleStaticData(raw.version, raw.champions, dd("item.json").data, raw.runes, raw.spells);
  const resolveAll = (list: string[]) => list.map((n) => findItem(full, n)).filter((x): x is Item => !!x);

  it("no curated core holds two items of one unique-passive group", () => {
    const cores: Array<[string, string[]]> = [
      ...Object.entries(ARCHETYPE_BUILDS).map(([k, b]): [string, string[]] => [`archetype ${k}`, b.core]),
      ...Object.entries(CHAMPION_BUILDS).map(([k, b]): [string, string[]] => [`champion ${k}`, b.core]),
      ...[...data.champions.values(), ...Object.keys(raw.champions).map((k) => findChampion(data, k)!)]
        .flatMap((c) => variantsFor(c).filter((v) => v.core).map((v): [string, string[]] => [`variant ${c.id}/${v.id}`, v.core!])),
    ];
    expect(cores.length).toBeGreaterThan(10);
    const bad = cores.filter(([, core]) => {
      const groups = resolveAll(core).map((it) => itemGroup(full, it)).filter(Boolean);
      return new Set(groups).size !== groups.length;
    });
    expect(bad.map(([label, core]) => `${label}: ${core.join(", ")}`)).toEqual([]);
  });
});

describe("translations", () => {
  it("the replacement reason has Spanish and Portuguese text", () => {
    const text = "Replaces Lord Dominik's Regards: same Last Whisper passive";
    try {
      setLanguage("es");
      expect(te(text)).toBe("Sustituye a Lord Dominik's Regards: misma pasiva Last Whisper");
      setLanguage("pt");
      expect(te(text)).toBe("Substitui Lord Dominik's Regards: mesma passiva Last Whisper");
    } finally {
      setLanguage("en");
    }
  });
});
