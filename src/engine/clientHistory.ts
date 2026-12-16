// Past games from the League client's own match history (read-only LCU:
// /lol-match-history/v1/products/lol/current-summoner/matches). The client lists your recent
// games with your champion, result, K/D/A, final items, CS, the patch and end-of-game stats
// (damage, gold, vision…), but not augments, the enemy team or a timeline. They're stored in History marked `source: "client"`.
import { patchOf, pickStats } from "./profile";
import type { Champion, MatchRecord } from "./types";

interface LcuParticipant {
  participantId?: number;
  championId?: number;
  stats?: Record<string, unknown>;
}
interface LcuIdentity {
  participantId?: number;
  player?: { accountId?: number; currentAccountId?: number; puuid?: string };
}
interface LcuGame {
  gameId?: number;
  gameCreation?: number;
  gameCreationDate?: string;
  gameDuration?: number;
  gameMode?: string;
  gameVersion?: string;
  participants?: LcuParticipant[];
  participantIdentities?: LcuIdentity[];
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The games in one LCU match-history response (`{ games: { games: [...] } }`). */
export function clientGames(raw: unknown): LcuGame[] {
  const g = (raw as { games?: { games?: unknown } } | null)?.games?.games;
  return Array.isArray(g) ? (g as LcuGame[]) : [];
}

/**
 * Your entry in a game. The current summoner's history normally lists only you; when a game lists
 * everyone, you're the participant whose identity matches the response's account (else unknown).
 */
function myParticipant(g: LcuGame, who: { accountId?: number; puuid?: string }): LcuParticipant | undefined {
  const ps = g.participants ?? [];
  if (ps.length <= 1) return ps[0];
  const me = (g.participantIdentities ?? []).find((i) => {
    const pl = i.player;
    if (!pl) return false;
    if (who.puuid && pl.puuid) return pl.puuid === who.puuid;
    return who.accountId !== undefined && (pl.accountId === who.accountId || pl.currentAccountId === who.accountId);
  });
  return me?.participantId !== undefined ? ps.find((p) => p.participantId === me.participantId) : undefined;
}

/** LCU games → History records. Games without a known champion or result, and remakes, are skipped. */
export function parseClientHistory(raw: unknown, championsByKey: Map<number, Champion>): MatchRecord[] {
  const out: MatchRecord[] = [];
  const who = (raw && typeof raw === "object" ? raw : {}) as { accountId?: number; puuid?: string };
  for (const g of clientGames(raw)) {
    const p = myParticipant(g, who);
    const champ = p?.championId ? championsByKey.get(p.championId) : undefined;
    const st = p?.stats;
    // Remakes (ended by the early vote) say nothing about the game.
    if (st?.gameEndedInEarlySurrender === true) continue;
    const created = g.gameCreation ? new Date(g.gameCreation) : g.gameCreationDate ? new Date(g.gameCreationDate) : undefined;
    if (!g.gameId || !champ || !st || typeof st.win !== "boolean" || !created || Number.isNaN(created.getTime())) continue;
    const items = [0, 1, 2, 3, 4, 5, 6].map((i) => n(st[`item${i}`])).filter((id) => id > 0);
    const cs = n(st.totalMinionsKilled) + n(st.neutralMinionsKilled);
    const patch = patchOf(g.gameVersion);
    const stats = pickStats(st);
    out.push({
      id: `lcu-${g.gameId}`,
      date: new Date(created.getTime() + n(g.gameDuration) * 1000).toISOString(),
      champion: champ.id,
      result: st.win ? "Win" : "Lose",
      kills: n(st.kills),
      deaths: n(st.deaths),
      assists: n(st.assists),
      durationSec: Math.round(n(g.gameDuration)),
      items,
      augments: [],
      enemies: [],
      gameMode: g.gameMode ?? "",
      source: "client",
      ...(cs > 0 ? { cs } : {}),
      ...(patch ? { patch } : {}),
      ...(stats ? { stats } : {}),
    });
  }
  return out;
}

/**
 * Up to `max` client games, newest first, fetched page by page (`fetchPage(beg, end)`, at most 20
 * per call). The next page starts after the games actually returned, so paging works whether the
 * client treats `end` as inclusive or not; it stops at an empty or clearly short page. If the client
 * stops answering part way (closed mid-import), the games already fetched are kept; an error on the
 * first page is thrown. A game listed twice (a new game shifted the pages) is kept once.
 */
export async function fetchClientGames(
  fetchPage: (beg: number, end: number) => Promise<unknown>,
  max: number,
  parse: (raw: unknown) => MatchRecord[],
): Promise<MatchRecord[]> {
  const out = new Map<string, MatchRecord>();
  let beg = 0;
  while (beg < max) {
    const end = Math.min(beg + 19, max - 1);
    let raw: unknown;
    try {
      raw = await fetchPage(beg, end);
    } catch (e) {
      if (beg === 0) throw e;
      break;
    }
    for (const r of parse(raw)) if (!out.has(r.id)) out.set(r.id, r);
    const got = clientGames(raw).length;
    if (got === 0 || got < end - beg) break;
    beg += got;
  }
  return [...out.values()];
}

/** The same game recorded twice (once live by Nexis, once from the client)? */
export function sameGame(a: MatchRecord, b: MatchRecord): boolean {
  return (
    a.champion === b.champion &&
    a.kills === b.kills &&
    a.deaths === b.deaths &&
    a.assists === b.assists &&
    Math.abs(Date.parse(a.date) - Date.parse(b.date)) < 15 * 60_000
  );
}
