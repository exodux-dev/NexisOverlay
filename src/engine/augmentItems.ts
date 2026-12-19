// Item-related augments (ARAM: Mayhem / Arena) and what they change in the build, plus the
// "same unique passive" groups used to drop planned items made redundant by what you own.
//
// The table below is curated from the augment tooltips (src/data/augments.json): every augment that
// names an item, sets a quest that needs items, hands out an item / component, or changes which
// items are good. Item names resolve through Data Dragon (findItem): a name the current patch or
// map doesn't have is skipped, never an error. Augment names match case-insensitively.

import type { Family } from "../data/itemKb";
import { findItem } from "./staticData";
import { norm } from "./text";
import type { Champion, Item, StaticData } from "./types";

/** A predicate over Data Dragon items (tags / stats / recipe / effect text). */
export type ItemMatch = "active" | "mana" | "onhit" | "dot" | "itemDamage";

export type AugmentItemRule =
  /** QUEST: own `items` → `reward`. `grants`: handed out when you take the augment. */
  | { kind: "quest"; items: string[]; reward: string; grants?: string[]; allows?: GroupKey; hint?: string; rewardIsItem?: boolean }
  /** The augment improves one of these items (first one that fits the champion is pushed into the build). */
  | { kind: "upgrade"; items: string[] }
  /** Items matching `match` (or named in `items`) move up among the late slots; `apOnly`: AP users only. */
  | { kind: "favour"; match: ItemMatch; items?: string[]; reason: string; apOnly?: boolean }
  /** No change to which items: a note on your first legendary item. */
  | { kind: "note"; reason: string };

/** Items whose passive deals damage (Forged By The Master: +45% item damage). */
const ITEM_DAMAGE = [
  "Sunfire Aegis",
  "Hollow Radiance",
  "Liandry's Torment",
  "Blackfire Torch",
  "Luden's Echo",
  "Stormsurge",
  "Hextech Rocketbelt",
  "Malignance",
  "Profane Hydra",
  "Ravenous Hydra",
  "Titanic Hydra",
  "Stridebreaker",
  "Thornmail",
  "Kraken Slayer",
  "Statikk Shiv",
  "Lich Bane",
  "Trinity Force",
  "Iceborn Gauntlet",
  "Essence Reaver",
  "Dead Man's Plate",
  "Voltaic Cyclosword",
  "Hextech Gunblade",
  "Runaan's Hurricane",
  "Blade of the Ruined King",
  "Nashor's Tooth",
  "Wit's End",
  "Bloodsong",
];
/** Burn / damage-over-time items (Vulnerability: item and DoT effects can crit). */
const DOT_ITEMS = ["Liandry's Torment", "Blackfire Torch", "Sunfire Aegis", "Hollow Radiance", "Malignance", "Demonic Embrace", "Bloodletter's Curse"];

export const AUGMENT_ITEMS: Record<string, AugmentItemRule> = {
  // ---- quests that need items
  "Icathia's Fall": { kind: "quest", items: ["Sunfire Aegis", "Hollow Radiance"], reward: "Void Immolation", grants: ["Bami's Cinder"], allows: "immolate", rewardIsItem: true },
  "Ultra Hydra": {
    kind: "quest",
    items: ["Ravenous Hydra", "Profane Hydra", "Titanic Hydra"],
    reward: "Ultra Hydra",
    allows: "hydra",
    hint: "A free Tiamat after each Hydra",
    rewardIsItem: true,
  },
  "Wooglet's Witchcap": { kind: "quest", items: ["Rabadon's Deathcap", "Zhonya's Hourglass"], reward: "Wooglet's Witchcap", grants: ["Needlessly Large Rod"], rewardIsItem: true },
  "Steel Your Heart": { kind: "quest", items: ["Heartsteel"], reward: "Heartsteel stacks ×3", hint: "Reach 300 Heartsteel stacks" },
  // ---- item upgrades
  "Upgrade Infinity Edge": { kind: "upgrade", items: ["Infinity Edge"] },
  "Upgrade Stormsurge": { kind: "upgrade", items: ["Stormsurge"] },
  "Upgrade Sheen": { kind: "upgrade", items: ["Trinity Force", "Lich Bane", "Iceborn Gauntlet", "Essence Reaver", "Bloodsong"] },
  "Upgrade Ravenous Hydra": { kind: "upgrade", items: ["Ravenous Hydra"] },
  "Upgrade Sundered Sky": { kind: "upgrade", items: ["Sundered Sky"] },
  "Upgrade Immolate": { kind: "upgrade", items: ["Sunfire Aegis", "Hollow Radiance"] },
  "Upgrade Collector": { kind: "upgrade", items: ["The Collector"] },
  "Upgrade Death's Dance": { kind: "upgrade", items: ["Death's Dance"] },
  "Upgrade Zhonya's": { kind: "upgrade", items: ["Zhonya's Hourglass"] },
  "Upgrade Sword of Blossoming Dawn": { kind: "upgrade", items: ["Sword of Blossoming Dawn"] },
  // ---- augments that change which items are good
  "Apex Inventor": { kind: "favour", match: "active", reason: "Apex Inventor: items with an active come back much faster" },
  "Forged By The Master": { kind: "favour", match: "itemDamage", items: ITEM_DAMAGE, reason: "Forged By The Master: this item's damage is 45% stronger" },
  Vulnerability: { kind: "favour", match: "dot", items: DOT_ITEMS, reason: "Vulnerability: this item's burn can critically strike" },
  "No Mana, No Problem": { kind: "favour", match: "mana", apOnly: true, reason: "No Mana, No Problem: the mana on this item becomes Ability Power" },
  Overflow: { kind: "favour", match: "mana", reason: "Overflow: more max mana makes your abilities stronger" },
  "Mind to Matter": { kind: "favour", match: "mana", reason: "Mind to Matter: half of this item's mana becomes health" },
  "Ethereal Weapon": { kind: "favour", match: "onhit", reason: "Ethereal Weapon: your abilities apply this item's on-hit effect" },
  "Dual Wield": { kind: "favour", match: "onhit", reason: "Dual Wield: your extra bolt applies this item's on-hit effect" },
  // ---- notes (no change to which items)
  "Weapon of Destiny": { kind: "note", reason: "Weapon of Destiny: your first legendary item gains stats with every takedown" },
  "King Me": { kind: "note", reason: "King Me: take the enemy transport with a legendary item to upgrade it" },
};

const RULES_BY_NORM = new Map(Object.entries(AUGMENT_ITEMS).map(([name, rule]) => [norm(name), { name, rule }]));

/** The item rule for an augment name (case-insensitive), with the canonical name. */
export function augmentItemRule(name: string): { name: string; rule: AugmentItemRule } | undefined {
  return RULES_BY_NORM.get(norm(name));
}

// ------------------------------------------------------------------ item predicates

/** Does `item`'s recipe (recursively) include an item named `component`? */
export function builtFrom(data: StaticData, item: Item, component: string, depth = 0): boolean {
  if (depth > 6) return false;
  const key = norm(component);
  return item.from.some((id) => {
    const c = data.items.get(id);
    return !!c && (norm(c.name) === key || builtFrom(data, c, component, depth + 1));
  });
}

export function matchesItem(item: Item, match: ItemMatch, names: string[] = []): boolean {
  const key = norm(item.name);
  if (names.some((n) => norm(n) === key)) return true;
  switch (match) {
    case "active":
      return item.tags.includes("Active") || item.effects.some((e) => /^active\b/i.test(e.name));
    case "mana":
      return (item.stats.FlatMPPoolMod ?? 0) > 0 || item.tags.includes("Mana");
    case "onhit":
      return item.tags.includes("OnHit");
    case "dot":
      return item.effects.some((e) => /\bburn(s|ing)?\b/i.test(e.text));
    case "itemDamage":
      return false; // names only: too many passives mention damage without dealing it
  }
}

// ------------------------------------------------------------------ same-passive groups

export type GroupKey = "hydra" | "spellblade" | "immolate" | "lastWhisper" | "manaflow" | "blight" | "quicksilver" | "lifeline";

/** Riot's unique-passive name for the group (kept in English like item names). */
export const GROUP_LABEL: Record<GroupKey, string> = {
  hydra: "Hydra",
  spellblade: "Spellblade",
  immolate: "Immolate",
  lastWhisper: "Last Whisper",
  manaflow: "Manaflow",
  blight: "Blight",
  quicksilver: "Quicksilver",
  lifeline: "Lifeline",
};

// Groups read from the recipe: every completed item built from the component shares the passive.
const GROUP_COMPONENT: Array<[GroupKey, string]> = [
  ["hydra", "Tiamat"],
  ["spellblade", "Sheen"],
  ["immolate", "Bami's Cinder"],
  ["manaflow", "Tear of the Goddess"],
  ["blight", "Blighting Jewel"],
  ["quicksilver", "Quicksilver Sash"],
];
// Groups named item by item. Last Whisper is curated rather than read from the recipe: Serylda's
// Grudge is also built from Last Whisper, but its tooltip names no shared limit with Lord Dominik's
// Regards / Mortal Reminder, and blocking a build players do make is worse than allowing it.
const NAMED_GROUPS: Array<[GroupKey, string[]]> = [
  ["lifeline", ["Sterak's Gage", "Maw of Malmortius", "Immortal Shieldbow"]],
  ["lastWhisper", ["Lord Dominik's Regards", "Mortal Reminder"]],
];
const NAMED = new Map(NAMED_GROUPS.flatMap(([key, list]) => list.map((n) => [norm(n), key] as const)));

/** The unique-passive group a completed item belongs to (League sells you only one item of a group). */
export function itemGroup(data: StaticData, item: Item): GroupKey | undefined {
  const named = NAMED.get(norm(item.name));
  if (named) return named;
  for (const [key, comp] of GROUP_COMPONENT) if (builtFrom(data, item, comp)) return key;
  return undefined;
}

/**
 * Drop items that share a unique passive with an earlier one (or with `taken`), keeping the first.
 * Groups in `allows` (an augment wants several, e.g. Ultra Hydra) are never limited.
 */
export function uniqueByGroup(data: StaticData, items: readonly Item[], allows: ReadonlySet<GroupKey> = new Set(), taken: Iterable<GroupKey> = []): Item[] {
  const seen = new Set(taken);
  return items.filter((it) => {
    const g = itemGroup(data, it);
    if (!g || allows.has(g)) return true;
    if (seen.has(g)) return false;
    seen.add(g);
    return true;
  });
}

// ------------------------------------------------------------------ champion fit

const FAMILY_FIT: Record<Family, (it: Item) => boolean> = {
  ap: (it) => it.tags.includes("SpellDamage"),
  enchanter: (it) => it.tags.includes("SpellDamage") || it.tags.includes("ManaRegen"),
  adc: (it) => it.tags.includes("CriticalStrike") || (it.tags.includes("AttackSpeed") && it.tags.includes("Damage")),
  lethality: (it) => it.tags.includes("ArmorPenetration"),
  bruiser: (it) => it.tags.includes("Damage") && ["Health", "Armor", "LifeSteal", "AbilityHaste"].some((t) => it.tags.includes(t)),
  tank: (it) => (it.tags.includes("Health") || it.tags.includes("Armor") || it.tags.includes("SpellBlock")) && !it.tags.includes("Damage") && !it.tags.includes("SpellDamage"),
};

/** Is `item` something this champion would build (its family's item profile)? */
export function fitsFamily(item: Item, family: Family): boolean {
  return FAMILY_FIT[family](item);
}

// ------------------------------------------------------------------ resolved effects

export interface QuestRule {
  augment: string;
  items: Item[];
  /** Quest item names the current map / patch doesn't have (shown, never bought). */
  missing: string[];
  reward: string;
  rewardIsItem: boolean;
  hint?: string;
}

export interface ResolvedAugmentItems {
  quests: QuestRule[];
  grants: Array<{ augment: string; item: Item }>;
  upgrades: Array<{ augment: string; items: Item[] }>;
  favours: Array<{ augment: string; reason: string; test: (it: Item) => boolean }>;
  notes: Array<{ augment: string; reason: string }>;
  /** Groups an augment wants more than one item of (Ultra Hydra: three Hydras). */
  allows: Set<GroupKey>;
}

/** What your augments change in the build (unknown augments / items are skipped). */
export function resolveAugmentItems(data: StaticData, champion: Champion, augments: readonly string[] | undefined): ResolvedAugmentItems {
  const out: ResolvedAugmentItems = { quests: [], grants: [], upgrades: [], favours: [], notes: [], allows: new Set() };
  const seen = new Set<string>();
  const ap = champion.damage !== "ad";
  for (const raw of augments ?? []) {
    const hit = augmentItemRule(raw);
    if (!hit || seen.has(hit.name)) continue;
    seen.add(hit.name);
    const { name, rule } = hit;
    const resolve = (names: string[]) => names.map((n) => findItem(data, n)).filter((x): x is Item => !!x);
    switch (rule.kind) {
      case "quest": {
        const items: Item[] = [];
        const missing: string[] = [];
        for (const n of rule.items) {
          const it = findItem(data, n);
          if (it) items.push(it);
          else missing.push(n);
        }
        out.quests.push({ augment: name, items, missing, reward: rule.reward, rewardIsItem: !!rule.rewardIsItem, ...(rule.hint ? { hint: rule.hint } : {}) });
        for (const g of resolve(rule.grants ?? [])) out.grants.push({ augment: name, item: g });
        if (rule.allows) out.allows.add(rule.allows);
        break;
      }
      case "upgrade": {
        const items = resolve(rule.items);
        if (items.length) out.upgrades.push({ augment: name, items });
        break;
      }
      case "favour":
        if (rule.apOnly && !ap) break;
        out.favours.push({ augment: name, reason: rule.reason, test: (it) => matchesItem(it, rule.match, rule.items) });
        break;
      case "note":
        out.notes.push({ augment: name, reason: rule.reason });
        break;
    }
  }
  return out;
}

/** The build's view of an item augment, for the UI (quest progress, granted items, notes). */
export interface AugmentPlanNote {
  augment: string;
  kind: AugmentItemRule["kind"] | "grant";
  /** Quest: each item with whether you own it (`item` undefined = not on this map / patch). */
  quest?: Array<{ name: string; item?: Item; owned: boolean }>;
  reward?: string;
  /** Quest complete (the reward item is in your inventory). */
  done?: boolean;
  hint?: string;
  /** Granted item / upgraded item. */
  item?: Item;
  /** English reason (translated with te()). */
  text?: string;
}
