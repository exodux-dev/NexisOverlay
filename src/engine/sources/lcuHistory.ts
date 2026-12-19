// Recent games of any player from the League client's own match history (read-only LCU:
// GET /lol-match-history/v1/products/lol/{puuid}/matches), the same list the client shows on a
// profile. Used for the scouting tags when OP.GG leaves the recent matches out.
//
// Shape (fetched by puuid): `{ puuid, games: { games: [game…] } }`, each game listing only that
// player: `participants: [{ championId, stats: {…}, timeline: { lane, role } }]` and
// `participantIdentities: [{ player: { puuid } }]`. With one participant per game there are no
// team totals, so no kill participation. Pure: no I/O.
import type { Champion } from "../types";
import type { PlayerProfile, RecentGame } from "./opggProfile";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Riot queue id (or, failing that, the game mode) → the OP.GG-style queue names scouting compares. */
export function lcuQueue(queueId?: number, gameMode?: string): string {
  switch (queueId) {
    case 420:
      return "SOLORANKED";
    case 440:
      return "FLEXRANKED";
    case 400:
    case 430:
    case 490:
      return "NORMAL";
    case 450:
    case 100:
      return "ARAM";
    case 720:
      return "ARAM_CLASH";
    case 2400:
      return "ARAM_MAYHEM";
    case 700:
      return "CLASH";
    case 1700:
    case 1710:
      return "ARENA";
    case 900:
    case 1010:
    case 1900:
      return "URF";
    case 1300:
      return "NEXUS_BLITZ";
  }
  switch ((gameMode ?? "").toUpperCase()) {
    case "ARAM":
      return "ARAM";
    case "KIWI":
      return "ARAM_MAYHEM";
    case "CHERRY":
      return "ARENA";
    case "URF":
      return "URF";
    case "CLASSIC":
      return "NORMAL";
    default:
      return gameMode ? gameMode.toUpperCase() : "UNKNOWN";
  }
}

/** Co-op vs AI / tutorial queues: bot games say little about how someone plays against people. */
const BOT_QUEUES = new Set([830, 840, 850, 870, 880, 890, 2000, 2010, 2020]);
/** Summoner's Rift queues (where a lane/role means something). */
const RIFT = new Set(["SOLORANKED", "FLEXRANKED", "NORMAL", "CLASH"]);

/** Legacy LCU timeline lane/role → TOP / JUNGLE / MID / ADC / SUPPORT (bottom without a clear role: unknown). */
export function lcuPosition(lane?: string, role?: string): string | undefined {
  const l = (lane ?? "").toUpperCase();
  const r = (role ?? "").toUpperCase();
  if (l === "TOP") return "TOP";
  if (l === "JUNGLE") return "JUNGLE";
  if (l === "MIDDLE" || l === "MID") return "MID";
  if (l === "BOTTOM" || l === "BOT") return r === "DUO_SUPPORT" ? "SUPPORT" : r === "DUO_CARRY" ? "ADC" : undefined;
  return undefined;
}

/** The player's entry in one game: the only participant, else the one whose identity has this puuid. */
function participantOf(g: Obj, puuid?: string): Obj | undefined {
  const ps = Array.isArray(g.participants) ? g.participants.filter(isObj) : [];
  if (ps.length === 1) return ps[0];
  if (!puuid) return undefined;
  const ids = Array.isArray(g.participantIdentities) ? g.participantIdentities.filter(isObj) : [];
  const me = ids.find((i) => isObj(i.player) && i.player.puuid === puuid);
  return me && me.participantId !== undefined ? ps.find((p) => p.participantId === me.participantId) : undefined;
}

/**
 * LCU match history → recent games, newest first. Custom and bot games are left out; remakes are
 * kept as "REMAKE" (the tags skip them). Games whose champion or result can't be read are skipped.
 */
export function parseLcuHistory(raw: unknown, championsByKey: Map<number, Champion>, puuid?: string): RecentGame[] {
  const root = isObj(raw) ? raw : {};
  const list = isObj(root.games) && Array.isArray(root.games.games) ? root.games.games : [];
  const who = puuid ?? str(root.puuid);
  const out: Array<{ g: RecentGame; t: number }> = [];
  for (const g of list) {
    if (!isObj(g)) continue;
    const queueId = num(g.queueId);
    if (str(g.gameType) === "CUSTOM_GAME" || str(g.gameType) === "TUTORIAL_GAME" || queueId === 0 || (queueId !== undefined && BOT_QUEUES.has(queueId))) continue;
    const p = participantOf(g, who);
    const st = p && isObj(p.stats) ? p.stats : undefined;
    const champId = num(p?.championId);
    if (!st || !champId || typeof st.win !== "boolean") continue;
    const champ = championsByKey.get(champId);
    const queue = lcuQueue(queueId, str(g.gameMode));
    const created = num(g.gameCreation) ?? (str(g.gameCreationDate) ? Date.parse(str(g.gameCreationDate)!) : NaN);
    const t = Number.isFinite(created) ? created : NaN;
    const duration = num(g.gameDuration);
    const cs = (num(st.totalMinionsKilled) ?? 0) + (num(st.neutralMinionsKilled) ?? 0);
    const tl = isObj(p!.timeline) ? p!.timeline : {};
    const position = RIFT.has(queue) ? lcuPosition(str(tl.lane), str(tl.role)) : undefined;
    const game: RecentGame = {
      result: st.gameEndedInEarlySurrender === true ? "REMAKE" : st.win ? "WIN" : "LOSE",
      champion: champ?.name ?? `Champion ${champId}`,
      championKey: champ?.id ?? String(champId),
      kills: num(st.kills) ?? 0,
      deaths: num(st.deaths) ?? 0,
      assists: num(st.assists) ?? 0,
      queue,
      ...(position ? { position } : {}),
      ...(cs > 0 ? { cs } : {}),
      ...(Number.isFinite(t) ? { playedAt: new Date(t).toISOString() } : {}),
      ...(typeof st.firstBloodKill === "boolean" ? { firstBlood: st.firstBloodKill } : {}),
      ...(typeof st.firstBloodAssist === "boolean" ? { firstBloodAssist: st.firstBloodAssist } : {}),
      ...(duration !== undefined && duration > 0 ? { durationSec: Math.round(duration > 20_000 ? duration / 1000 : duration) } : {}),
    };
    out.push({ g: game, t });
  }
  // Newest first (the client already sends them that way; sorting makes sure).
  return out
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => (Number.isNaN(a.t) || Number.isNaN(b.t) ? a.i - b.i : b.t - a.t))
    .map((x) => x.g);
}

/**
 * Fill a profile's recent games from the client's history. An OP.GG profile that already has
 * recent games is left as it is; one without gets the client's games; no OP.GG profile at all
 * gives a minimal one (rank and champion pool unknown) so the history tags still work.
 */
export function withLcuHistory(profile: PlayerProfile | undefined, riotId: string, games: RecentGame[]): PlayerProfile | undefined {
  if (profile?.recent.length || !games.length) return profile;
  const newest = games.find((g) => g.playedAt)?.playedAt;
  const known = profile?.latestGameAt;
  const latestGameAt = newest && known ? (Date.parse(known) > Date.parse(newest) ? known : newest) : (newest ?? known);
  const base: PlayerProfile = profile ?? { riotId, ranks: [], recent: [], topChampions: [], source: "lcu" };
  return { ...base, recent: games, recentSource: "lcu", ...(latestGameAt ? { latestGameAt } : {}) };
}
