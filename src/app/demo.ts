// Sample data for the demo stages (and screenshots): champ select, the loading screen, the game,
// augment / Stat Anvil offers, dying, the post-game summary. Items and champions are resolved by
// name against the loaded Data Dragon data so ids / icons always match the patch.
// Nothing here is saved anywhere: the store shows it while a demo stage is picked (see DemoKit).

import { patchOf } from "../engine/profile";
import { findChampion, findItem } from "../engine/staticData";
import type { PlayerProfile, RecentGame } from "../engine/sources/opggProfile";
import type { StatCard } from "../engine/statPicks";
import type { GameTimeline } from "../engine/timeline";
import type { GameSnapshot, MatchRecord, PlayerItem, PlayerState, StaticData } from "../engine/types";
import type { ChampSelectRaw, DemoKit, DemoPick, DemoStage } from "./store";

interface DemoPlayer {
  champ: string;
  /** Riot ID game name (the tag is always DEMO). */
  name: string;
  level: number;
  items: string[];
  kda: [number, number, number];
}

const TAG = "DEMO";
const ME: DemoPlayer = { champ: "Ahri", name: "You", level: 11, items: ["Luden's Echo", "Sorcerer's Shoes", "Fiendish Codex"], kda: [4, 2, 9] };

const ALLIES: DemoPlayer[] = [
  { champ: "Jinx", name: "Powder", level: 11, items: ["Infinity Edge", "Berserker's Greaves"], kda: [6, 3, 5] },
  { champ: "Leona", name: "Dawnbringer", level: 10, items: ["Locket of the Iron Solari", "Plated Steelcaps"], kda: [1, 4, 14] },
  { champ: "Darius", name: "Noxus Hand", level: 12, items: ["Stridebreaker", "Plated Steelcaps"], kda: [5, 4, 6] },
  { champ: "Lux", name: "LadyOfLight", level: 10, items: ["Luden's Echo", "Sorcerer's Shoes"], kda: [3, 3, 11] },
];

const ENEMIES: DemoPlayer[] = [
  { champ: "Soraka", name: "Starchild", level: 10, items: ["Moonstone Renewer", "Ionian Boots of Lucidity"], kda: [0, 3, 12] },
  { champ: "Aatrox", name: "Darkin Blade", level: 12, items: ["Sundered Sky", "Plated Steelcaps"], kda: [5, 4, 4] },
  { champ: "Vladimir", name: "Crimson Reaper", level: 11, items: ["Riftmaker", "Sorcerer's Shoes"], kda: [4, 3, 5] },
  { champ: "Zed", name: "Shadow Master", level: 11, items: ["Youmuu's Ghostblade", "Edge of Night"], kda: [6, 5, 2] },
  { champ: "Malphite", name: "Rock Solid", level: 11, items: ["Sunfire Aegis", "Thornmail"], kda: [1, 4, 8] },
];

const riotId = (p: DemoPlayer) => `${p.name}#${TAG}`;

function items(data: StaticData, names: string[]): PlayerItem[] {
  return names.flatMap((n) => {
    const it = findItem(data, n);
    return it ? [{ id: it.id, name: it.name }] : [];
  });
}

function player(data: StaticData, p: DemoPlayer, team: "ORDER" | "CHAOS", isMe: boolean, loading: boolean): PlayerState {
  const champion = findChampion(data, p.champ);
  return {
    championName: champion?.name ?? p.champ,
    champion,
    riotId: riotId(p),
    team,
    level: loading ? 1 : p.level,
    items: loading ? [] : items(data, p.items),
    kills: loading ? 0 : p.kda[0],
    deaths: loading ? 0 : p.kda[1],
    assists: loading ? 0 : p.kda[2],
    isMe,
  };
}

/** The sample game for a stage: the loading screen (everyone level 1, no items), dead, or mid-game. */
export function demoGame(data: StaticData, stage: DemoStage = "game"): GameSnapshot {
  const loading = stage === "loading";
  const me = player(data, ME, "ORDER", true, loading);
  const dead = stage === "dead";
  return {
    source: "demo",
    gameMode: "KIWI",
    gameTime: loading ? 0 : 742,
    gold: loading ? 1400 : dead ? 2350 : 1850,
    me: dead ? { ...me, dead: true, slot: 0 } : { ...me, slot: 0 },
    allies: ALLIES.map((p, i) => ({ ...player(data, p, "ORDER", false, loading), slot: i + 1 })),
    enemies: ENEMIES.map((p, i) => ({ ...player(data, p, "CHAOS", false, loading), slot: i })),
    ...(loading ? { loading: true } : {}),
    ...(dead ? { respawnIn: 14 } : {}),
  };
}

// ------------------------------------------------------------------ champ select

/** Your slot in the sample champ select: a champion hovered (pick intent) or locked in (DDragon ids). */
/**
 * Champ select as the League client reports it, with your slot as the demo controls set it:
 * picking (nothing hovered), hovering a champion (championPickIntent) or locked in (championId).
 */
function demoChampSelect(data: StaticData, pick: DemoPick = {}): ChampSelectRaw {
  const key = (name: string) => findChampion(data, name)?.key ?? 0;
  const keyOf = (id?: string) => (id ? (data.championsById.get(id)?.key ?? 0) : 0);
  const mate = (p: DemoPlayer, cellId: number, locked: boolean) => ({
    cellId,
    championId: locked ? key(p.champ) : 0,
    ...(locked ? {} : { championPickIntent: key(p.champ) }),
    assignedPosition: "",
    gameName: p.name,
    tagLine: TAG,
    nameVisibilityType: "VISIBLE",
  });
  const locked = keyOf(pick.locked);
  const me = { ...mate(ME, 0, false), championId: locked, championPickIntent: locked ? 0 : keyOf(pick.hover) };
  return {
    localPlayerCellId: 0,
    // Teammates: two locked in, two still hovering.
    myTeam: [me, mate(ALLIES[0], 1, true), mate(ALLIES[1], 2, true), mate(ALLIES[2], 3, false), mate(ALLIES[3], 4, false)],
    benchChampions: ["Ezreal", "Garen", "Sona"].map((n) => ({ championId: key(n) })),
    benchEnabled: true,
  };
}

// ------------------------------------------------------------------ OP.GG-like profiles

interface SampleProfile {
  p: DemoPlayer;
  level: number;
  rank: [tier: string, division: number, lp: number, wins: number, losses: number];
  /** Newest first: W / L per recent game. */
  form: string;
  /** Champions of the recent games (cycled). */
  champs: string[];
  kda: [number, number, number];
  op: number;
}

const PROFILES: SampleProfile[] = [
  { p: ME, level: 212, rank: ["Gold", 2, 44, 61, 55], form: "WLWWLWLWWL", champs: ["Ahri", "Lux", "Ahri", "Syndra"], kda: [8, 5, 18], op: 6.4 },
  { p: ALLIES[0], level: 341, rank: ["Platinum", 4, 12, 88, 70], form: "WWWWLWWLWW", champs: ["Jinx"], kda: [11, 5, 14], op: 7.6 },
  { p: ALLIES[1], level: 156, rank: ["Silver", 1, 78, 40, 44], form: "LLLLWLWLLW", champs: ["Leona", "Nautilus", "Thresh"], kda: [2, 9, 20], op: 4.2 },
  { p: ALLIES[2], level: 89, rank: ["Gold", 4, 5, 22, 9], form: "WWLWWWLWWW", champs: ["Garen", "Sett", "Mordekaiser"], kda: [9, 6, 8], op: 6.8 },
  { p: ALLIES[3], level: 420, rank: ["Gold", 3, 60, 70, 69], form: "WLWLWLWLWL", champs: ["Lux", "Morgana", "Lux", "Xerath"], kda: [6, 5, 21], op: 5.9 },
  { p: ENEMIES[0], level: 277, rank: ["Platinum", 2, 33, 95, 80], form: "WWWLWWLWLW", champs: ["Soraka"], kda: [1, 4, 26], op: 6.6 },
  { p: ENEMIES[1], level: 64, rank: ["Gold", 1, 90, 30, 12], form: "WWWWWLWWLW", champs: ["Aatrox", "Darius", "Aatrox"], kda: [10, 6, 7], op: 7.4 },
  { p: ENEMIES[2], level: 198, rank: ["Silver", 2, 20, 50, 66], form: "LLLWLLWLLL", champs: ["Swain", "Vladimir", "Swain"], kda: [5, 10, 9], op: 4.0 },
  { p: ENEMIES[3], level: 305, rank: ["Emerald", 4, 51, 120, 104], form: "LWWLWWLWLW", champs: ["Zed", "Talon", "Qiyana"], kda: [12, 8, 5], op: 6.1 },
  { p: ENEMIES[4], level: 131, rank: ["Gold", 3, 27, 48, 47], form: "WLLWWLWLWL", champs: ["Malphite", "Ornn", "Sion"], kda: [4, 6, 15], op: 5.5 },
];

const HOUR = 3_600_000;

function profile(data: StaticData, s: SampleProfile, now: number): PlayerProfile {
  const [tier, division, lp, wins, losses] = s.rank;
  const rank = { queue: "SOLORANKED", tier, division, lp, wins, losses, winRate: Math.round((wins / (wins + losses)) * 100) };
  const recent: RecentGame[] = [...s.form].map((r, i) => {
    const c = findChampion(data, s.champs[i % s.champs.length]);
    return {
      result: r === "W" ? "WIN" : "LOSE",
      champion: c?.name ?? s.champs[0],
      championKey: c?.id ?? s.champs[0],
      kills: s.kda[0] + ((i * 3) % 4) - 1,
      deaths: s.kda[1] + ((i * 5) % 3) - 1,
      assists: s.kda[2] + ((i * 7) % 5) - 2,
      queue: "ARAM",
      queueName: "ARAM",
      opScore: s.op,
      playedAt: new Date(now - (i + 1) * 2 * HOUR).toISOString(),
    };
  });
  const counts = new Map<string, { w: number; l: number }>();
  recent.forEach((g) => {
    const c = counts.get(g.champion) ?? { w: 0, l: 0 };
    if (g.result === "WIN") c.w += 3;
    else c.l += 3;
    counts.set(g.champion, c);
  });
  return {
    riotId: riotId(s.p),
    level: s.level,
    region: "na",
    rank,
    ranks: [rank],
    recent,
    topChampions: [...counts].map(([name, c]) => ({
      name,
      key: findChampion(data, name)?.id ?? name,
      wins: c.w,
      losses: c.l,
      winRate: Math.round((c.w / (c.w + c.l)) * 100),
    })),
    latestGameAt: recent[0]?.playedAt,
    source: "json",
  };
}

/** Sample OP.GG profiles of the ten players, keyed by Riot ID (never fetched). */
function demoProfiles(data: StaticData): Record<string, PlayerProfile> {
  const now = Date.now();
  return Object.fromEntries(PROFILES.map((s) => [riotId(s.p), profile(data, s, now)]));
}

// ------------------------------------------------------------------ offers

const OFFERED = ["Jeweled Gauntlet", "Infinite Recursion", "Draw Your Sword"];
const OWNED = ["Eureka"];

/** A Stat Anvil offer as the screen reader reports it (three shards across the screen). */
const STAT_CARDS: StatCard[] = [
  { name: "Attack Damage Shard", stats: ["ad"], values: { ad: 35 }, x: 0.18, y: 0.46, confidence: 1 },
  { name: "Ability Power Shard", stats: ["ap"], values: { ap: 50 }, x: 0.49, y: 0.46, confidence: 1 },
  { name: "Unbreakable Shard", stats: ["armor", "mr"], values: { armor: 30, mr: 30 }, x: 0.81, y: 0.46, confidence: 1 },
];

// ------------------------------------------------------------------ post-game

export const DEMO_RECORD_ID = "demo-postgame";

/** A finished game for the post-game summary (shown only, never added to History). */
function demoPostGame(data: StaticData): MatchRecord {
  const final = ["Luden's Echo", "Sorcerer's Shoes", "Shadowflame", "Rabadon's Deathcap", "Zhonya's Hourglass"];
  const ids = items(data, final).map((i) => i.id);
  const duration = 1124;
  const timeline: GameTimeline = { samples: [], items: [], levels: [] };
  for (let t = 30; t <= duration; t += 30) {
    const f = t / duration;
    timeline.samples.push({
      t,
      level: Math.min(18, 3 + Math.floor(f * 15)),
      cs: Math.round(f * 96),
      kills: Math.round(f * 9),
      deaths: Math.round(f * 3),
      assists: Math.round(f * 14),
      itemGold: Math.round(1400 + f * 12600),
      teamItemGold: Math.round(1400 + f * 11800),
      enemyItemGold: Math.round(1400 + f * 11000),
    });
  }
  ids.forEach((itemId, i) => timeline.items.push({ t: 180 + i * 200, itemId }));
  timeline.levels.push({ t: 250, level: 6 }, { t: 610, level: 11 }, { t: 980, level: 16 });
  return {
    id: DEMO_RECORD_ID,
    date: new Date().toISOString(),
    champion: findChampion(data, ME.champ)?.id ?? ME.champ,
    result: "Win",
    kills: 9,
    deaths: 3,
    assists: 14,
    durationSec: duration,
    items: ids,
    augments: [...OWNED, ...OFFERED.slice(0, 2)],
    enemies: ENEMIES.map((p) => findChampion(data, p.champ)?.id ?? p.champ),
    gameMode: "KIWI",
    teamKills: 30,
    ...(patchOf(data.version) ? { patch: patchOf(data.version) } : {}),
    timeline,
  };
}

/** Everything the demo stages show (registered with the store from main.tsx). */
export const demoKit: DemoKit = {
  game: demoGame,
  champSelect: demoChampSelect,
  profiles: demoProfiles,
  offered: OFFERED,
  owned: OWNED,
  statCards: STAT_CARDS,
  postGame: demoPostGame,
  recordId: DEMO_RECORD_ID,
};
