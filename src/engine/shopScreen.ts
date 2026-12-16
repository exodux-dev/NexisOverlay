// The in-game shop shows text that the augment / Stat Anvil scan can mistake for an offer: the
// recommended items carry stat tags ("Ability Haste", "Magic Penetration") laid out like cards.
// When a scan reads the shop's own labels, it's the shop, not an offer.
import type { OcrLine } from "./ocrMatch";

/** Shop labels (English, Spanish, Portuguese), upper case with only letters and digits. */
const SHOP_LABELS = [
  "RECOMMENDED",
  "ALLITEMS",
  "ITEMSETS",
  "BUILDSINTO",
  "SELECTANITEMTOBUILD",
  "GOODAGAINST",
  "GENERALLYGOOD",
  "COMMONLYBUILT",
  "CLICKHERETOSEARCH",
  "ITEMUNAVAILABLE",
  "RECOMENDADO",
  "TODOSLOSOBJETOS",
  "CONJUNTOSDEOBJETOS",
  "SECONVIERTEEN",
  "BUENOCONTRA",
  "ELEGIDOSHABITUALMENTE",
  "TODOSOSITENS",
  "CONJUNTOSDEITENS",
  "CONSTROIPARA",
  "BOMCONTRA",
  "GERALMENTEBOM",
];

const squash = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** Whether the scanned text shows the shop (any one shop label is enough). */
export function isShopScreen(lines: OcrLine[]): boolean {
  return lines.some((l) => {
    const t = squash(l.text);
    return t.length >= 6 && SHOP_LABELS.some((label) => t.includes(label));
  });
}
