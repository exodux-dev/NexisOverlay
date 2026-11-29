// Loading-screen game plan: three short points for this game — your team's win condition, your
// first power spike, and the enemy threat to respect. Pre-game reference only (no real-time calls).
import { analyzeComp } from "./comp";
import type { GameModeKind } from "./mode";
import type { ThreatKey, ThreatReport } from "./threat";
import type { Champion } from "./types";

export interface GamePlanPoint {
  kind: "win" | "spike" | "watch";
  title: string;
  text: string;
  /** `text` as an English template with {placeholders} plus its values, for translation. */
  tpl: string;
  vars?: Record<string, string>;
}

// {who} = the champions behind the threat.
const WATCH: Record<ThreatKey, string> = {
  burst: "{who} can burst you down: keep your escape or defensive spell for them.",
  cc: "Lots of crowd control ({who}): stay behind your frontline; tenacity helps.",
  heal: "Heavy healing ({who}): get anti-heal early and focus short, decisive fights.",
  shield: "Big shields ({who}): burst through them or wait for them to drop.",
  tankiness: "Very tanky ({who}): penetration and %-health damage pay off.",
  crit: "Crit damage ({who}): armor and not getting caught alone keep you alive.",
  attackSpeed: "Fast attackers ({who}): attack-speed slows and armor blunt them.",
  poke: "Lots of poke ({who}): don't sit in range; sustain and engage beat it.",
};

const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

export function gamePlan(o: {
  champion?: Champion;
  allies: Champion[];
  enemies: Champion[];
  threat: ThreatReport;
  mode: GameModeKind;
  /** First core item and its cost, from the build plan. */
  firstItem?: { name: string; cost: number };
}): GamePlanPoint[] {
  const out: GamePlanPoint[] = [];
  if (o.allies.length && o.enemies.length && o.mode !== "arena") {
    const a = analyzeComp(o.allies, o.mode);
    const e = analyzeComp(o.enemies, o.mode);
    let text: string;
    if (a.curve.early - e.curve.early >= 0.08 && a.curve.late <= e.curve.late) text = "Your team is stronger early: group up and force fights before their carries finish items.";
    else if (a.curve.late - e.curve.late >= 0.08) text = "Your team scales better: avoid early coin-flips, farm up and fight after two or three items.";
    else if (a.scores.poke - e.scores.poke >= 0.2) text = "You have more poke: chip them down from range before committing to a fight.";
    else if (a.scores.engage - e.scores.engage >= 0.2) text = "You have more engage: look for picks and start fights on your terms.";
    else if (a.scores.frontline - e.scores.frontline >= 0.2) text = "You have the stronger frontline: fight head-on and let your tanks soak the damage.";
    else text = "Evenly matched comps: the team that groups and fights together will win; avoid getting caught alone.";
    out.push({ kind: "win", title: "Win condition", text, tpl: text });
  }
  if (o.firstItem) {
    const tpl = "{item} ({cost}g): fights get much easier once it's done.";
    const vars = { item: o.firstItem.name, cost: o.firstItem.cost.toLocaleString("en-US") };
    out.push({ kind: "spike", title: "First power spike", text: fill(tpl, vars), tpl, vars });
  }
  const top = [...o.threat.meters].sort((x, y) => y.value - x.value)[0];
  if (top && top.value >= 0.35) {
    const who = [...new Set(top.sources.map((x) => x.replace(/\s*\(.*\)\s*$/, "")))].slice(0, 2).join(", ") || "their team";
    const tpl = WATCH[top.key];
    out.push({ kind: "watch", title: "Watch out for", text: fill(tpl, { who }), tpl, vars: { who } });
  }
  return out;
}
