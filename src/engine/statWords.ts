// Stat words in augment descriptions ("Gain 30 Armor and 20 Ability Haste") split into runs, so the
// hover cards can colour each stat: Armor orange, Magic Resist blue, Ability Power purple, Attack
// Damage red-orange, Health / healing green, Ability Haste light blue, Move Speed white…

export type StatTone = "armor" | "mr" | "ap" | "ad" | "health" | "haste" | "ms" | "as" | "crit" | "shield" | "true" | "gold";

export interface StatRun {
  t: string;
  tone?: StatTone;
}

interface Rule {
  src: string;
  tone: StatTone;
  /** Short abbreviations (AP, AD, MR…) only count in capitals. */
  caps?: boolean;
}

// Longer phrases first: "Magic Penetration" before "Magic", "Attack Speed" before "Attack Damage".
const RULES: Rule[] = [
  { src: "armou?r penetration|armou?r pen|lethality", tone: "ad" },
  { src: "magic penetration|magic pen", tone: "ap" },
  { src: "magic resist(?:ance)?", tone: "mr" },
  { src: "bonus armou?r|armou?r", tone: "armor" },
  { src: "ability power|adaptive force", tone: "ap" },
  { src: "magic damage", tone: "ap" },
  { src: "attack damage|physical damage", tone: "ad" },
  { src: "true damage", tone: "true" },
  { src: "ability haste|summoner spell haste|haste|cooldown reduction", tone: "haste" },
  { src: "move(?:ment)? speed", tone: "ms" },
  { src: "attack speed", tone: "as" },
  { src: "critical strike (?:chance|damage)|critical strikes?|crit chance|crit damage", tone: "crit" },
  { src: "(?:max(?:imum)? |bonus |missing )?health|life ?steal|omnivamp|heal(?:ing|s|ed)?|regenerat(?:e|es|ion)", tone: "health" },
  { src: "shield(?:s|ing|ed)?", tone: "shield" },
  { src: "gold", tone: "gold" },
  { src: "AP", tone: "ap", caps: true },
  { src: "AD", tone: "ad", caps: true },
  { src: "MR", tone: "mr", caps: true },
  { src: "MS", tone: "ms", caps: true },
  { src: "HP", tone: "health", caps: true },
];

const RE = new RegExp(RULES.map((r) => `\\b(${r.src})\\b`).join("|"), "gi");

/** Split `text` into plain runs and stat-word runs (with their tone); joining every `t` gives `text` back. */
export function statRuns(text: string): StatRun[] {
  const out: StatRun[] = [];
  let last = 0;
  const push = (t: string, tone?: StatTone) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev && !prev.tone && !tone) prev.t += t;
    else out.push(tone ? { t, tone } : { t });
  };
  for (const m of text.matchAll(RE)) {
    const i = m.slice(1).findIndex((g) => g !== undefined);
    const rule = RULES[i];
    if (!rule || (rule.caps && m[0] !== rule.src)) continue;
    push(text.slice(last, m.index), undefined);
    push(m[0], rule.tone);
    last = m.index + m[0].length;
  }
  push(text.slice(last), undefined);
  return out;
}
