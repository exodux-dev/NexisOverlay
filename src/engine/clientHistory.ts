// Past games from the League client's own match history (read-only LCU:
// /lol-match-history/v1/products/lol/current-summoner/matches). The client lists your recent
// games with your champion, result, K/D/A, final items and CS, but not augments, the enemy team
// or a timeline. They're stored in History marked `source: "client"`.
import type { Champion, MatchRecord } from "./types";

interface LcuParticipant {
  participantId?: number;
  championId?: number;
  stats?: Record<string, unknown>;
}
interface LcuGame {
  gameId?: number;
  gameCreation?: number;
  gameCreationDate?: string;
  gameDuration?: number;
  gameMode?: string;
  participants?: LcuParticipant[];
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The games in one LCU match-history response (`{ games: { games: [...] } }`). */
export function clientGames(raw: unknown): LcuGame[] {
  const g = (raw as { games?: { games?: unknown } } | null)?.games?.games;
  return Array.isArray(g) ? (g as LcuGame[]) : [];
}

/** LCU games → History records. Games without a known champion or result are skipped. */
export function parseClientHistory(raw: unknown, championsByKey: Map<number, Champion>): MatchRecord[] {
  const out: MatchRecord[] = [];
  for (const g of clientGames(raw)) {
    // The current summoner's history lists only you as a participant.
    const p = g.participants?.[0];
    const champ = p?.championId ? championsByKey.get(p.championId) : undefined;
    const st = p?.stats;
    const created = g.gameCreation ? new Date(g.gameCreation) : g.gameCreationDate ? new Date(g.gameCreationDate) : undefined;
    if (!g.gameId || !champ || !st || typeof st.win !== "boolean" || !created || Number.isNaN(created.getTime())) continue;
    const items = [0, 1, 2, 3, 4, 5, 6].map((i) => n(st[`item${i}`])).filter((id) => id > 0);
    const cs = n(st.totalMinionsKilled) + n(st.neutralMinionsKilled);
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
    });
  }
  return out;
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
