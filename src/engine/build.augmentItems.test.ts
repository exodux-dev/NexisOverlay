// Items you built off the plan (they take their slot, consumables don't, redundant planned items
// are dropped) and item-related augments (quests, granted components, upgrades, re-weighting).

import { describe, expect, it } from "vitest";
import { makeFixtureRaw } from "../dev/fixture";
import { AUGMENT_ITEMS, augmentItemRule, itemGroup } from "./augmentItems";
import { recommendBuild, type BuildContext, type BuildPlan } from "./build";
import { assembleStaticData, findChampion } from "./staticData";
import { analyzeEnemies } from "./threat";
import type { PlayerState } from "./types";
import AUGMENTS from "../data/augments.json";
import { setLanguage } from "../i18n";
import { te } from "../i18nText";

const raw = makeFixtureRaw();
const add = (id: number, name: string, total: number, tags: string[], from: number[] = [], extra: Record<string, unknown> = {}) => {
  raw.items[String(id)] = {
    name,
    gold: { base: total, total, sell: Math.round(total * 0.7), purchasable: true },
    tags,
    maps: { "11": true, "12": true, "30": false },
    image: { full: `${id}.png` },
    ...(from.length ? { from: from.map(String) } : {}),
    ...extra,
  };
};
// Items the shared fixture doesn't carry: consumables, a recipe-less starter and the third Hydra.
add(2003, "Health Potion", 50, ["HealthRegen", "Consumable"]);
add(2031, "Refillable Potion", 150, ["HealthRegen", "Consumable", "Active"]);
add(2139, "Elixir of Sorcery", 500, ["SpellDamage", "Consumable"]);
add(2051, "Guardian's Horn", 950, ["Health"]);
add(3748, "Titanic Hydra", 3300, ["Health", "Damage", "Active"], [3077, 1011]);
raw.items["3077"].into = [...(raw.items["3077"].into ?? []), "3748"];
const data = assembleStaticData(raw.version, raw.champions, raw.items, raw.runes, raw.spells);

const threat = analyzeEnemies([]);
const byName = (n: string) => [...data.items.values()].find((i) => i.name === n)!;
const me = (champ: string, items: Array<string | { id: number; name: string }>): PlayerState => {
  const champion = findChampion(data, champ)!;
  return {
    championName: champion.name,
    champion,
    riotId: "Me#TEST",
    team: "ORDER",
    level: 11,
    items: items.map((n) => (typeof n === "string" ? { id: byName(n).id, name: n } : n)),
    kills: 2,
    deaths: 2,
    assists: 2,
    isMe: true,
  } as PlayerState;
};
const plan = (champ: string, extra: Partial<BuildContext> = {}): BuildPlan =>
  recommendBuild({ data, champion: findChampion(data, champ)!, threat, mode: "aram", gold: 0, ...extra });
const names = (p: BuildPlan) => p.order.map((r) => r.item.name);
const rec = (p: BuildPlan, n: string) => p.order.find((r) => r.item.name === n);

describe("items you built that aren't in the plan", () => {
  it("take their slot in inventory order; the plan fills only what's left", () => {
    const base = plan("Ahri");
    expect(names(base)).toEqual(["Luden's Echo", "Sorcerer's Shoes", "Shadowflame", "Rabadon's Deathcap", "Void Staff", "Zhonya's Hourglass"]);

    const p = plan("Ahri", { me: me("Ahri", ["Luden's Echo", "Sorcerer's Shoes", "Lich Bane"]) });
    expect(names(p)).toEqual(["Luden's Echo", "Sorcerer's Shoes", "Lich Bane", "Shadowflame", "Rabadon's Deathcap", "Void Staff"]);
    const lich = rec(p, "Lich Bane")!;
    expect(lich).toMatchObject({ kind: "owned", owned: true, invested: lich.item.cost, reasons: ["You built this"] });
    expect(p.next?.rec.item.name).toBe("Shadowflame");
    expect(p.order).toHaveLength(6);
  });

  it("follows the slot order you bought them in", () => {
    const p = plan("Ahri", { me: me("Ahri", ["Lich Bane", "Sorcerer's Shoes", "Luden's Echo"]) });
    expect(names(p).slice(0, 3)).toEqual(["Lich Bane", "Sorcerer's Shoes", "Luden's Echo"]);
    expect(rec(p, "Luden's Echo")!.kind).toBe("core");
  });

  it("ignores potions, elixirs, wards and recipe-less starters", () => {
    const clean = plan("Ahri", { me: me("Ahri", ["Luden's Echo", "Sorcerer's Shoes"]) });
    const bag = plan("Ahri", {
      me: me("Ahri", ["Health Potion", "Luden's Echo", "Refillable Potion", "Sorcerer's Shoes", "Elixir of Sorcery", "Guardian's Horn", { id: 3340, name: "Stealth Ward" }]),
    });
    expect(names(bag)).toEqual(names(clean));
    expect(bag.order.some((r) => r.kind === "owned")).toBe(false);
    expect(bag.next?.rec.item.name).toBe(clean.next?.rec.item.name);
  });

  it("a full inventory of six non-boots items leaves no slot for boots", () => {
    const six = ["Lich Bane", "Luden's Echo", "Shadowflame", "Rabadon's Deathcap", "Void Staff", "Zhonya's Hourglass"];
    const p = plan("Ahri", { me: me("Ahri", six) });
    expect(names(p)).toEqual(six);
    expect(p.next).toBeUndefined();
  });

  it("components you hold still count toward the next item", () => {
    const p = plan("Ahri", { me: me("Ahri", ["Lich Bane", "Sorcerer's Shoes", "Needlessly Large Rod"]), gold: 0 });
    const next = p.next!;
    expect(next.rec.item.name).toBe("Luden's Echo");
    const withRod = plan("Ahri", { me: me("Ahri", ["Lich Bane", "Sorcerer's Shoes", "Needlessly Large Rod", "Luden's Echo"]) });
    expect(withRod.next?.rec.item.name).toBe("Shadowflame");
    expect(withRod.next?.costLeft).toBe(byName("Shadowflame").cost - byName("Needlessly Large Rod").cost);
  });

  it("drops a planned item that shares a unique passive with one you built", () => {
    // Darius plans Sterak's Gage; Maw of Malmortius is also a Lifeline item.
    const p = plan("Darius", { me: me("Darius", ["Maw of Malmortius"]) });
    expect(names(p)).not.toContain("Sterak's Gage");
    expect(p.dropped).toEqual([
      expect.objectContaining({ item: byName("Sterak's Gage"), because: byName("Maw of Malmortius"), reason: "Skipped Sterak's Gage: you built Maw of Malmortius (same Lifeline passive)" }),
    ]);
    expect(p.order).toHaveLength(6);

    // Zed plans Profane Hydra: a Ravenous Hydra already fills the Hydra slot.
    const z = plan("Zed", { me: me("Zed", ["Ravenous Hydra"]) });
    expect(names(z)).not.toContain("Profane Hydra");
    expect(z.dropped[0]?.item.name).toBe("Profane Hydra");
    expect(z.next?.rec.item.name).not.toBe("Profane Hydra");
  });

  it("groups items by their unique passive", () => {
    expect(itemGroup(data, byName("Profane Hydra"))).toBe("hydra");
    expect(itemGroup(data, byName("Titanic Hydra"))).toBe("hydra");
    expect(itemGroup(data, byName("Lich Bane"))).toBe("spellblade");
    expect(itemGroup(data, byName("Trinity Force"))).toBe("spellblade");
    expect(itemGroup(data, byName("Hollow Radiance"))).toBe("immolate");
    expect(itemGroup(data, byName("Mortal Reminder"))).toBe("lastWhisper");
    expect(itemGroup(data, byName("Seraph's Embrace"))).toBe("manaflow");
    expect(itemGroup(data, byName("Void Staff"))).toBe("blight");
    expect(itemGroup(data, byName("Sterak's Gage"))).toBe("lifeline");
    expect(itemGroup(data, byName("Rabadon's Deathcap"))).toBeUndefined();
  });

  it("late-game swaps can sell an item you built off the plan", () => {
    const six = ["Lich Bane", "Luden's Echo", "Shadowflame", "Rabadon's Deathcap", "Void Staff", "Sorcerer's Shoes"];
    const healers = analyzeEnemies([me("Soraka", []), me("Aatrox", []), me("Vladimir", [])].map((p) => ({ ...p, isMe: false, team: "CHAOS" as const })));
    const p = recommendBuild({ data, champion: findChampion(data, "Ahri")!, threat: healers, mode: "aram", me: me("Ahri", six), gold: 0 });
    expect(p.swaps[0]?.sell.name).toBe("Lich Bane");
  });
});

describe("item augments", () => {
  it("every augment in the table exists in augments.json", () => {
    const known = new Set(AUGMENTS.map((a) => a.name));
    for (const name of Object.keys(AUGMENT_ITEMS)) expect(known.has(name), name).toBe(true);
  });

  it("matches augment names case-insensitively and skips unknown ones", () => {
    expect(augmentItemRule("icathia's fall")?.name).toBe("Icathia's Fall");
    expect(() => plan("Malphite", { augments: ["not an augment", "Eureka", ""] })).not.toThrow();
    expect(plan("Malphite", { augments: ["not an augment", "Eureka"] }).augments).toEqual([]);
  });

  it("Icathia's Fall: Sunfire Aegis + Hollow Radiance join the core, Bami's Cinder counts as held", () => {
    const p = plan("Malphite", { augments: ["ICATHIA'S FALL"] });
    expect(names(p).filter((n) => n !== "Plated Steelcaps").slice(0, 2).sort()).toEqual(["Hollow Radiance", "Sunfire Aegis"]);
    const hr = rec(p, "Hollow Radiance")!;
    expect(hr.augment).toBe("Icathia's Fall");
    expect(hr.reasons).toContain("Icathia's Fall quest: build it for Void Immolation");
    expect(hr.reasons).toContain("Icathia's Fall gave you Bami's Cinder");
    expect(hr.invested).toBe(byName("Bami's Cinder").cost);
    const quest = p.augments.find((a) => a.kind === "quest")!;
    expect(quest).toMatchObject({ augment: "Icathia's Fall", reward: "Void Immolation", done: false });
    expect(quest.quest!.map((q) => [q.name, q.owned])).toEqual([
      ["Sunfire Aegis", false],
      ["Hollow Radiance", false],
    ]);
    expect(p.augments.find((a) => a.kind === "grant")?.item?.name).toBe("Bami's Cinder");
    // The free Bami's Cinder isn't part of the starting buy.
    expect(p.starter.some((i) => i.name === "Bami's Cinder")).toBe(false);
  });

  it("Icathia's Fall: progress follows the inventory, and the Cinder isn't counted twice", () => {
    // Sunfire Aegis built (it used the Cinder): Hollow Radiance is next at full price.
    const p = plan("Malphite", { augments: ["Icathia's Fall"], me: me("Malphite", ["Sunfire Aegis", "Plated Steelcaps"]) });
    expect(p.augments[0].quest!.map((q) => q.owned)).toEqual([true, false]);
    expect(p.next?.rec.item.name).toBe("Hollow Radiance");
    expect(p.next?.rec.invested).toBe(0);
    // The Cinder sits in your inventory: it counts once.
    const held = plan("Malphite", { augments: ["Icathia's Fall"], me: me("Malphite", ["Plated Steelcaps", "Bami's Cinder"]) });
    expect(held.next?.rec.invested).toBe(byName("Bami's Cinder").cost);
    // Owning both doesn't trip the "same Immolate passive" rule.
    expect(p.dropped).toEqual([]);
  });

  it("Icathia's Fall: once Void Immolation is in your bag the quest is done and it takes a slot", () => {
    const p = plan("Malphite", { augments: ["Icathia's Fall"], me: me("Malphite", [{ id: 663100, name: "Void Immolation" }, "Plated Steelcaps"]) });
    expect(p.augments[0]).toMatchObject({ done: true });
    expect(p.order[0]).toMatchObject({ kind: "owned", owned: true });
    expect(p.order[0].item.name).toBe("Void Immolation");
    expect(names(p)).not.toContain("Hollow Radiance");
    expect(p.order).toHaveLength(6);
  });

  it("Ultra Hydra: all three Hydras, and owning one doesn't drop the others", () => {
    const p = plan("Darius", { augments: ["Ultra Hydra"], me: me("Darius", ["Profane Hydra", "Plated Steelcaps"]) });
    const hydras = ["Ravenous Hydra", "Profane Hydra", "Titanic Hydra"];
    for (const h of hydras) expect(names(p)).toContain(h);
    expect(p.dropped).toEqual([]);
    expect(rec(p, "Titanic Hydra")!.augment).toBe("Ultra Hydra");
    const q = p.augments.find((a) => a.kind === "quest")!;
    expect(q.quest!.filter((x) => x.owned).map((x) => x.name)).toEqual(["Profane Hydra"]);
    expect(q.hint).toBe("A free Tiamat after each Hydra");
    expect(p.next?.rec.augment).toBe("Ultra Hydra");
  });

  it("a quest item the map doesn't sell is listed, never bought", () => {
    const aramOnly = { ...raw, items: { ...raw.items } };
    delete aramOnly.items["3748"];
    const d2 = assembleStaticData(raw.version, raw.champions, aramOnly.items, raw.runes, raw.spells);
    const p = recommendBuild({ data: d2, champion: findChampion(d2, "Darius")!, threat, mode: "aram", augments: ["Ultra Hydra"] });
    expect(p.augments[0].quest!.map((q) => [q.name, !!q.item])).toEqual([
      ["Ravenous Hydra", true],
      ["Profane Hydra", true],
      ["Titanic Hydra", false],
    ]);
  });

  it("Wooglet's Witchcap: Rabadon's Deathcap and Zhonya's Hourglass first, the free Rod counts", () => {
    const p = plan("Ahri", { augments: ["Wooglet's Witchcap"] });
    expect(names(p).filter((n) => n !== "Sorcerer's Shoes").slice(0, 2).sort()).toEqual(["Rabadon's Deathcap", "Zhonya's Hourglass"]);
    // One Rod granted: it goes toward one of the two (both use a Rod).
    const rod = byName("Needlessly Large Rod").cost;
    expect(rec(p, "Rabadon's Deathcap")!.invested).toBe(rod);
    expect(rec(p, "Zhonya's Hourglass")!.invested).toBe(rod);
    expect(p.order[0].item.name).toBe("Zhonya's Hourglass"); // cheaper to finish
  });

  it("Steel Your Heart: Heartsteel joins the build with its stacking goal", () => {
    const p = plan("Malphite", { augments: ["Steel Your Heart"] });
    expect(p.order[0].item.name).toBe("Heartsteel");
    expect(p.augments[0]).toMatchObject({ kind: "quest", hint: "Reach 300 Heartsteel stacks", done: false });
  });

  it("Upgrade augments: the upgraded item joins the build when it fits the champion", () => {
    const jinx = plan("Jinx", { augments: ["Upgrade Infinity Edge"] });
    expect(rec(jinx, "Infinity Edge")).toMatchObject({ augment: "Upgrade Infinity Edge" });
    expect(rec(jinx, "Infinity Edge")!.reasons).toContain("Upgrade Infinity Edge upgrades this item");
    // Ahri has no use for Infinity Edge: no change.
    expect(names(plan("Ahri", { augments: ["Upgrade Infinity Edge"] }))).toEqual(names(plan("Ahri")));
    // Zhonya's was a late slot for Ahri: it moves into the core, second.
    const z = plan("Ahri", { augments: ["Upgrade Zhonya's"] });
    expect(names(z).filter((n) => n !== "Sorcerer's Shoes").indexOf("Zhonya's Hourglass")).toBe(1);
    // Upgrade Sheen on a mage picks the Spellblade item a mage builds.
    expect(rec(plan("Ahri", { augments: ["Upgrade Sheen"] }), "Lich Bane")?.augment).toBe("Upgrade Sheen");
  });

  it("re-weights late slots modestly and explains it", () => {
    // Apex Inventor: Zhonya's (an active) moves ahead of Void Staff.
    const base = names(plan("Ahri"));
    const apex = plan("Ahri", { augments: ["Apex Inventor"] });
    expect(names(apex).indexOf("Zhonya's Hourglass")).toBeLessThan(names(apex).indexOf("Void Staff"));
    expect(names(apex).slice(0, 4)).toEqual(base.slice(0, 4)); // the core stays
    expect(rec(apex, "Zhonya's Hourglass")!.reasons).toContain("Apex Inventor: items with an active come back much faster");
    expect(rec(apex, "Zhonya's Hourglass")!.augment).toBe("Apex Inventor");

    // No Mana, No Problem: AP users only.
    const ahri = plan("Ahri", { augments: ["No Mana, No Problem"] });
    expect(rec(ahri, "Luden's Echo")!.reasons).toContain("No Mana, No Problem: the mana on this item becomes Ability Power");
    expect(plan("Jinx", { augments: ["No Mana, No Problem"] }).augments).toEqual([]);

    // Vulnerability / Forged By The Master: burn and item-damage items.
    const malph = plan("Malphite", { augments: ["Vulnerability", "Forged By The Master"] });
    expect(rec(malph, "Sunfire Aegis")!.reasons).toEqual(
      expect.arrayContaining(["Vulnerability: this item's burn can critically strike", "Forged By The Master: this item's damage is 45% stronger"]),
    );
    expect(rec(malph, "Thornmail")!.reasons).toContain("Forged By The Master: this item's damage is 45% stronger");
    expect(rec(malph, "Thornmail")!.reasons).not.toContain("Vulnerability: this item's burn can critically strike");

    // Ethereal Weapon: on-hit items.
    const jinx = plan("Jinx", { augments: ["Ethereal Weapon"] });
    expect(jinx.augments).toEqual([expect.objectContaining({ kind: "favour", augment: "Ethereal Weapon" })]);
  });

  it("Weapon of Destiny / King Me: a note on your first legendary item, no change to the items", () => {
    const p = plan("Ahri", { augments: ["Weapon of Destiny"] });
    expect(names(p)).toEqual(names(plan("Ahri")));
    expect(p.order[0].reasons).toContain("Weapon of Destiny: your first legendary item gains stats with every takedown");
    // With an item built, the note goes on that one.
    const built = plan("Ahri", { augments: ["Weapon of Destiny"], me: me("Ahri", ["Lich Bane"]) });
    expect(built.order[0].item.name).toBe("Lich Bane");
    expect(built.order[0].reasons).toContain("Weapon of Destiny: your first legendary item gains stats with every takedown");
  });
});

describe("Arena", () => {
  const arenaRaw = makeFixtureRaw();
  for (const it of Object.values(arenaRaw.items)) if (it.maps && it.maps["12"] !== false) it.maps = { ...it.maps, "30": it.name !== "Mercury's Treads" };
  arenaRaw.items["443090"] = {
    name: "Reaper's Toll",
    gold: { base: 2750, total: 2750, sell: 2750, purchasable: true },
    tags: ["Damage"],
    maps: { "11": false, "12": false, "30": true },
    image: { full: "443090.png" },
  };
  const ad = assembleStaticData(arenaRaw.version, arenaRaw.champions, arenaRaw.items, arenaRaw.runes, arenaRaw.spells);
  const jinx = findChampion(ad, "Jinx")!;
  const item = (n: string) => [...ad.items.values()].find((i) => i.name === n)!;
  const arenaMe = (items: string[]): PlayerState => ({ ...me("Jinx", []), champion: jinx, items: items.map((n) => ({ id: item(n).id, name: n })) });

  it("a Prismatic item you own takes a slot like any item you built", () => {
    const base = recommendBuild({ data: ad, champion: jinx, threat, mode: "arena", gold: 0 });
    const p = recommendBuild({ data: ad, champion: jinx, threat, mode: "arena", gold: 0, me: arenaMe(["Reaper's Toll", "Berserker's Greaves"]) });
    expect(p.order[0]).toMatchObject({ kind: "owned", owned: true });
    expect(p.order[0].item.name).toBe("Reaper's Toll");
    expect(p.order).toHaveLength(6);
    expect(p.order.map((r) => r.item.name).slice(2)).toEqual(base.order.filter((r) => r.kind !== "boots").map((r) => r.item.name).slice(0, 4));
    for (const r of p.order.slice(1)) expect(r.item.arena, r.item.name).toBe(true);
  });

  it("item augments use Arena's item pool", () => {
    const p = recommendBuild({ data: ad, champion: jinx, threat, mode: "arena", augments: ["Upgrade Infinity Edge", "Ethereal Weapon"] });
    expect(p.order.find((r) => r.item.name === "Infinity Edge")?.augment).toBe("Upgrade Infinity Edge");
    for (const r of p.order) expect(r.item.arena, r.item.name).toBe(true);
    expect(p.next?.goldUnknown).toBe(true);
  });
});

describe("translations", () => {
  it("every reason, hint and reward the build shows has Spanish and Portuguese text", () => {
    const p = recommendBuild({
      data,
      champion: findChampion(data, "Malphite")!,
      threat,
      mode: "aram",
      me: me("Malphite", ["Maw of Malmortius", "Plated Steelcaps"]),
      augments: Object.keys(AUGMENT_ITEMS),
    });
    const darius = plan("Darius", { me: me("Darius", ["Maw of Malmortius"]) });
    const texts = [
      ...p.order.flatMap((r) => r.reasons),
      ...p.augments.flatMap((a) => [a.text, a.hint, a.reward && a.kind === "quest" ? `${a.augment} quest: build it for ${a.reward}` : undefined]),
      ...darius.dropped.map((d) => d.reason),
    ].filter((x): x is string => !!x && !/^(First item|Core item|Strong late|Also answers|Default|Highest|Most built)/.test(x));
    expect(texts.length).toBeGreaterThan(10);
    try {
      for (const lang of ["es", "pt"] as const) {
        setLanguage(lang);
        for (const t of texts) expect(te(t), `${lang}: ${t}`).not.toBe(t);
      }
      setLanguage("es");
      expect(te("Steel Your Heart quest: build it for Heartsteel stacks ×3")).toBe("Misión de Steel Your Heart: cómpralo para obtener Cargas de Heartsteel ×3");
      expect(te("Icathia's Fall quest: build it for Void Immolation")).toBe("Misión de Icathia's Fall: cómpralo para obtener Void Immolation");
    } finally {
      setLanguage("en");
    }
  });
});
