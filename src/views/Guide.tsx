// Champion guide: skill order, matchup coach, mechanics, combos and how-to-play notes.
// A pre-fight reference only — Nexis never prompts ability usage in real time (Riot third-party policy).

import { tf, t as tx } from "../i18n";
import { te } from "../i18nText";
import { Fragment, useEffect, useMemo, useState, type CSSProperties } from "react";
import { actions, useApp, useChampionSpells, useDerived, type Derived } from "../app/store";
import { ChampionPicker } from "../ui/ChampionPicker";
import { ChampionSearch } from "../ui/ChampionSearch";
import { FavStar } from "../ui/FavStar";
import type { ChampionGuide, CoachAdvice, SkillKey } from "../engine/guide";
import type { Archetype, Champion, ChampionSpell } from "../engine/types";
import { recentChampions, topPicks } from "../engine/home";
import { findChampion } from "../engine/staticData";
import { Card, Pill, Segmented, type Tone } from "../ui/controls";
import { ARCHETYPE_LABEL, gold } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { AbilityTip } from "../ui/GameTips";
import { ArenaPlacement } from "../ui/arenaText";
import { STACK_PLANS } from "../data/stackGoals";
import { APHELIOS_INFO, STANDARD_BURNS, pairNote, simulateBurns } from "../data/aphelios";
import type { ApheliosWeapon } from "../engine/live";
import type { GameModeKind } from "../engine/mode";
import "./guide.css";

// ------------------------------------------------------------------ guide helpers

type FightKind = keyof NonNullable<ChampionGuide["fights"]>;
type MechSection = NonNullable<ChampionGuide["mechanics"]>[number];
const FIGHTS: Array<{ id: FightKind; label: string }> = [
  { id: "teamfight", label: "Teamfight" },
  { id: "poke", label: "Poke" },
  { id: "dive", label: "Dive" },
  { id: "skirmish", label: "Skirmish" },
];

/** "A → B → C" (also tolerates "->"). */
const splitKeys = (keys: string) =>
  keys
    .split(/\s*(?:→|->)\s*/)
    .map((k) => k.trim())
    .filter(Boolean);

/** Sentence-split a short paragraph into scannable lines. */
const sentences = (t: string) =>
  t
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((x) => x.trim())
    .filter(Boolean);

// ------------------------------------------------------------------ generic archetype tips

const ARCHETYPE_TIPS: Record<Archetype, string[]> = {
  mage_burst: [
    "Hold your full combo for a priority target — burst is wasted on the frontline.",
    "ARAM is a narrow lane: land your longest-range spell first, then commit.",
    "Mana and cooldowns are your health bar; back off between rotations instead of trading autos.",
  ],
  mage_poke: [
    "Win the fight before it starts — chip HP from max range while the enemy walks up.",
    "Stand behind your frontline and never be the closest champion to the enemy team.",
    "Health relics swing poke wars; deny the enemy's by zoning with your spells.",
  ],
  mage_dps: [
    "You scale with fight length — stay alive in the middle of the brawl rather than all-in early.",
    "Position on the flank so your area damage hits multiple targets at once.",
    "Build at least one defensive item: your damage only counts while you're standing.",
  ],
  ap_assassin: [
    "Wait for the key crowd control to be used before diving the backline.",
    "Target the squishiest carry — enchanters and marksmen die to a single rotation.",
    "Plan the exit before you jump in; ARAM gives very little room to escape.",
  ],
  ap_bruiser: [
    "Engage when your sustain and damage-over-time can outlast their burst.",
    "Stick to the closest high-value target instead of chasing deep into their team.",
    "Your survivability ramps with items — play patient early, dominant late.",
  ],
  ap_onhit: [
    "Auto-attacks are your damage: stay in range of a target and keep attacking.",
    "Kite backwards while hitting divers — on-hit rewards uptime over burst.",
    "Pick fights after the enemy's engage cooldowns are down.",
  ],
  adc_crit: [
    "Hit the closest safe target — damage on the frontline still wins fights.",
    "Stay at max range and let your frontline absorb the first wave of crowd control.",
    "Your power spikes on each crit item; avoid coin-flip fights before them.",
  ],
  adc_onhit: [
    "Keep attacking whatever is in range — on-hit damage shreds tanks over time.",
    "Kite back while auto-attacking divers instead of running away.",
    "Peel for yourself with positioning; you have no burst to save you.",
  ],
  adc_caster: [
    "Weave spells between auto-attacks for maximum damage on every rotation.",
    "Poke with abilities in the downtime, then commit with your full kit.",
    "Spells give you range — use it to deal damage without stepping forward.",
  ],
  ad_assassin: [
    "Look for picks on isolated targets coming back from the fountain.",
    "Wait for the enemy's peel and crowd control before going in.",
    "Lethality falls off against tanks — end fights by deleting a carry.",
  ],
  bruiser: [
    "You're a front-to-back fighter: engage the closest target and keep sustaining.",
    "Don't go in first against heavy crowd control — follow your tank's engage.",
    "Healing reduction from the enemy is your biggest weakness — respect it.",
  ],
  tank: [
    "Start the fights: your engage creates the space your carries need.",
    "Peel for your backline when divers jump in — that matters more than chasing.",
    "Absorb the enemy's skillshots and crowd control so your carries don't have to.",
  ],
  enchanter: [
    "Your shields and heals win fights — stay close to your highest-damage ally.",
    "Hold crowd control for divers rather than using it to start fights.",
    "Ability haste and heal/shield power multiply your impact; avoid all-damage builds.",
  ],
};

// ------------------------------------------------------------------ Aphelios weapons

const WEAPONS = [
  { name: "Calibrum", kind: "Rifle", color: "#4ade80", light: "#15803d", role: "Long-range marks — poke and finish from afar." },
  { name: "Severum", kind: "Scythe pistol", color: "#f87171", light: "#b91c1c", role: "Lifesteal and rapid fire — survive dives." },
  { name: "Gravitum", kind: "Cannon", color: "#a78bfa", light: "#6d28d9", role: "Slows, then roots everything it marked." },
  { name: "Infernum", kind: "Flamethrower", color: "#60a5fa", light: "#1d4ed8", role: "Cone splash — your teamfight AoE." },
  { name: "Crescendum", kind: "Chakram", color: "#e5e7eb", light: "#475569", role: "Sentry turret and point-blank DPS." },
] as const;
type Weapon = (typeof WEAPONS)[number];

const WEAPON_RE = new RegExp(`\\b(${WEAPONS.map((w) => w.name).join("|")})\\b`, "g");
const weaponNamed = (name: string) => WEAPONS.find((w) => name.startsWith(w.name));

function weaponStyle(w: Weapon): CSSProperties {
  return { "--w": w.color, "--w-light": w.light } as CSSProperties;
}

/** Color Aphelios weapon names inside free text. */
function Rich({ text, weapons }: { text: string; weapons: boolean }) {
  if (!weapons) return <>{text}</>;
  return (
    <>
      {text.split(WEAPON_RE).map((p, i) => {
        const w = WEAPONS.find((x) => x.name === p);
        return w ? (
          <span key={i} className="gd-wname" style={weaponStyle(w)}>
            {p}
          </span>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        );
      })}
    </>
  );
}

/** The five weapons in rotation order, using the knowledge-base descriptions when present. */
function WeaponWheel({ section }: { section?: MechSection }) {
  return (
    <div className="gd-weapons">
      <div className="gd-wstrip">
        {WEAPONS.map((w, i) => {
          const kb = section?.items.find((it) => it.name.startsWith(w.name));
          return (
            <Fragment key={w.name}>
              {i > 0 && <Icon name="chevron" size={14} className="gd-warrow" />}
              <div className="gd-weapon" style={weaponStyle(w)}>
                <div className="gd-whead">
                  <span className="gd-wdot" />
                  <div className="gd-wtext">
                    <span className="gd-wtitle">{w.name}</span>
                    <span className="gd-wkind">{w.kind}</span>
                  </div>
                  <span className="gd-wnum">{i + 1}</span>
                </div>
                <p className="gd-wrole">{kb?.text ?? w.role}</p>
              </div>
            </Fragment>
          );
        })}
      </div>
      <div className="gd-wloop">
        <Icon name="swap" size={12} />
        Rotation loops back to Calibrum — the emptied main-hand goes to the back of the queue.
      </div>
    </div>
  );
}

function Pairings({ section }: { section: MechSection }) {
  return (
    <div className="gd-pairs">
      <div className="gd-sec-title">{section.title}</div>
      <ul>
        {section.items.map((it) => {
          const [pairs, ...rest] = it.text.split(/\s+-\s+/);
          return (
            <li key={it.name}>
              <span className="gd-pair-label">{it.name}</span>
              <span className="gd-pair-body">
                <span className="gd-pair-chips">
                  <Rich text={pairs} weapons />
                </span>
                {rest.length > 0 && <span className="gd-pair-text">{rest.join(" - ")}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ skill order

const KEYS: SkillKey[] = ["Q", "W", "E", "R"];
const SOURCE: Record<"stats" | "curated" | "generic", { label: string; tone: Tone; title: string }> = {
  stats: { label: "Data", tone: "teal", title: "Most common order in aggregated match data" },
  curated: { label: "Curated", tone: "gold", title: "Hand-curated order for this champion / build style" },
  generic: { label: "Generic", tone: "muted", title: "No curated order yet — a safe default" },
};

function SpellIcon({ spell, k, size = 40, rank }: { spell?: ChampionSpell; k: string; size?: number; rank?: number }) {
  return (
    <AbilityTip spell={spell} rank={rank}>
      <span className={`gd-spell ${k === "R" ? "gd-spell-r" : ""}`} tabIndex={spell ? 0 : undefined}>
        <GameIcon src={spell?.icon} name={spell?.name ?? k} size={size} />
        <span className="gd-spell-key">{k}</span>
      </span>
    </AbilityTip>
  );
}

function SkillOrder({ d, spells }: { d: Derived; spells: ChampionSpell[] }) {
  const plan = d.skillPlan;
  if (!plan) return null;
  const byKey = new Map(spells.map((s) => [s.key, s]));
  const src = SOURCE[plan.source];
  const live = d.mode === "live" || d.mode === "demo";
  const level = live ? d.game?.me.level ?? 0 : 0;
  const rankOf = (k: string) => (live ? d.game?.skills?.[k as SkillKey] : undefined);
  return (
    <Card
      title="Skill order"
      icon="spark"
      className="gd-skills"
      extra={
        <Pill tone={src.tone} title={tx(src.title)} dot>
          {tx(src.label)}
        </Pill>
      }
    >
      <div className="gd-skill-top">
        <div className="gd-abilities">
          {(["P", "Q", "W", "E", "R"] as const).map((k) => {
            const s = byKey.get(k);
            return (
              <div key={k} className="gd-ability">
                <SpellIcon spell={s} k={k} size={42} rank={k === "P" ? undefined : rankOf(k)} />
                <span className="gd-ability-name" title={s?.name}>
                  {s?.name ?? (k === "P" ? tx("Passive") : "—")}
                </span>
              </div>
            );
          })}
        </div>
        <div className="gd-max">
          <span className="eyebrow">{tx("Max order")}</span>
          <div className="gd-max-row">
            {plan.max.map((k, i) => (
              <Fragment key={k}>
                {i > 0 && <Icon name="chevron" size={14} className="gd-max-arrow" />}
                <span className={`gd-max-chip ${i === 0 ? "first" : ""}`}>
                  <SpellIcon spell={byKey.get(k)} k={k} size={30} rank={rankOf(k)} />
                  <span className="gd-max-key">{k}</span>
                </span>
              </Fragment>
            ))}
          </div>
        </div>
      </div>

      <div className="gd-grid-wrap">
        <div className="gd-grid" role="table" aria-label={tx("Ability level order")}>
          <div className="gd-row gd-row-head" role="row">
            <span className="gd-rowlabel" />
            {d.levelOrder.map((_, i) => (
              <span key={i} role="columnheader" className={`gd-lvl ${level === i + 1 ? "gd-now" : ""}`}>
                {i + 1}
              </span>
            ))}
          </div>
          {KEYS.map((k) => (
            <div key={k} className={`gd-row gd-row-${k}`} role="row">
              <AbilityTip spell={byKey.get(k)} rank={rankOf(k)} className="gd-rowlabel-tip">
                <span className="gd-rowlabel gt-focus" role="rowheader" tabIndex={byKey.get(k) ? 0 : undefined}>
                  <GameIcon src={byKey.get(k)?.icon} name={byKey.get(k)?.name ?? k} size={22} />
                  <b>{k}</b>
                </span>
              </AbilityTip>
              {d.levelOrder.map((pick, i) => {
                const on = pick === k;
                const cell = (
                  <span
                    key={i}
                    role="cell"
                    className={`gd-cell ${on ? "on" : ""} ${on && k === "R" ? "ult" : ""} ${level === i + 1 ? "gd-now" : ""} ${level && i + 1 < level ? "past" : ""}`}
                  >
                    {on ? k : ""}
                  </span>
                );
                // Level-up cells show the ability card too (rank = how many points it has by that level).
                const spell = on ? byKey.get(k) : undefined;
                if (!spell) return cell;
                const rankAt = d.levelOrder.slice(0, i + 1).filter((p) => p === k).length;
                return (
                  <AbilityTip key={i} spell={spell} rank={rankAt} className="gd-cell-tip">
                    {cell}
                  </AbilityTip>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="gd-skill-note">
        <Icon name="info" size={13} />
        <span>
          {(plan.note ? te(plan.note.replace(/\b(\d{4,})(?= games)/g, (n) => gold(Number(n)))) : undefined) ?? tf("Max {order} · ultimate at 6, 11 and 16.", { order: plan.max.join(" → ") })}
          {level > 0 && <span className="gd-now-note"> · {tf("You are level {n}", { n: level })}</span>}
        </span>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ matchup coach

const TONE_ICON: Record<CoachAdvice["tone"], "check" | "info" | "warning"> = { good: "check", info: "info", warn: "warning" };

function SwitchBtn({ d, a }: { d: Derived; a: CoachAdvice }) {
  if (!a.variantId || !d.baseChampion) return null;
  const target = d.variants.find((v) => v.id === a.variantId);
  if (!target) return null;
  if (d.variant?.id === a.variantId)
    return (
      <span className="gd-current">
        <Icon name="check" size={13} strokeWidth={3} /> {tx("Current build style")}
      </span>
    );
  return (
    <button type="button" className="btn btn-sm btn-primary" onClick={() => void actions.setBuildStyle(d.baseChampion!.id, a.variantId!)}>
      <Icon name="swap" size={13} />
      {tf("Switch to {style}", { style: target.label })}
    </button>
  );
}

function KaynForms({ d, a }: { d: Derived; a: CoachAdvice }) {
  const forms = [
    { id: "red", name: "Rhaast", sub: "Darkin · drain tank", cls: "red", vs: "Charges vs melee" },
    { id: "blue", name: "Shadow Assassin", sub: "Backline assassin", cls: "blue", vs: "Charges vs ranged" },
  ];
  return (
    <div className="gd-kayn">
      {forms.map((f, i) => {
        const rec = a.variantId === f.id;
        return (
          <Fragment key={f.id}>
            {i === 1 && <span className="gd-kayn-vs">VS</span>}
            <div className={`gd-kayn-form gd-kayn-${f.cls} ${rec ? "rec" : ""}`}>
              <div className="gd-kayn-head">
                <span className="gd-kayn-orb" />
                <div>
                  <div className="gd-kayn-name">{f.name}</div>
                  <div className="gd-kayn-sub">
                    {tx(f.sub)} · {tx(f.vs)}
                  </div>
                </div>
                {rec && <span className="gd-kayn-badge">{tx("Recommended")}</span>}
              </div>
              {rec ? <p className="gd-kayn-text">{te(a.text)}</p> : <p className="gd-kayn-text dim">{tx("Not favoured by this enemy team.")}</p>}
              {rec && <SwitchBtn d={d} a={a} />}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

function Coach({ d }: { d: Derived }) {
  const enemies = d.game?.enemies.length ?? 0;
  const isKayn = d.baseChampion?.id === "Kayn";
  const kaynAdvice = isKayn ? d.advice.find((a) => a.variantId === "red" || a.variantId === "blue") : undefined;
  const rest = d.advice.filter((a) => a !== kaynAdvice);
  return (
    <Card title="Matchup coach" icon="shield" extra={<span className="dim small">{enemies ? tf("vs {n} enemies", { n: enemies }) : tx("Add enemies to get matchup advice")}</span>}>
      {!d.advice.length ? (
        <div className="gd-calm">
          <Icon name="check" size={14} />
          {tx(enemies ? "Nothing in their composition changes your plan — play the standard game below." : "Pick the enemy team on the Build tab to see matchup-specific advice.")}
        </div>
      ) : (
        <>
          {kaynAdvice && <KaynForms d={d} a={kaynAdvice} />}
          {rest.length > 0 && (
            <div className="gd-advice">
              {rest.map((a, i) => (
                <div key={i} className={`gd-adv gd-adv-${a.tone}`}>
                  <span className="gd-adv-icon">
                    <Icon name={TONE_ICON[a.tone]} size={15} />
                  </span>
                  <div className="gd-adv-body">
                    <div className="gd-adv-title">{te(a.title)}</div>
                    <div className="gd-adv-text">
                      <Rich text={te(a.text)} weapons={d.baseChampion?.id === "Aphelios"} />
                    </div>
                    <SwitchBtn d={d} a={a} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ Aphelios burn order (reference)

function Gun({ w }: { w: ApheliosWeapon }) {
  return (
    <span className="gd-gun" style={{ color: APHELIOS_INFO[w].color }}>
      ● {w}
    </span>
  );
}

function ApheliosBurnOrder() {
  const steps = simulateBurns(STANDARD_BURNS);
  return (
    <Card title="Weapon burn order" icon="spark" extra={<span className="dim small">{tx("Standard opening rotation \u00b7 reference")}</span>}>
      <ol className="gd-burn">
        {steps.map((st, i) => (
          <li key={i} className="gd-burn-step">
            <div className="gd-burn-pair">
              <Gun w={st.main} /> <span className="dim">+</span> <Gun w={st.off} />
            </div>
            <div className="gd-burn-note">{st.note}</div>
            <div className="gd-burn-next small">
              {i < steps.length - 1 ? (
                <>
                  Burn <Gun w={st.burn} /> → <Gun w={st.queue[0]!} /> comes in
                </>
              ) : (
                <span className="dim">Then keep burning whichever gun the fight doesn't need; queue: {st.queue.join(" → ")}</span>
              )}
            </div>
          </li>
        ))}
      </ol>
      <p className="dim small no-margin">
        A gun that runs out goes to the back of the queue and the next one takes its place. The game shows your next gun under your ammo; the mini HUD shows your
        current main hand. Pairs that fight well: {pairNote("Crescendum", "Infernum").toLowerCase()} (Infernum + Crescendum).
      </p>
    </Card>
  );
}

// ------------------------------------------------------------------ stack goals (stacking champions)

const MODE_COL: Array<[GameModeKind, string]> = [
  ["sr", "Rift"],
  ["aram", "ARAM"],
  ["mayhem", "Mayhem"],
];

function StackGoals({ champ, mode }: { champ: string; mode: GameModeKind }) {
  const plan = STACK_PLANS[champ];
  if (!plan) return null;
  const cols = MODE_COL.filter(([m]) => plan.goals.some((g) => g.by[m] !== undefined));
  return (
    <Card title={`${tx("Stack goals")} · ${plan.name}`} icon="spark" extra={<span className="dim small">{tx("Rough pace to aim for")}</span>}>
      <table className="gd-stacks">
        <thead>
          <tr>
            <th>{tx("Stacks")}</th>
            <th>{tx("Unlocks")}</th>
            {cols.map(([m, label]) => (
              <th key={m} className={m === mode ? "is-cur" : ""}>
                {tf("By {mode}", { mode: tx(label) })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plan.goals.map((g) => (
            <tr key={g.stacks}>
              <td className="tnum gd-stack-n">{g.stacks}</td>
              <td>{g.unlock}</td>
              {cols.map(([m]) => (
                <td key={m} className={`tnum ${m === mode ? "is-cur" : ""}`}>
                  {g.by[m] !== undefined ? `~${g.by[m]}:00` : "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="dim small no-margin">{plan.tip} The in-game HUD shows the next goal for the game time — League doesn't share your stack count with apps, so it's a pace, not a counter.</p>
    </Card>
  );
}

// ------------------------------------------------------------------ mechanics, combos, how to play

/** Per-item accent for champions with two-sided systems (Kayn forms). */
function itemTone(champ: string, name: string): string {
  if (champ !== "Kayn") return "";
  if (/rhaast|\(red\)/i.test(name)) return "gd-mi-red";
  if (/shadow assassin|\(blue\)/i.test(name)) return "gd-mi-blue";
  return "";
}

function MechSectionView({ s, champ, weapons }: { s: MechSection; champ: string; weapons: boolean }) {
  return (
    <div className="gd-sec">
      <div className="gd-sec-title">{s.title}</div>
      <div className="gd-mech">
        {s.items.map((it) => (
          <div key={it.name} className={`gd-mech-item ${itemTone(champ, it.name)}`}>
            <div className="gd-mech-title">
              <Rich text={it.name} weapons={weapons} />
            </div>
            <p className="gd-mech-text">
              <Rich text={it.text} weapons={weapons} />
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Mechanics({ g, champ }: { g: ChampionGuide; champ: string }) {
  const sections = g.mechanics ?? [];
  const aphelios = champ === "Aphelios";
  if (!sections.length && !aphelios) return null;
  const weaponSec = aphelios ? sections.find((s) => /^weapons/i.test(s.title)) : undefined;
  const pairSec = aphelios ? sections.find((s) => /pairing/i.test(s.title)) : undefined;
  const others = sections.filter((s) => s !== weaponSec && s !== pairSec);
  return (
    <Card title="Champion mechanics" icon="spark" className="gd-mech-card">
      {aphelios && <WeaponWheel section={weaponSec} />}
      {pairSec && <Pairings section={pairSec} />}
      {others.map((s) => (
        <MechSectionView key={s.title} s={s} champ={champ} weapons={aphelios} />
      ))}
    </Card>
  );
}

function KeyChip({ k, byKey, weapons }: { k: string; byKey: Map<string, ChampionSpell>; weapons: boolean }) {
  const spell = /^([QWER])(?![a-z])\s*(.*)$/.exec(k);
  if (spell) {
    const key = spell[1];
    const s = byKey.get(key);
    const chip = (
      <span className={`gd-key gd-key-spell ${key === "R" ? "gd-key-r" : ""}`}>
        <GameIcon src={s?.icon} name={s?.name ?? key} size={20} />
        <b>{key}</b>
        {spell[2] && (
          <span className="gd-key-extra">
            <Rich text={spell[2]} weapons={weapons} />
          </span>
        )}
      </span>
    );
    return (
      <AbilityTip spell={s}>
        {s ? (
          <span className="gt-focus" tabIndex={0}>
            {chip}
          </span>
        ) : (
          chip
        )}
      </AbilityTip>
    );
  }
  const w = weapons ? weaponNamed(k) : undefined;
  if (w)
    return (
      <span className="gd-key gd-key-weapon" style={weaponStyle(w)}>
        <span className="gd-wdot sm" />
        {k}
      </span>
    );
  if (/^\(.*\)$/.test(k)) return <span className="gd-key gd-key-note">{k.slice(1, -1)}</span>;
  return <span className={`gd-key ${/^(aa|auto)/i.test(k) ? "gd-key-aa" : ""}`}>{k}</span>;
}

function Combos({ g, spells, champ }: { g: ChampionGuide; spells: ChampionSpell[]; champ: string }) {
  if (!g.combos.length) return null;
  const byKey = new Map<string, ChampionSpell>(spells.map((s) => [s.key, s]));
  const weapons = champ === "Aphelios";
  return (
    <Card title="Combos" icon="play" extra={<span className="dim small">{tx("Pre-game reference")}</span>}>
      <ul className="gd-combos">
        {g.combos.map((c) => (
          <li key={c.name} className="gd-combo">
            <div className="gd-combo-name">{c.name}</div>
            <div className="gd-combo-keys">
              {splitKeys(c.keys).map((k, i) => (
                <span key={i} className="gd-step">
                  {i > 0 && <Icon name="chevron" size={12} className="gd-combo-arrow" />}
                  <KeyChip k={k} byKey={byKey} weapons={weapons} />
                </span>
              ))}
            </div>
            {c.when && <div className="gd-combo-when">{c.when}</div>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

type PlayTab = "overview" | FightKind;

function HowToPlay({ g, archetype, weapons }: { g?: ChampionGuide; archetype: Archetype; weapons: boolean }) {
  const fights = FIGHTS.filter((f) => g?.fights?.[f.id]);
  const [tab, setTab] = useState<PlayTab>("overview");
  const active: PlayTab = tab === "overview" || fights.some((f) => f.id === tab) ? tab : "overview";
  const generic = !g?.tips.length;
  const lines = active === "overview" ? (generic ? ARCHETYPE_TIPS[archetype] : g!.tips) : sentences(g?.fights?.[active] ?? "");
  return (
    <Card
      title="How to play"
      icon="info"
      className="gd-play"
      extra={
        fights.length > 0 && (
          <Segmented<PlayTab>
            size="sm"
            label={tx("Situation")}
            value={active}
            onChange={setTab}
            options={[{ value: "overview", label: tx("Overview") }, ...fights.map((f) => ({ value: f.id as PlayTab, label: tx(f.label) }))]}
          />
        )
      }
    >
      {active === "overview" && g?.summary && (
        <p className="gd-summary">
          <Rich text={g.summary} weapons={weapons} />
        </p>
      )}
      {active === "overview" && generic && <div className="eyebrow">{tf("{style} fundamentals", { style: tx(ARCHETYPE_LABEL[archetype]) })}</div>}
      {active !== "overview" && <div className="eyebrow">{tf("{fight} plan", { fight: tx(FIGHTS.find((f) => f.id === active)?.label ?? "") })}</div>}
      <ol className="gd-tips">
        {lines.map((t, i) => (
          <li key={i}>
            <span className="gd-tip-n">{i + 1}</span>
            <span>
              <Rich text={t} weapons={weapons} />
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

// ------------------------------------------------------------------ view

/** Champion picker for the guide (outside a game; in a game the guide follows your champion). */
function GuidePicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const champions = useApp((s) => s.data?.champions ?? []);
  if (!open) return null;
  return (
    <ChampionPicker
      title={tx("Show the guide for…")}
      champions={champions}
      onPick={(c) => {
        actions.setExploreChampion(c.id);
        onClose();
      }}
      onClose={onClose}
    />
  );
}

/** Big champion search + "All champions" (same as the Build tab); the grid closes back to the search. */
function GuideSearch({ hint }: { hint?: string }) {
  const champions = useApp((s) => s.data?.champions ?? []);
  const base = useDerived().baseChampion;
  const [picking, setPicking] = useState(false);
  return (
    <div className="explore explore-v2 gd-search">
      <div className="explore-pick">
        <ChampionSearch champions={champions} current={base} onPick={(c) => actions.setExploreChampion(c.id)} label={tx("Search champions for a guide")} slashFocus />
        <button type="button" className="btn explore-all" onClick={() => setPicking(true)} title={tx("Browse every champion")}>
          <Icon name="grid" size={15} />
          {tx("All champions")}
        </button>
        {base && <FavStar id={base.id} name={base.name} size={18} className="explore-fav" />}
      </div>
      {hint && <p className="gd-search-hint dim">{hint}</p>}
      <GuidePicker open={picking} onClose={() => setPicking(false)} />
    </div>
  );
}

/** One labelled row of champion chips; a click opens that champion's guide (same as the search). */
function StartRow({ title, icon, champs }: { title: string; icon: "history" | "star" | "tiers"; champs: Champion[] }) {
  if (!champs.length) return null;
  return (
    <section className="gd-start-row" aria-label={title}>
      <h3 className="gd-start-title">
        <Icon name={icon} size={13} />
        {title}
      </h3>
      <div className="gd-start-chips">
        {champs.map((c) => (
          <button key={c.id} type="button" className="gd-start-chip" onClick={() => actions.setExploreChampion(c.id)} title={tf("{name} guide", { name: c.name })}>
            <GameIcon src={c.icon} name={c.name} size={28} />
            <span>{c.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Empty state under the search: recently played, favorites and this patch's top picks. */
function GuideStart({ d }: { d: Derived }) {
  const data = useApp((s) => s.data);
  const history = useApp((s) => s.history);
  const picks = useApp((s) => s.recentPicks);
  const favorites = useApp((s) => s.settings.favorites);
  const mode = d.gameMode;
  const rows = useApp((s) => s.tierLists[mode]?.rows);
  useEffect(() => {
    void actions.loadTierList(mode);
  }, [mode]);
  const { recent, favs, top } = useMemo(() => {
    if (!data) return { recent: [], favs: [], top: [] };
    const pick = (ids: string[]) => ids.map((id) => findChampion(data, id)).filter((c): c is Champion => !!c);
    const recent = pick(recentChampions(history, picks, { limit: 8, known: (id) => !!findChampion(data, id) }).map((r) => r.id));
    const seen = new Set(recent.map((c) => c.id));
    const favs = pick(favorites ?? []).filter((c) => !seen.has(c.id)).slice(0, 8);
    for (const c of favs) seen.add(c.id);
    const top = pick(topPicks(rows, 16, mode === "sr" ? "mid" : undefined).map((r) => r.championKey))
      .filter((c) => !seen.has(c.id))
      .slice(0, 8);
    return { recent, favs, top };
  }, [data, history, picks, favorites, rows, mode]);
  return (
    <div className="gd-start">
      <StartRow title={tx("Recently played")} icon="history" champs={recent} />
      <StartRow title={tx("Favorites")} icon="star" champs={favs} />
      <StartRow title={tx("Strong this patch")} icon="tiers" champs={top} />
      {!recent.length && !favs.length && !top.length && <p className="gd-start-empty dim">{tx("Pick a champion above to see its guide.")}</p>}
    </div>
  );
}

function Hero({ d }: { d: Derived }) {
  const base = d.baseChampion!;
  const v = d.variant;
  return (
    <div className="gd-hero">
      <GameIcon src={base.icon} name={base.name} size={48} className="gd-hero-icon" />
      <div className="gd-hero-text">
        <span className="eyebrow">{tx("Champion guide")}</span>
        <div className="gd-hero-name">
          {base.name}
          <span className="gd-hero-arch">{tx(ARCHETYPE_LABEL[(d.champion ?? base).archetype])}</span>
        </div>
        {d.gameMode === "arena" && <ArenaPlacement stats={d.championStats} className="gd-hero-arena small" />}
      </div>
      {v && d.variants.length > 1 && (
        <div className="gd-hero-style">
          <span className="eyebrow">{tx("Build style")}</span>
          <Segmented<string>
            size="sm"
            label={tx("Build style")}
            value={v.id}
            onChange={(id) => void actions.setBuildStyle(base.id, id)}
            options={d.variants.map((x) => ({ value: x.id, label: x.label, hint: x.blurb ?? ARCHETYPE_LABEL[x.archetype] }))}
          />
        </div>
      )}
    </div>
  );
}

export default function Guide() {
  const d = useDerived();
  const spells = useChampionSpells(d.baseChampion?.id);
  const base = d.baseChampion;

  if (!base) {
    return (
      <div className="view view-guide">
        <GuideSearch hint={tx("Skill order, combos and matchup tips for the champion you play.")} />
        <GuideStart d={d} />
      </div>
    );
  }

  const g = d.guide;
  const weapons = base.id === "Aphelios";
  const archetype = (d.champion ?? base).archetype;
  const showCoach = d.advice.length > 0 || (d.game?.enemies.length ?? 0) > 0;
  return (
    <div className="view view-guide">
      {d.mode === "explore" && <GuideSearch />}
      <Hero d={d} />
      <SkillOrder d={d} spells={spells} />
      {showCoach && <Coach d={d} />}
      <StackGoals champ={base.id} mode={d.gameMode} />
      {base.id === "Aphelios" && <ApheliosBurnOrder />}
      {g ? (
        <>
          <Mechanics g={g} champ={base.id} />
          <div className="gd-cols">
            <HowToPlay g={g} archetype={archetype} weapons={weapons} />
            <Combos g={g} spells={spells} champ={base.id} />
          </div>
        </>
      ) : (
        <>
          <div className="gd-nodata">
            <Icon name="info" size={14} />
            {tf("No detailed guide for {name} yet — showing {style} fundamentals.", { name: base.name, style: tx(ARCHETYPE_LABEL[archetype]).toLowerCase() })}
          </div>
          <HowToPlay archetype={archetype} weapons={false} />
        </>
      )}
      <p className="gd-foot">
        <Icon name="shield" size={12} />
        {tx("Reference guide — Nexis never gives real-time in-fight prompts (Riot third-party policy).")}
      </p>
    </div>
  );
}
