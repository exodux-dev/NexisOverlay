import { describe, expect, it } from "vitest";
import { makeFixtureStaticData } from "../dev/fixture";
import type { OcrLine } from "./ocrMatch";
import { findChampion } from "./staticData";
import { isStatOffer, matchStatCards, matchStatText, rankStatCards, rankStats, scoreStat, type StatCard } from "./statPicks";

const data = makeFixtureStaticData();
const champ = (n: string) => findChampion(data, n)!;
/** An OCR line centred on (cx, cy). */
const line = (text: string, cx: number, cy: number, w = 0.2): OcrLine => ({ text, x: cx - w / 2, y: cy - 0.015, w, h: 0.03 });

// Modelled on a real Arena Stat Anvil screenshot: three cards, "<Name> Shard" titles at y≈0.46,
// the grey "Stat Anvil" label under each, value lines with an icon glyph OCR reads as junk.
const ANVIL: OcrLine[] = [
  line("Attack Damage Shard", 0.18, 0.46),
  line("Stat Anvil", 0.18, 0.5, 0.06),
  line("+@ 35 Attack Damage.", 0.18, 0.56, 0.13),
  line("Unbreakable Shard", 0.49, 0.46),
  line("Stat Anvil", 0.49, 0.5, 0.06),
  line("+O 30 Armor.", 0.49, 0.56, 0.08),
  line("+© 30 Magic Resist.", 0.49, 0.6, 0.11),
  line("Magic Resist Shard", 0.81, 0.46),
  line("Stat Anvil", 0.81, 0.5, 0.06),
  line("+@ 45 Magic Resist.", 0.81, 0.56, 0.11),
  line("BACK IN", 0.49, 0.87, 0.05),
  line("21", 0.49, 0.91, 0.03),
];

describe("stat catalog matching", () => {
  it("matches names in noisy OCR text, values and all", () => {
    expect(matchStatText("Omnivamp +8%")?.entry.key).toBe("omnivamp");
    expect(matchStatText("+8%Omnivamp")?.entry.key).toBe("omnivamp");
    expect(matchStatText("0mnivamp")?.entry.key).toBe("omnivamp"); // OCR slip on a long name
    expect(matchStatText("+@ 35 Attack Damage.")?.entry.key).toBe("ad");
    expect(matchStatText("Health Regen +5")?.entry.key).toBe("hpregen");
    expect(matchStatText("Health")?.entry.key).toBe("hp");
    expect(matchStatText("Armor Penetration")?.entry.key).toBe("apen");
    expect(matchStatText("Movement Speed 5%")?.entry.key).toBe("ms");
    expect(matchStatText("Critical Strike Chance +10%")?.entry.key).toBe("crit");
  });

  it("demands exact matches for short names", () => {
    expect(matchStatText("Mana")?.entry.key).toBe("mana");
    expect(matchStatText("Mama")).toBeUndefined();
    expect(matchStatText("Arrnor")).toBeUndefined();
    expect(matchStatText("Amor")).toBeUndefined();
    expect(matchStatText("Crib")).toBeUndefined();
  });

  it("knows Spanish and Portuguese names", () => {
    expect(matchStatText("Robo de vida")?.entry.key).toBe("lifesteal");
    expect(matchStatText("Velocidade de Ataque")?.entry.key).toBe("as");
    expect(matchStatText("Penetración mágica")?.entry.key).toBe("mpen");
    expect(matchStatText("Omnivampirismo")?.entry.key).toBe("omnivamp");
  });
});

describe("matchStatCards", () => {
  it("reads the Stat Anvil screen: titles, label and value lines", () => {
    const offer = matchStatCards(ANVIL);
    expect(offer.anvil).toBe(true);
    expect(offer.shards).toBe(3);
    expect(offer.cards.map((c) => c.name)).toEqual(["Attack Damage Shard", "Unbreakable Shard", "Magic Resist Shard"]);
    expect(offer.cards.map((c) => c.stats)).toEqual([["ad"], ["armor", "mr"], ["mr"]]);
    expect(offer.cards[1].values).toEqual({ armor: 30, mr: 30 });
    expect(isStatOffer(offer, 0)).toBe(true);
  });

  it("scores an unknown shard by its value lines", () => {
    const offer = matchStatCards([
      line("Glimmering Shard", 0.18, 0.46),
      line("+* 12 Ability Haste.", 0.18, 0.56, 0.12),
      line("Ability Power Shard", 0.49, 0.46),
      line("+* 50 Ability Power.", 0.49, 0.56, 0.12),
    ]);
    expect(offer.cards.map((c) => c.stats)).toEqual([["haste"], ["ap"]]);
    expect(offer.cards[0].name).toBe("Glimmering Shard");
  });

  it("falls back to the title when value lines are outside the scan", () => {
    const offer = matchStatCards([line("Unbreakable Shard", 0.2, 0.5), line("Omnivamp Shard", 0.5, 0.5), line("Health Shard", 0.8, 0.5)]);
    expect(offer.cards.map((c) => c.stats)).toEqual([["armor", "mr"], ["omnivamp"], ["hp"]]);
  });

  it("reads Mayhem-style cards: a bare stat name with its value on the same line", () => {
    const offer = matchStatCards([line("Omnivamp +8%", 0.2, 0.5), line("Attack Damage +15", 0.5, 0.5), line("Ability Haste", 0.8, 0.5), line("+10", 0.8, 0.55)]);
    expect(offer.cards.map((c) => c.stats)).toEqual([["omnivamp"], ["ad"], ["haste"]]);
    expect(offer.anvil).toBe(false);
    expect(isStatOffer(offer, 0)).toBe(true);
    expect(isStatOffer(offer, 3)).toBe(false); // augment names read just as well: not a stat offer
  });

  it("ignores stat words inside description sentences and stray text", () => {
    const offer = matchStatCards([
      line("Gain 20% Attack Speed and heal for a portion of damage dealt", 0.2, 0.6, 0.25),
      line("Mana", 0.5, 0.1, 0.05),
    ]);
    expect(offer.cards.length).toBeLessThan(2);
    expect(isStatOffer(offer, 0)).toBe(false);
  });
});

describe("stat scoring per champion", () => {
  const best = (name: string, cards: StatCard[]) => rankStatCards(cards, { champion: champ(name) })[0].card.name;

  it("drain bruisers and AP sustain mages want omnivamp; enchanters don't", () => {
    for (const n of ["Aatrox", "Vladimir"]) expect(rankStats({ champion: champ(n) })[0].id, n).toBe("omnivamp");
    expect(scoreStat("omnivamp", { champion: champ("Aatrox") }).reason).toBe("Drain bruiser – heals through fights");
    expect(scoreStat("omnivamp", { champion: champ("Vladimir") }).reason).toBe("Drain mage – heals through fights");
    const janna = rankStats({ champion: champ("Janna") });
    expect(janna[0].id).toBe("hsp");
    expect(janna.findIndex((s) => s.id === "omnivamp")).toBeGreaterThan(6);
  });

  it("ranks the Stat Anvil screenshot per champion", () => {
    const { cards } = matchStatCards(ANVIL);
    // A tank takes the resists; an AD bruiser takes the damage.
    expect(["Unbreakable Shard", "Magic Resist Shard"]).toContain(best("Malphite", cards));
    expect(best("Malphite", cards)).toBe("Unbreakable Shard");
    expect(best("Darius", cards)).toBe("Attack Damage Shard");
    // An AP mage gets nothing from attack damage.
    const ahri = rankStatCards(cards, { champion: champ("Ahri") });
    expect(ahri[ahri.length - 1].card.name).toBe("Attack Damage Shard");
  });

  it("off-type damage stats score low", () => {
    expect(scoreStat("ap", { champion: champ("Darius") }).score).toBeLessThan(0.3);
    expect(scoreStat("lifesteal", { champion: champ("Vladimir") }).score).toBeLessThan(0.2);
    expect(scoreStat("ad", { champion: champ("Ahri") }).reason).toBe("Off-stat for Ahri");
  });
});
