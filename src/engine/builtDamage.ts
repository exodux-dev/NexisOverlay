// What a player is actually building: an AD Katarina or an AP Shaco deals the damage their items
// say, not what the champion usually does. Applied to other players' champions in the live game, so
// threats, counter items, boots and damage bars follow their real build.
import type { Champion, Item, PlayerItem } from "./types";

/** Rough gold value of one point of each offensive stat (so items compare by what they give). */
const GOLD_PER = { ad: 35, ap: 20, crit: 4000 };
/** Extra weight for pen items, whose lethality / magic pen isn't in Data Dragon's stats. */
const PEN_GOLD = 500;
/** Below this much offensive gold the items don't say anything yet (a component or two). */
export const MIN_OFFENSE_GOLD = 1200;
/** How clearly the items must lean one way to override the champion's usual damage. */
const CLEAR = 0.7;

/** Share of a player's offensive item stats that is physical (0..1) and how much there is (gold). */
export function itemDamageLean(items: PlayerItem[], itemData: Map<number, Item>): { ad: number; gold: number } {
  let ad = 0;
  let ap = 0;
  for (const p of items) {
    const it = itemData.get(p.id);
    if (!it) continue;
    const s = it.stats ?? {};
    ad += (s.FlatPhysicalDamageMod ?? 0) * GOLD_PER.ad + (s.FlatCritChanceMod ?? 0) * GOLD_PER.crit;
    ap += (s.FlatMagicDamageMod ?? 0) * GOLD_PER.ap;
    if (it.tags.includes("ArmorPenetration")) ad += PEN_GOLD;
    if (it.tags.includes("MagicPenetration")) ap += PEN_GOLD;
  }
  const gold = ad + ap;
  return { ad: gold ? ad / gold : 0.5, gold };
}

const FLIP: Partial<Record<Champion["archetype"], Champion["archetype"]>> = { ap_assassin: "ad_assassin", ad_assassin: "ap_assassin" };

/**
 * The champion as its items show it's being built: `damage` (and the assassin kind) switched when
 * the items clearly go the other way. The same object when nothing changes.
 */
export function asBuilt(champion: Champion | undefined, items: PlayerItem[], itemData: Map<number, Item> | undefined): Champion | undefined {
  if (!champion || !itemData || !items.length) return champion;
  const lean = itemDamageLean(items, itemData);
  if (lean.gold < MIN_OFFENSE_GOLD) return champion;
  const built: Champion["damage"] | undefined = lean.ad >= CLEAR ? "ad" : lean.ad <= 1 - CLEAR ? "ap" : undefined;
  if (!built || built === champion.damage) return champion;
  const flipped = FLIP[champion.archetype];
  const archetype = flipped && (built === "ad" ? flipped === "ad_assassin" : flipped === "ap_assassin") ? flipped : champion.archetype;
  return { ...champion, damage: built, archetype };
}
