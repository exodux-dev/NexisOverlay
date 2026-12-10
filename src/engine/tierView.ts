// Filtering / sorting for the Tiers tab (views/TierList.tsx). Pure: the view builds the entries
// (tier rows + champion names / classes + win-rate change since the previous patch's snapshot).

import { searchChampions } from "./championSearch";
import type { TierSnapshot } from "./movers";
import { norm } from "./text";
import { compareTierRows, type ChampionTierRow } from "./sources/tierlists";

export const TIER_CLASSES = ["Assassin", "Fighter", "Mage", "Marksman", "Support", "Tank"] as const;
export type TierClass = (typeof TIER_CLASSES)[number];

export interface TierEntry {
  row: ChampionTierRow;
  /** Display name. */
  name: string;
  /** Riot class tags (Data Dragon). */
  tags: string[];
  /** Win-rate change since the previous patch's snapshot (0..1 scale), when known. */
  wrDelta?: number;
}

export type TierSortKey = "tier" | "champion" | "win" | "delta" | "pick" | "ban" | "games";
export interface TierSort {
  key: TierSortKey;
  desc: boolean;
}

/** Tier / name sort ascending first (S → D, A → Z); numbers sort biggest first. */
export const defaultSortDesc = (key: TierSortKey) => key !== "tier" && key !== "champion";

/** Clicking a column: same column flips the direction, a new one starts at its natural direction. */
export const nextSort = (cur: TierSort, key: TierSortKey): TierSort => (cur.key === key ? { key, desc: !cur.desc } : { key, desc: defaultSortDesc(key) });

/** Search (forgiving champion search) and class tag filter. */
export function filterTierEntries<E extends TierEntry>(entries: E[], opts: { query?: string; tag?: TierClass | "all" }): E[] {
  let out = entries;
  if (opts.tag && opts.tag !== "all") {
    const tag = opts.tag;
    out = out.filter((e) => e.tags.includes(tag));
  }
  const q = opts.query ?? "";
  if (norm(q)) {
    const hit = new Set(searchChampions(q, out.map((e) => ({ id: e.row.championKey, name: e.name })), out.length).map((c) => c.id));
    out = out.filter((e) => hit.has(e.row.championKey));
  }
  return out;
}

function value(e: TierEntry, key: TierSortKey): number | string | undefined {
  switch (key) {
    case "champion":
      return e.name;
    case "win":
      return e.row.winRate;
    case "delta":
      return e.wrDelta;
    case "pick":
      return e.row.pickRate;
    case "ban":
      return e.row.banRate;
    case "games":
      return e.row.games;
    default:
      return undefined;
  }
}

/** Sorted copy. Missing values always go last; ties fall back to the tier list order. */
export function sortTierEntries<E extends TierEntry>(entries: E[], sort: TierSort): E[] {
  const dir = sort.desc ? -1 : 1;
  return [...entries].sort((a, b) => {
    if (sort.key === "tier") return dir * compareTierRows(a.row, b.row);
    const va = value(a, sort.key);
    const vb = value(b, sort.key);
    if (va === undefined || vb === undefined) return va === vb ? compareTierRows(a.row, b.row) : va === undefined ? 1 : -1;
    if (typeof va === "string" || typeof vb === "string") return dir * String(va).localeCompare(String(vb)) || compareTierRows(a.row, b.row);
    return dir * (va - vb) || compareTierRows(a.row, b.row);
  });
}

/** Win-rate change per champion / role (`id|pos`) between the previous snapshot and the current rows. */
export function winRateDeltas(prev: TierSnapshot | undefined, rows: ChampionTierRow[] | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!prev || !rows?.length) return out;
  const before = new Map(prev.rows.map((r) => [`${r.id}|${r.pos ?? ""}`, r.wr]));
  for (const r of rows) {
    const k = `${r.championKey}|${r.position ?? ""}`;
    const old = before.get(k);
    if (old !== undefined && !out.has(k)) out.set(k, Math.round((r.winRate - old) * 1e4) / 1e4);
  }
  return out;
}

/** Summoner's Rift roles a champion is listed in (most picked first). */
export function championRoles(rows: ChampionTierRow[] | undefined, championId: string): ChampionTierRow[] {
  return (rows ?? []).filter((r) => r.championKey === championId && r.position).sort((a, b) => (b.pickRate ?? 0) - (a.pickRate ?? 0));
}
