// Champ select pick options: how your champion compares with what you can still get — the ARAM /
// Mayhem bench and teammates' picks (trades), or on Summoner's Rift the strongest picks in your
// role. Shared by the pick helper (Build / Champ select tab) and the pick bar over the client.

import { opggPosition, type OpggPosition } from "./sources/opgg";
import { compareTierRows, findTierRow, rowsForPosition, type ChampionTierRow, type TierMode } from "./sources/tierlists";
import type { Champion } from "./types";

export type PickSource = "you" | "card" | "bench" | "team" | "pool";

export interface PickOption {
  champ?: Champion;
  id: string;
  name: string;
  source: PickSource;
  row?: ChampionTierRow;
  /** Win-rate difference vs your current pick (fraction), when both are known. Cards (no pick
   *  yet): vs the strongest card. */
  delta?: number;
  /** The strongest of the champion cards you're offered. */
  topCard?: boolean;
}

export type VerdictTone = "up" | "even" | "down" | "none";

/** Below this the difference is noise. */
export const EVEN = 0.004;
export const BIG = 0.01;

/** "+2.4%" / "−1.0%" (true minus sign). */
export const signedPct = (d: number) => `${d >= 0 ? "+" : "−"}${(Math.abs(d) * 100).toFixed(1)}%`;

export interface PickOptionsInput {
  mode: TierMode;
  me?: Champion;
  /** Your team's picks (may include you). */
  team: Champion[];
  /** ARAM bench. */
  bench: Champion[];
  /** Champions offered to you as cards (ARAM / Mayhem "Pick your champion"), before you choose. */
  offers?: Champion[];
  /** Tier list rows for `mode`; undefined while loading. */
  rows: ChampionTierRow[] | undefined;
  /** Assigned role from champ select (any spelling opggPosition understands). */
  myPosition?: string;
  /** Champion lookup by Data Dragon id (Summoner's Rift pool rows). */
  championsById?: Map<string, Champion>;
}

export interface PickOptions {
  /** Summoner's Rift role used for rows (undefined off the Rift). */
  pos?: OpggPosition;
  /** Your champion's tier row. */
  mine?: ChampionTierRow;
  /** Your champion is rarely played in your assigned role (its row is from another role). */
  offRole: boolean;
  /** ARAM / Mayhem / Arena: you + bench + teammates, best win rate first. Rift: top 5 for your role you can still pick. */
  options: PickOption[];
  /** The strongest option other than yours (bench first over close trades). */
  best?: PickOption;
  /** `best` when it's worth switching to. */
  upgrade?: PickOption;
}

export function pickOptions({ mode, me, team, bench, offers = [], rows, myPosition, championsById }: PickOptionsInput): PickOptions {
  const isSr = mode === "sr";
  const pos = isSr ? opggPosition(myPosition) : undefined;
  const mine = findTierRow(rows, me?.id, pos);
  const offRole = isSr && !!pos && !!mine && mine.position !== pos;

  const mk = (champ: Champion | undefined, id: string, source: PickSource, row = findTierRow(rows, id, pos)): PickOption => ({
    champ,
    id,
    name: champ?.name ?? id,
    source,
    row,
    delta: row && mine && source !== "you" ? row.winRate - mine.winRate : undefined,
  });
  const byWr = (a: PickOption, b: PickOption) =>
    (b.row ? 1 : 0) - (a.row ? 1 : 0) || (b.row && a.row ? b.row.winRate - a.row.winRate || compareTierRows(a.row, b.row) : a.name.localeCompare(b.name));

  let options: PickOption[];
  if (isSr) {
    const taken = new Set([...team.map((c) => c.id), me?.id]);
    options = rowsForPosition(rows ?? [], pos)
      .filter((r) => !taken.has(r.championKey))
      .sort(compareTierRows)
      .slice(0, 5)
      .map((r) => mk(championsById?.get(r.championKey), r.championKey, "pool", r));
  } else {
    const list: PickOption[] = [];
    const seen = new Set<string>();
    const add = (c: Champion, s: PickSource) => {
      if (seen.has(c.id)) return;
      seen.add(c.id);
      list.push(mk(c, c.id, s));
    };
    if (me) add(me, "you");
    // The cards only matter until you've chosen one (the other goes to the bench).
    if (!me) offers.forEach((c) => add(c, "card"));
    bench.forEach((c) => add(c, "bench"));
    team.forEach((c) => add(c, "team"));
    options = list.sort(byWr);
  }

  // Choosing between cards: rate each against the strongest one.
  const cards = options.filter((o) => o.source === "card" && o.row);
  const topCard = cards.length ? cards.reduce((a, b) => (b.row!.winRate > a.row!.winRate ? b : a)) : undefined;
  if (topCard) {
    for (const o of cards) {
      if (o === topCard) o.topCard = true;
      else o.delta = o.row!.winRate - topCard.row!.winRate;
    }
    return { pos, mine, offRole, options: [...cards, ...options.filter((o) => !cards.includes(o))], best: topCard, upgrade: topCard };
  }

  // Bench champions are free to take; trades need a teammate to agree, so they win only when clearly better.
  const score = (o: PickOption) => (o.row?.winRate ?? 0) - (o.source === "team" ? 0.003 : 0);
  const best = options.filter((o) => o.source !== "you" && o.row).sort((a, b) => score(b) - score(a))[0];
  const upgrade = best && (best.delta === undefined ? isSr : best.delta >= EVEN) ? best : undefined;
  return { pos, mine, offRole, options, best, upgrade };
}

/** Short English verdict for an option (translate with t()). */
export function pickVerdict(o: PickOption, arena = false): { text: string; tone: VerdictTone } {
  if (o.source === "you") return { text: "Your pick", tone: "none" };
  if (o.source === "card") {
    if (o.topCard) return { text: "Take this card", tone: "up" };
    if (o.delta === undefined) return { text: "No data", tone: "none" };
    return o.delta > -EVEN ? { text: "About even", tone: "even" } : { text: "Weaker card", tone: "down" };
  }
  if (o.delta === undefined) return { text: o.row ? "—" : "No data", tone: "none" };
  if (arena && o.source === "team") return { text: o.delta >= BIG ? "Stronger duo pick" : "Duo pick", tone: "none" };
  if (o.delta >= BIG) return { text: o.source === "team" ? "Ask to trade" : o.source === "bench" ? "Swap if you can" : "Stronger pick", tone: "up" };
  if (o.delta >= EVEN) return { text: "Slight upgrade", tone: "up" };
  if (o.delta > -EVEN) return { text: "About even", tone: "even" };
  return { text: "Keep yours", tone: "down" };
}
