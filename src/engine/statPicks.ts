// Stat picks: the "Stat Anvil" choice (Arena, and the same style of card choice in ARAM: Mayhem),
// where every card grants plain stats ("Attack Damage Shard: +35 Attack Damage", "Unbreakable
// Shard: +30 Armor, +30 Magic Resist", "Omnivamp +8%"). Stat options aren't in any public data,
// so this is a small curated catalog (English + Spanish + Portuguese names), an OCR matcher that
// reads the cards from the same screen scan as augments, and a per-champion scorer built on the
// same champion knowledge augments use (archetype, damage type, range, healing traits).
//
// Read-only: it only interprets OCR text of a passive screenshot.

import type { Archetype, Champion } from "./types";
import type { OcrLine } from "./ocrMatch";
import type { ThreatReport } from "./threat";
import { norm, similarity } from "./text";

export type StatId =
  | "omnivamp"
  | "lifesteal"
  | "ad"
  | "ap"
  | "as"
  | "crit"
  | "hp"
  | "armor"
  | "mr"
  | "haste"
  | "ms"
  | "lethality"
  | "mpen"
  | "apen"
  | "tenacity"
  | "hsp"
  | "adaptive"
  | "mana"
  | "hpregen";

export interface StatOption {
  id: StatId;
  /** English display name. */
  name: string;
  /** Names as the game writes them (en / es / pt), matched against OCR text. */
  aliases: string[];
}

export const STAT_OPTIONS: StatOption[] = [
  { id: "omnivamp", name: "Omnivamp", aliases: ["Omnivamp", "Omnivampirism", "Omnivampirismo"] },
  { id: "lifesteal", name: "Life Steal", aliases: ["Life Steal", "Lifesteal", "Robo de vida", "Roubo de Vida"] },
  { id: "ad", name: "Attack Damage", aliases: ["Attack Damage", "Daño de ataque", "Dano de Ataque"] },
  { id: "ap", name: "Ability Power", aliases: ["Ability Power", "Poder de habilidad", "Poder de Habilidade"] },
  { id: "as", name: "Attack Speed", aliases: ["Attack Speed", "Velocidad de ataque", "Velocidade de Ataque"] },
  {
    id: "crit",
    name: "Critical Strike Chance",
    aliases: [
      "Critical Strike Chance",
      "Critical Strike",
      "Crit Chance",
      "Crit",
      "Probabilidad de impacto crítico",
      "Probabilidad de crítico",
      "Impacto crítico",
      "Chance de Acerto Crítico",
      "Acerto Crítico",
    ],
  },
  { id: "hp", name: "Health", aliases: ["Health", "Max Health", "Bonus Health", "Vida", "Vida máxima"] },
  { id: "armor", name: "Armor", aliases: ["Armor", "Armour", "Armadura"] },
  { id: "mr", name: "Magic Resist", aliases: ["Magic Resist", "Magic Resistance", "Resistencia mágica", "Resistência Mágica"] },
  { id: "haste", name: "Ability Haste", aliases: ["Ability Haste", "Aceleración de habilidades", "Aceleración de habilidad", "Aceleração de Habilidade"] },
  { id: "ms", name: "Move Speed", aliases: ["Move Speed", "Movement Speed", "Velocidad de movimiento", "Velocidade de Movimento"] },
  { id: "lethality", name: "Lethality", aliases: ["Lethality", "Letalidad", "Letalidade"] },
  { id: "mpen", name: "Magic Penetration", aliases: ["Magic Penetration", "Magic Pen", "Penetración mágica", "Penetração Mágica"] },
  { id: "apen", name: "Armor Penetration", aliases: ["Armor Penetration", "Armor Pen", "Penetración de armadura", "Penetração de Armadura"] },
  { id: "tenacity", name: "Tenacity", aliases: ["Tenacity", "Tenacidad", "Tenacidade"] },
  {
    id: "hsp",
    name: "Heal and Shield Power",
    aliases: ["Heal and Shield Power", "Heal & Shield Power", "Poder de curación y escudo", "Poder de curaciones y escudos", "Poder de Cura e Escudo"],
  },
  { id: "adaptive", name: "Adaptive Force", aliases: ["Adaptive Force", "Fuerza adaptable", "Força Adaptativa"] },
  { id: "mana", name: "Mana", aliases: ["Mana", "Maná"] },
  { id: "hpregen", name: "Health Regen", aliases: ["Health Regen", "Health Regeneration", "Base Health Regen", "Regeneración de vida", "Regeneração de Vida"] },
];

const BY_ID = new Map(STAT_OPTIONS.map((s) => [s.id, s]));
export function statName(id: StatId): string {
  return BY_ID.get(id)?.name ?? id;
}

/** Named shards whose title doesn't say the stat (the value lines do, but OCR may miss them). */
const NAMED_SHARDS: Array<{ name: string; aliases: string[]; stats: StatId[] }> = [
  { name: "Unbreakable", aliases: ["Unbreakable", "Inquebrantable", "Inquebrável"], stats: ["armor", "mr"] },
];

// ------------------------------------------------------------------ OCR matching

type Entry = { key: string; alias: string; n: number; stats: StatId[]; name: string };
const ENTRIES: Entry[] = [
  ...STAT_OPTIONS.flatMap((s) => s.aliases.map((a) => ({ key: s.id, alias: norm(a), n: a.split(/\s+/).length, stats: [s.id], name: s.name }))),
  ...NAMED_SHARDS.flatMap((s) => s.aliases.map((a) => ({ key: `shard:${s.name}`, alias: norm(a), n: a.split(/\s+/).length, stats: s.stats, name: s.name }))),
];

/** Short names ("Mana", "Armor", "Crit", "Vida") must match exactly; longer ones allow an OCR slip. */
function required(alias: string): number {
  const len = alias.length;
  return len <= 6 ? 1 : len <= 9 ? 0.85 : 0.8;
}

interface TextMatch {
  entry: Entry;
  confidence: number;
  /** Share of the line the matched name covers (titles ~1, a phrase inside a sentence less). */
  cover: number;
}

/** "+@ 35 Attack Damage." → "Attack Damage"; "Omnivamp +8%" → "Omnivamp". */
function letters(text: string): string {
  return text
    .replace(/[+\-±]?\s*\d+(?:[.,]\d+)?\s*%?/g, " ")
    .replace(/[^\p{L}\s&']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Best catalog name in a piece of text (whole text or a sliding window of words). */
export function matchStatText(text: string): TextMatch | undefined {
  const clean = letters(text);
  const words = clean.split(" ").filter(Boolean);
  if (!words.length) return undefined;
  const total = Math.max(1, norm(clean).length);
  let best: TextMatch | undefined;
  for (const e of ENTRIES) {
    const windows = new Set<string>([clean]);
    for (let len = Math.max(1, e.n - 1); len <= e.n + 1; len++)
      for (let i = 0; i + len <= words.length; i++) windows.add(words.slice(i, i + len).join(" "));
    for (const w of windows) {
      const nw = norm(w);
      if (!nw || Math.abs(nw.length - e.alias.length) > 4) continue;
      const s = nw === e.alias ? 1 : similarity(nw, e.alias);
      if (s < required(e.alias)) continue;
      // Ties go to the longer name: "Health Regen" over "Health", "Armor Penetration" over "Armor".
      const cover = Math.min(1, e.alias.length / total);
      if (!best || s > best.confidence + 1e-9 || (Math.abs(s - best.confidence) <= 1e-9 && cover > best.cover)) best = { entry: e, confidence: s, cover };
    }
  }
  return best;
}

const SHARD_WORDS = ["shard", "fragmento"];
const LABEL_ANVIL = ["Stat Anvil", "Yunque de estadísticas", "Yunque de atributos", "Bigorna de Atributos", "Bigorna de Estatísticas"].map(norm);

/** The grey "Stat Anvil" label under each card title. */
function isAnvilLabel(text: string): boolean {
  const n = norm(letters(text));
  return n.length >= 6 && LABEL_ANVIL.some((l) => Math.abs(l.length - n.length) <= 3 && similarity(n, l) >= 0.8);
}

/** Title with its shard word removed ("Attack Damage Shard" → "Attack Damage"), or undefined. */
function shardTitle(text: string): string | undefined {
  const words = letters(text).split(" ").filter(Boolean);
  const i = words.findIndex((w) => SHARD_WORDS.some((s) => similarity(w, s) >= 0.8));
  if (i < 0) return undefined;
  const rest = [...words.slice(0, i), ...words.slice(i + 1)];
  // "Fragmento de daño de ataque": drop the joining preposition.
  if (i === 0 && rest.length && /^(de|da|do|del)$/i.test(rest[0])) rest.shift();
  return rest.join(" ");
}

export interface StatCard {
  /** Card title as read ("Unbreakable Shard"), or the stat name for title-only cards. */
  name: string;
  /** Stats the card grants (from its value lines when readable, else from its title). */
  stats: StatId[];
  /** Amounts read from the value lines (35 for "+35 Attack Damage"). */
  values?: Partial<Record<StatId, number>>;
  x: number; // horizontal center (0..1)
  y: number; // vertical center of the title (0..1)
  confidence: number;
}

export interface StatOffer {
  cards: StatCard[];
  /** A "Stat Anvil" label was read: certainly a stat offer. */
  anvil: boolean;
  /** How many card titles carry the shard word. */
  shards: number;
}

interface Read {
  line: OcrLine;
  x: number;
  y: number;
  kind: "title" | "value" | "anvil";
  shard: boolean;
  title?: string;
  match?: TextMatch;
  amount?: number;
}

function readLine(line: OcrLine): Read | undefined {
  const x = line.x + line.w / 2;
  const y = line.y + line.h / 2;
  if (isAnvilLabel(line.text)) return { line, x, y, kind: "anvil", shard: false };
  const title = shardTitle(line.text);
  if (title !== undefined) return { line, x, y, kind: "title", shard: true, title, match: title ? matchStatText(title) : undefined };
  const match = matchStatText(line.text);
  // Inside a long sentence a stat word is description text, not a card.
  if (!match || match.cover < 0.5) return undefined;
  const num = /(\d+(?:[.,]\d+)?)/.exec(line.text);
  return { line, x, y, kind: num ? "value" : "title", shard: false, match, ...(num ? { amount: Number(num[1].replace(",", ".")) } : {}) };
}

/** Lines within this horizontal distance (0..1 of the scanned band) belong to the same card. */
const COLUMN = 0.1;

/**
 * Read the stat cards of a scan: card titles ("<Stat> Shard", a named shard, or a bare stat name
 * as in Mayhem), the "Stat Anvil" label and the value lines under each title ("+35 Attack
 * Damage."). Returns the largest row of cards, left → right.
 */
export function matchStatCards(lines: OcrLine[]): StatOffer {
  const reads = lines.map(readLine).filter((r): r is Read => !!r);
  const anvil = reads.some((r) => r.kind === "anvil");
  // Columns: one per card, keyed by the x of its first line.
  const cols: Read[][] = [];
  for (const r of [...reads].sort((a, b) => a.y - b.y)) {
    const col = cols.find((c) => Math.abs(c[0].x - r.x) < COLUMN);
    if (col) col.push(r);
    else cols.push([r]);
  }
  const cards: StatCard[] = [];
  for (const col of cols) {
    const shardTitleRead = col.find((r) => r.kind === "title" && r.shard);
    // A bare stat title (Mayhem: "Omnivamp"/"Omnivamp +8%") when there's no "<X> Shard" title.
    const plain = col.filter((r) => r.match && !r.shard);
    const title = shardTitleRead ?? plain.find((r) => r.kind === "title") ?? (plain.length === 1 ? plain[0] : undefined);
    if (!title) continue;
    const values = col.filter((r) => r !== title && r.kind === "value" && r.match && r.y >= title.y - 0.02 && r.y <= title.y + 0.3);
    const fromValues = [...new Set(values.flatMap((v) => v.match!.entry.stats))];
    const fromTitle = title.match ? title.match.entry.stats : [];
    // Title-only Mayhem cards: "Omnivamp +8%" is both title and value.
    const stats = fromValues.length ? fromValues : fromTitle;
    if (!stats.length) continue;
    const amounts: Partial<Record<StatId, number>> = {};
    for (const v of values.length ? values : title.amount !== undefined ? [title] : [])
      if (v.amount !== undefined && v.match?.entry.stats.length === 1) amounts[v.match.entry.stats[0]] = v.amount;
    const name = shardTitleRead
      ? letters(shardTitleRead.line.text)
      : title.match!.entry.name;
    cards.push({
      name,
      stats,
      ...(Object.keys(amounts).length ? { values: amounts } : {}),
      x: title.x,
      y: title.y,
      confidence: title.match?.confidence ?? Math.max(0, ...values.map((v) => v.match!.confidence)),
    });
  }
  // Cards sit side by side: keep the largest group on one row, as for augments.
  const rows = cards.map((c) => cards.filter((o) => Math.abs(o.y - c.y) < 0.12));
  const row = rows.sort((a, b) => b.length - a.length)[0] ?? [];
  const picked = row.sort((a, b) => a.x - b.x).slice(0, 4);
  return { cards: picked, anvil, shards: reads.filter((r) => r.shard && picked.some((c) => Math.abs(c.x - r.x) < COLUMN)).length };
}

/**
 * Is this scan a stat offer rather than an augment offer? The "Stat Anvil" label or two shard
 * titles decide it; otherwise 2+ stat cards and more of them than augment names read.
 */
export function isStatOffer(offer: StatOffer, augmentMatches: number): boolean {
  if (offer.cards.length < 2) return false;
  if (offer.anvil || offer.shards >= 2) return true;
  return offer.cards.length > augmentMatches;
}

// ------------------------------------------------------------------ scoring

export interface StatContext {
  champion?: Champion;
  threat?: ThreatReport;
}

export interface StatScore {
  id: StatId;
  score: number; // 0..1
  grade: "S" | "A" | "B" | "C" | "D";
  reason: string;
}

export interface StatCardScore {
  card: StatCard;
  score: number; // 0..1
  grade: StatScore["grade"];
  reason: string;
}

type W = Partial<Record<StatId, number>>;
/** How much each archetype values each stat (0..1); missing = 0.15. */
const ARCH: Record<Archetype, W> = {
  mage_burst: { ap: 1, adaptive: 0.85, haste: 0.85, mpen: 0.8, mana: 0.45, hp: 0.4, ms: 0.35, omnivamp: 0.35, mr: 0.3, armor: 0.25, tenacity: 0.25 },
  mage_poke: { ap: 1, haste: 0.95, adaptive: 0.85, mpen: 0.7, mana: 0.55, ms: 0.4, hp: 0.35, omnivamp: 0.25, mr: 0.25, armor: 0.25 },
  mage_dps: { ap: 1, adaptive: 0.85, haste: 0.85, mpen: 0.7, omnivamp: 0.6, hp: 0.55, mana: 0.45, armor: 0.35, mr: 0.35, ms: 0.35 },
  ap_assassin: { ap: 1, adaptive: 0.85, mpen: 0.85, haste: 0.75, ms: 0.55, omnivamp: 0.5, hp: 0.35 },
  ap_bruiser: { ap: 0.95, omnivamp: 0.85, hp: 0.8, adaptive: 0.8, haste: 0.75, armor: 0.55, mr: 0.55, mpen: 0.55, tenacity: 0.5, ms: 0.35, hsp: 0.35, hpregen: 0.3 },
  ap_onhit: { as: 1, ap: 0.9, adaptive: 0.75, mpen: 0.6, omnivamp: 0.5, lifesteal: 0.45, hp: 0.4, ms: 0.4, haste: 0.35 },
  adc_crit: { crit: 1, ad: 0.95, as: 0.85, adaptive: 0.8, lifesteal: 0.7, apen: 0.6, ms: 0.5, omnivamp: 0.5, haste: 0.35, hp: 0.3, lethality: 0.25 },
  adc_onhit: { as: 1, ad: 0.75, lifesteal: 0.7, adaptive: 0.65, crit: 0.5, ms: 0.5, omnivamp: 0.5, apen: 0.45, hp: 0.35, haste: 0.25 },
  adc_caster: { ad: 1, haste: 0.9, adaptive: 0.85, lethality: 0.7, apen: 0.65, crit: 0.55, omnivamp: 0.55, as: 0.45, lifesteal: 0.45, ms: 0.45, mana: 0.35, hp: 0.3 },
  ad_assassin: { ad: 1, lethality: 0.95, adaptive: 0.9, apen: 0.8, haste: 0.75, ms: 0.6, omnivamp: 0.55, hp: 0.3, crit: 0.25 },
  bruiser: { ad: 0.9, omnivamp: 0.85, hp: 0.8, adaptive: 0.8, haste: 0.8, armor: 0.6, mr: 0.6, tenacity: 0.55, apen: 0.5, as: 0.45, lifesteal: 0.45, ms: 0.4, hpregen: 0.35, hsp: 0.3, lethality: 0.3 },
  tank: { hp: 1, armor: 0.85, mr: 0.85, haste: 0.75, tenacity: 0.65, ms: 0.5, hpregen: 0.45, adaptive: 0.3, omnivamp: 0.25, ap: 0.25, hsp: 0.2 },
  enchanter: { hsp: 1, haste: 0.9, ap: 0.6, adaptive: 0.55, ms: 0.55, mana: 0.55, hp: 0.45, armor: 0.35, mr: 0.35, tenacity: 0.3, hpregen: 0.25, omnivamp: 0.1 },
};
const DEFAULT_W = 0.15;
/** Generic value without a champion (all-rounders first). */
const NEUTRAL: W = { adaptive: 0.75, haste: 0.7, hp: 0.65, omnivamp: 0.6, ad: 0.55, ap: 0.55, as: 0.5, armor: 0.5, mr: 0.5, ms: 0.45 };

const AD_STATS: StatId[] = ["ad", "lethality", "apen", "crit", "lifesteal"];
const AP_STATS: StatId[] = ["ap", "mpen"];
const DAMAGE: StatId[] = ["ad", "ap", "as", "crit", "lethality", "mpen", "apen", "adaptive"];

function grade(score: number): StatScore["grade"] {
  if (score >= 0.85) return "S";
  if (score >= 0.7) return "A";
  if (score >= 0.5) return "B";
  if (score >= 0.3) return "C";
  return "D";
}

const GOOD_REASON: Record<StatId, string> = {
  omnivamp: "Heals off all your damage",
  lifesteal: "Heals off every auto attack",
  ad: "Core damage stat for your kit",
  ap: "Core damage stat – scales every ability",
  as: "More autos per second – your main damage",
  crit: "Crit carry – multiplies every auto",
  hp: "Frontline health – survive the dive",
  armor: "Durability for a frontliner",
  mr: "Durability for a frontliner",
  haste: "More spells cast per fight",
  ms: "Kiting and engage speed",
  lethality: "Burst through squishies",
  mpen: "Cuts through magic resist",
  apen: "Cuts through armor",
  tenacity: "Shorter crowd control while you dive",
  hsp: "Stronger heals and shields on your allies",
  adaptive: "Flexible damage for your build",
  mana: "Keeps your spell rotation going",
  hpregen: "Sustain between fights",
};

/** Value of one stat for the champion (and enemy team), with a short reason. */
export function scoreStat(id: StatId, ctx: StatContext): StatScore {
  const c = ctx.champion;
  if (!c) {
    const s = NEUTRAL[id] ?? 0.3;
    return { id, score: s, grade: grade(s), reason: s >= 0.6 ? "Good all-round stat" : "Situational stat" };
  }
  let s = ARCH[c.archetype]?.[id] ?? DEFAULT_W;
  let reason = "";
  const deals = c.archetype !== "tank" && c.archetype !== "enchanter";
  // Damage type: off-type damage stats are nearly worthless.
  if (c.damage === "ad" && AP_STATS.includes(id)) s *= 0.2;
  if (c.damage === "ap" && AD_STATS.includes(id) && c.archetype !== "ap_onhit") s *= 0.25;
  if (c.damage === "mixed" && (AP_STATS.includes(id) || AD_STATS.includes(id))) s = Math.min(s, 0.7);
  // Life steal only works on attacks.
  if (id === "lifesteal" && c.damage === "ap" && c.archetype !== "ap_onhit") s = Math.min(s, 0.1);
  // Drain champions (heavy self-healing): omnivamp and healing power feed their kit.
  const drain = c.traits.heal >= 2 && c.archetype !== "enchanter";
  if (drain && id === "omnivamp") {
    s += c.traits.heal >= 3 ? 0.2 : 0.1;
    reason = c.damage === "ap" ? "Drain mage – heals through fights" : "Drain bruiser – heals through fights";
  }
  if (drain && id === "hsp") {
    s = Math.max(s, 0.45);
    reason = "Amplifies your own healing";
  }
  if (id === "tenacity" && !c.ranged && (c.archetype === "bruiser" || c.archetype === "tank" || c.archetype === "ap_bruiser")) s += 0.05;
  if (id === "ms" && c.ranged && deals) s += 0.05;
  // Enemy damage: resists that match it are worth more.
  const t = ctx.threat;
  if (t && (id === "armor" || id === "mr")) {
    const share = id === "armor" ? t.adShare : t.apShare;
    if (share >= 0.65) {
      s += 0.15;
      reason = id === "armor" ? "Enemy team is mostly physical damage" : "Enemy team is mostly magic damage";
    } else if (share <= 0.3) s -= 0.1;
  }
  s = Math.max(0, Math.min(1, s));
  if (!reason) {
    if (s >= 0.6) reason = GOOD_REASON[id];
    else if (s < 0.3) reason = DAMAGE.includes(id) || id === "lifesteal" ? `Off-stat for ${c.name}` : `Little value for ${c.name}`;
    else reason = "Decent filler stat";
  }
  return { id, score: s, grade: grade(s), reason };
}

/** Every stat ranked for the champion, best first (the "Stat picks" priority list). */
export function rankStats(ctx: StatContext): StatScore[] {
  return STAT_OPTIONS.map((o) => scoreStat(o.id, ctx)).sort((a, b) => b.score - a.score);
}

/**
 * Score a card: a single-stat card is worth its stat; a two-stat card (Unbreakable: armor + MR)
 * spreads a slightly bigger budget over both stats, so it beats one of them alone only when the
 * champion wants both.
 */
export function scoreStatCard(card: StatCard, ctx: StatContext): StatCardScore {
  const parts = card.stats.map((id) => scoreStat(id, ctx)).sort((a, b) => b.score - a.score);
  if (!parts.length) return { card, score: 0, grade: "D", reason: "" };
  const avg = parts.reduce((a, p) => a + p.score, 0) / parts.length;
  const score = Math.max(0, Math.min(1, parts.length > 1 ? avg * 1.15 : avg));
  const reason = parts.length > 1 && parts.every((p) => p.score >= 0.6) && parts.every((p) => p.id === "armor" || p.id === "mr") ? "Both resists – tanky against any damage" : parts[0].reason;
  return { card, score, grade: grade(score), reason };
}

/** Cards of a stat offer, best first. */
export function rankStatCards(cards: StatCard[], ctx: StatContext): StatCardScore[] {
  return cards.map((c) => scoreStatCard(c, ctx)).sort((a, b) => b.score - a.score);
}
