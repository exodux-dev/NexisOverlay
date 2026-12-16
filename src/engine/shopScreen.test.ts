import { describe, expect, it } from "vitest";
import { isShopScreen } from "./shopScreen";
import { isStatOffer, matchStatCards } from "./statPicks";
import type { OcrLine } from "./ocrMatch";

const line = (text: string, x: number, y: number): OcrLine => ({ text, x, y, w: 0.1, h: 0.03 });

// What the scan reads with the shop's Recommended tab open.
const SHOP: OcrLine[] = [
  line("RECOMMENDED", 0.18, 0.05),
  line("ALL ITEMS", 0.42, 0.05),
  line("ITEM SETS", 0.62, 0.05),
  line("SELECT AN ITEM TO BUILD", 0.18, 0.25),
  line("Ionian Boots of Lucidity", 0.18, 0.35),
  line("Liandry's Torment", 0.42, 0.36),
  line("Sorcerer's Shoes", 0.62, 0.36),
  line("Ability Haste", 0.18, 0.62),
  line("Anti-Tank", 0.42, 0.62),
  line("Magic Penetration", 0.62, 0.62),
  line("Good Against:", 0.42, 0.8),
];

describe("isShopScreen", () => {
  it("spots the shop by its labels", () => {
    expect(isShopScreen(SHOP)).toBe(true);
    expect(isShopScreen([line("Generally Good", 0.2, 0.5)])).toBe(true);
    expect(isShopScreen([line("TODOS LOS OBJETOS", 0.2, 0.1)])).toBe(true);
    expect(isShopScreen([line("Todos os itens", 0.2, 0.1)])).toBe(true);
  });
  it("ignores offer cards", () => {
    expect(isShopScreen([line("Attack Damage Shard", 0.2, 0.3), line("Stat Anvil", 0.2, 0.35), line("+35 Attack Damage.", 0.2, 0.45)])).toBe(false);
    expect(isShopScreen([line("Omnivamp", 0.2, 0.3), line("Ability Haste", 0.5, 0.3)])).toBe(false);
  });
  it("is why the shop's item tags don't count as a stat offer", () => {
    // Without the guard the tags read as bare stat cards.
    const tags = SHOP.filter((l) => l.y > 0.6 && l.y < 0.7);
    expect(isStatOffer(matchStatCards(tags), 0)).toBe(true);
    expect(isShopScreen(SHOP)).toBe(true);
  });
});
