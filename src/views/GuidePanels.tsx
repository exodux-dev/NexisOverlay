// Champion guide panels built from data the app already has: Riot's Data Dragon (title, lore,
// abilities, tips, ratings), the mode's tier list, the champion stats behind the Build / Augments
// tabs, the curated champion knowledge and your own match history. Every number names its source.

import { Fragment, useMemo, type ReactNode } from "react";
import { tf, t as tx } from "../i18n";
import { te } from "../i18nText";
import { MODE_LABEL, actions, useApp, type Derived } from "../app/store";
import { championRecord, type ChampionProfile, type CurvePhase } from "../engine/guideFacts";
import { historyForMode } from "../engine/mode";
import { findTierRow, type ChampionTierRow } from "../engine/sources/tierlists";
import { championSplash, type ChampionDetail } from "../engine/staticData";
import { abilityBody, parseRichText } from "../engine/tooltipText";
import type { ChampionSpell } from "../engine/types";
import { threatLevel } from "../engine/threat";
import { Card, Segmented } from "../ui/controls";
import { ARCHETYPE_LABEL, relativeDate } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { AbilityTip, AugmentTip, RichText } from "../ui/GameTips";
import { ItemIcon } from "../ui/ItemIcon";
import { Icon } from "../ui/icons";
import { ArenaPlacement, rateLabel } from "../ui/arenaText";
import { TIER_SOURCE, TierBadge, fmtPct, wrTone } from "./TierList";

/** Riot class tags as the UI shows them. */
export const CLASS_LABEL: Record<string, string> = { Assassin: "Assassin", Fighter: "Fighter", Mage: "Mage", Marksman: "Marksman", Support: "Support", Tank: "Tank" };
const DAMAGE_LABEL = { ad: "Physical damage", ap: "Magic damage", mixed: "Mixed damage" } as const;

/** The tier-list row for the guide's champion in the current mode (and SR role). */
export function useGuideTierRow(d: Derived): ChampionTierRow | undefined {
  const rows = useApp((s) => s.tierLists[d.gameMode]?.rows);
  return useMemo(() => findTierRow(rows, d.baseChampion?.id, d.gameMode === "sr" ? d.position : undefined), [rows, d.baseChampion?.id, d.gameMode, d.position]);
}

// ------------------------------------------------------------------ hero

function Dots({ value, max = 10, label }: { value: number; max?: number; label: string }) {
  const n = Math.round((value / max) * 5);
  return (
    <span className="gd-dots" role="img" aria-label={`${label}: ${value}/${max}`} title={`${label}: ${value}/${max} (Riot)`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < n ? "on" : ""} />
      ))}
    </span>
  );
}

function HeroStat({ label, value, tone = "", title }: { label: string; value: ReactNode; tone?: string; title?: string }) {
  return (
    <div className="gd-hstat" title={title}>
      <span className={`gd-hstat-v tnum ${tone}`}>{value}</span>
      <span className="gd-hstat-k">{label}</span>
    </div>
  );
}

/** Champion header: dimmed splash art, portrait, name + title, classes, difficulty, tier and rates for the mode. */
export function GuideHero({ d, detail, row }: { d: Derived; detail?: ChampionDetail; row?: ChampionTierRow }) {
  const base = d.baseChampion!;
  const champ = d.champion ?? base;
  const v = d.variant;
  const mode = d.gameMode;
  const src = TIER_SOURCE[mode];
  const stats = d.statsSource === "global" ? d.championStats : undefined;
  const rate = rateLabel(mode, "Win rate");
  const difficulty = detail?.info.difficulty;
  return (
    <header className="gd-hero" aria-label={tf("{name} guide", { name: base.name })}>
      <div className="gd-hero-art" aria-hidden="true">
        <img src={championSplash(base.id)} alt="" loading="lazy" decoding="async" onError={(e) => (e.currentTarget.style.display = "none")} />
      </div>
      <div className="gd-hero-main">
        <GameIcon src={base.icon} name={base.name} size={76} className="gd-hero-icon" />
        <div className="gd-hero-text">
          <span className="eyebrow">
            {tx("Champion guide")} · {tx(MODE_LABEL[mode])}
          </span>
          <h2 className="gd-hero-name">
            {base.name}
            {detail?.title && <span className="gd-hero-title">{detail.title}</span>}
          </h2>
          <div className="gd-hero-tags">
            {base.tags.map((t) => (
              <span key={t} className="gd-tag">
                {tx(CLASS_LABEL[t] ?? t)}
              </span>
            ))}
            <span className="gd-tag gd-tag-arch">{tx(ARCHETYPE_LABEL[champ.archetype])}</span>
            <span className="gd-tag gd-tag-dim">{tx(champ.ranged ? "Ranged" : "Melee")}</span>
            {difficulty !== undefined && (
              <span className="gd-tag gd-tag-dim gd-diff">
                {tx("Difficulty")} <Dots value={difficulty} label={tx("Difficulty")} />
              </span>
            )}
          </div>
          {detail?.blurb && <p className="gd-hero-blurb">{detail.blurb}</p>}
          {mode === "arena" && <ArenaPlacement stats={d.championStats} className="gd-hero-arena small" />}
        </div>
      </div>
      <div className="gd-hero-side">
        {row ? (
          <div className="gd-hero-stats" aria-label={tx("Tier list numbers")}>
            <div className="gd-hero-tier" title={tf("{source} tier for {mode}", { source: src.name, mode: tx(MODE_LABEL[mode]) })}>
              <TierBadge tier={row.tier} size="lg" />
              <span className="gd-hstat-k">{tx("Tier")}</span>
            </div>
            <HeroStat label={tx(rate)} value={fmtPct(row.winRate)} tone={wrTone(row.winRate)} />
            {row.pickRate !== undefined && <HeroStat label={tx("Pick rate")} value={fmtPct(row.pickRate)} />}
            {row.banRate !== undefined && <HeroStat label={tx("Ban rate")} value={fmtPct(row.banRate)} />}
          </div>
        ) : stats && stats.games > 0 ? (
          <div className="gd-hero-stats">
            <HeroStat label={tx(rate)} value={fmtPct(stats.wins / stats.games)} tone={wrTone(stats.wins / stats.games)} />
            <HeroStat label={tx("Games")} value={stats.games.toLocaleString("en-US")} />
          </div>
        ) : null}
        {(row || (stats && stats.games > 0)) && (
          <span className="gd-hero-src">{row ? `${src.name} · ${tx(src.note)}` : tf("Source: {source}", { source: d.statsProvider === "hexmayhem" ? "HexMayhem" : d.statsProvider === "opgg" ? "OP.GG" : "Riot" })}</span>
        )}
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
    </header>
  );
}

// ------------------------------------------------------------------ abilities

const KEY_NAME: Record<ChampionSpell["key"], string> = { P: "Passive", Q: "Q", W: "W", E: "E", R: "Ultimate" };

function AbilityRow({ s }: { s: ChampionSpell }) {
  const body = useMemo(() => (s.detail && s.key !== "P" ? abilityBody(s.detail, s.resource) : parseRichText(s.detail?.description ?? s.description)), [s]);
  return (
    <li className={`gd-abil gd-abil-${s.key}`}>
      <AbilityTip spell={s}>
        <span className={`gd-spell gd-abil-icon gt-focus ${s.key === "R" ? "gd-spell-r" : ""}`} tabIndex={0}>
          <GameIcon src={s.icon} name={s.name} size={46} />
          <span className="gd-spell-key">{s.key}</span>
        </span>
      </AbilityTip>
      <div className="gd-abil-body">
        <div className="gd-abil-head">
          <span className="gd-abil-name">{s.name}</span>
          <span className="gd-abil-kind">{tx(KEY_NAME[s.key] === s.key ? "Ability" : KEY_NAME[s.key])}</span>
        </div>
        {s.key !== "P" && (s.cooldown || s.cost || s.range) && (
          <div className="gd-abil-meta">
            {s.cooldown && (
              <span>
                <b>{tx("Cooldown")}</b> <span className="tnum">{s.cooldown}s</span>
              </span>
            )}
            <span>
              <b>{tx("Cost")}</b> <span className="tnum">{s.cost ?? tx("No cost")}</span>
            </span>
            {s.range && (
              <span>
                <b>{tx("Range")}</b> <span className="tnum">{s.range}</span>
              </span>
            )}
          </div>
        )}
        <p className="gd-abil-desc">{body.length ? <RichText segs={body} /> : s.description}</p>
      </div>
    </li>
  );
}

/** Passive + Q/W/E/R with full Data Dragon text, cooldowns, costs and ranges per rank. */
export function Abilities({ spells }: { spells: ChampionSpell[] }) {
  if (!spells.length) return null;
  return (
    <Card title="Abilities" icon="book" className="gd-abils-card" extra={<span className="dim small">{tx("Riot · Data Dragon")}</span>}>
      <ul className="gd-abils">
        {spells.map((s) => (
          <AbilityRow key={s.key} s={s} />
        ))}
      </ul>
    </Card>
  );
}

// ------------------------------------------------------------------ at a glance

function Bar({ value, max, label, note }: { value: number; max: number; label: string; note?: string }) {
  return (
    <div className="gd-bar" title={note}>
      <span className="gd-bar-k">{label}</span>
      <span className="gd-bar-track">
        <span className="gd-bar-fill" style={{ width: `${Math.max(0, Math.min(1, value / max)) * 100}%` }} />
      </span>
    </div>
  );
}

const AXES: Array<[keyof ChampionProfile["axes"], string]> = [
  ["frontline", "Frontline"],
  ["engage", "Engage"],
  ["peel", "Peel"],
  ["cc", "Crowd control"],
  ["poke", "Poke"],
  ["sustain", "Sustain"],
  ["waveclear", "Waveclear"],
];

/** Classes, damage, resource, Riot's ratings and what the champion brings to a team. */
export function AtAGlance({ d, detail, profile }: { d: Derived; detail?: ChampionDetail; profile: ChampionProfile }) {
  const champ = d.champion ?? d.baseChampion!;
  const info = detail?.info;
  const ratings: Array<[string, number | undefined]> = [
    ["Attack", info?.attack],
    ["Defense", info?.defense],
    ["Magic", info?.magic],
    ["Difficulty", info?.difficulty],
  ];
  const axes = AXES.filter(([k]) => d.gameMode !== "arena" || k !== "waveclear");
  return (
    <Card title="At a glance" icon="info" className="gd-glance">
      <dl className="gd-facts">
        <dt>{tx("Class")}</dt>
        <dd>{champ.tags.map((t) => tx(CLASS_LABEL[t] ?? t)).join(" · ") || "—"}</dd>
        <dt>{tx("Style")}</dt>
        <dd>{tx(ARCHETYPE_LABEL[champ.archetype])}</dd>
        <dt>{tx("Damage")}</dt>
        <dd>{tx(DAMAGE_LABEL[champ.damage])}</dd>
        <dt>{tx("Range")}</dt>
        <dd>{tx(champ.ranged ? "Ranged" : "Melee")}</dd>
        {detail?.resource && (
          <>
            <dt>{tx("Resource")}</dt>
            <dd>{tx(detail.resource)}</dd>
          </>
        )}
      </dl>
      {ratings.some(([, v]) => v !== undefined) && (
        <div className="gd-glance-sec">
          <div className="gd-mini-title">
            {tx("Riot ratings")} <span className="dim">· 0–10</span>
          </div>
          {ratings.map(([k, v]) => (v === undefined ? null : <Bar key={k} label={tx(k)} value={v} max={10} note={`${v}/10`} />))}
        </div>
      )}
      <div className="gd-glance-sec">
        <div className="gd-mini-title">
          {tx("Brings to a team")} <span className="dim">· {tx("Nexis knowledge base")}</span>
        </div>
        {axes.map(([k, label]) => (
          <Bar key={k} label={tx(label)} value={profile.axes[k]} max={3} />
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ strengths, weaknesses, power curve

const PHASES: Array<[CurvePhase, string]> = [
  ["early", "Early"],
  ["mid", "Mid"],
  ["late", "Late"],
];
const PEAK_TEXT: Record<CurvePhase, string> = {
  early: "Strongest early: force fights before the enemy's items come online.",
  mid: "Strongest in the mid game: group and fight around your first items.",
  late: "Strongest late: play safe early and scale into full items.",
};

/** Strengths / weaknesses columns, the power curve and the spikes the build and skill order give. */
export function Profile({ d, profile }: { d: Derived; profile: ChampionProfile }) {
  const core = (d.plan?.order ?? []).filter((r) => r.kind !== "boots").slice(0, 3);
  return (
    <div className="gd-profile">
      <div className="gd-sw">
        <div className="gd-sw-col gd-sw-good">
          <div className="gd-mini-title">
            <Icon name="check" size={13} /> {tx("Strengths")}
          </div>
          <ul>
            {profile.strengths.map((s) => (
              <li key={s}>{tx(s)}</li>
            ))}
          </ul>
        </div>
        <div className="gd-sw-col gd-sw-bad">
          <div className="gd-mini-title">
            <Icon name="warning" size={13} /> {tx("Weaknesses")}
          </div>
          <ul>
            {profile.weaknesses.map((s) => (
              <li key={s}>{tx(s)}</li>
            ))}
          </ul>
        </div>
      </div>
      <div className="gd-curve-row">
        <div className="gd-curve" aria-label={tx("Power curve")}>
          <div className="gd-mini-title">{tx("Power curve")}</div>
          <div className="gd-curve-bars">
            {PHASES.map(([k, label]) => (
              <div key={k} className={`gd-curve-col ${profile.peak === k ? "peak" : ""}`}>
                <span className="gd-curve-track">
                  <span className="gd-curve-bar" style={{ height: `${Math.max(8, (profile.curve[k] / 3) * 100)}%` }} />
                </span>
                <span className="gd-curve-k">{tx(label)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="gd-spikes">
          <div className="gd-mini-title">{tx("Power spikes")}</div>
          <p className="gd-peak">{tx(PEAK_TEXT[profile.peak])}</p>
          <ul className="gd-spike-list">
            <li>
              <span className="gd-spike-at">{tx("Lv 6 · 11 · 16")}</span>
              <span>{tx("Ultimate ranks")}</span>
            </li>
            {core.map((r, i) => (
              <li key={r.item.id}>
                <span className="gd-spike-at">{tf("Item {n}", { n: i + 1 })}</span>
                <ItemIcon item={r.item} rec={r} size={22} />
                <span className="gd-spike-item">{r.item.name}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ build preview + augments

/** Starter + core build preview; the full build lives on the Champions tab. */
export function BuildPreview({ d }: { d: Derived }) {
  const plan = d.plan;
  if (!plan || !plan.order.length) return null;
  return (
    <Card
      title="Core build"
      icon="build"
      className="gd-buildprev"
      extra={
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.setTab("build")}>
          {tx("Full build")}
          <Icon name="chevron" size={12} />
        </button>
      }
    >
      {plan.starter.length > 0 && (
        <div className="gd-bp-row">
          <span className="gd-mini-title">{tx("Start")}</span>
          <div className="gd-bp-items">
            {plan.starter.map((it, i) => (
              <ItemIcon key={`${it.id}-${i}`} item={it} size={30} />
            ))}
          </div>
        </div>
      )}
      <div className="gd-bp-row">
        <span className="gd-mini-title">{tx("Build order")}</span>
        <div className="gd-bp-items gd-bp-order">
          {plan.order.map((r, i) => (
            <Fragment key={`${r.item.id}-${i}`}>
              {i > 0 && <Icon name="chevron" size={10} className="gd-bp-arrow" />}
              <ItemIcon item={r.item} rec={r} size={30} />
            </Fragment>
          ))}
        </div>
      </div>
      <p className="gd-src-note">{te(plan.sourceLabel)}</p>
    </Card>
  );
}

/** The best augments for the champion in this mode (same ranking as the Augments tab). */
export function BestAugments({ d }: { d: Derived }) {
  if (d.gameMode !== "mayhem" && d.gameMode !== "arena") return null;
  const top = d.allRanked.slice(0, 6);
  if (!top.length) return null;
  const withRates = top.some((s) => s.winRate?.source === "champion");
  return (
    <Card
      title="Best augments"
      icon="augments"
      className="gd-augs"
      extra={
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.setTab("augments")}>
          {tx("All augments")}
          <Icon name="chevron" size={12} />
        </button>
      }
    >
      <ul className="gd-aug-list">
        {top.map((s) => (
          <li key={s.augment.name}>
            <AugmentTip name={s.augment.name} block>
              <div className="gd-aug gt-focus" tabIndex={0}>
                <TierBadge tier={s.grade} size="sm" />
                <span className={`gd-rar gd-rar-${s.augment.rarity}`} aria-hidden="true" />
                <span className="gd-aug-name">{s.augment.name}</span>
                {s.winRate && (
                  <span className={`gd-aug-wr tnum ${wrTone(s.winRate.rate)}`}>
                    {fmtPct(s.winRate.rate)}
                    {s.winRate.metric === "top4" ? ` ${tx("top 4")}` : ""}
                  </span>
                )}
              </div>
            </AugmentTip>
          </li>
        ))}
      </ul>
      <p className="gd-src-note">{withRates ? tx("Grade and win rate on this champion from the mode's stats.") : tx("Graded for this champion's kit (no per-champion augment stats yet).")}</p>
    </Card>
  );
}

// ------------------------------------------------------------------ Riot tips + your record

/** Data Dragon's "playing as / against" tips. */
export function RiotTips({ name, detail }: { name: string; detail?: ChampionDetail }) {
  if (!detail || (!detail.allyTips.length && !detail.enemyTips.length)) return null;
  return (
    <Card title="Riot tips" icon="spark" className="gd-rtips" extra={<span className="dim small">{tx("Riot · Data Dragon")}</span>}>
      {detail.allyTips.length > 0 && (
        <div className="gd-rtips-sec">
          <div className="gd-mini-title">{tf("Playing as {name}", { name })}</div>
          <ul>
            {detail.allyTips.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {detail.enemyTips.length > 0 && (
        <div className="gd-rtips-sec gd-rtips-vs">
          <div className="gd-mini-title">{tf("Playing against {name}", { name })}</div>
          <ul>
            {detail.enemyTips.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** Your own games on this champion in this mode (hidden without any). */
export function YourRecord({ d }: { d: Derived }) {
  const history = useApp((s) => s.history);
  const id = d.baseChampion?.id;
  const r = useMemo(() => (id ? championRecord(historyForMode(history, d.gameMode), id) : undefined), [history, id, d.gameMode]);
  if (!r?.games) return null;
  const wr = r.wins / r.games;
  const kda = r.deaths ? (r.kills + r.assists) / r.deaths : r.kills + r.assists;
  return (
    <Card title="Your record" icon="history" className="gd-record" extra={<span className="dim small">{tx(MODE_LABEL[d.gameMode])}</span>}>
      <div className="gd-record-stats">
        <div className="gd-hstat">
          <span className="gd-hstat-v tnum">{r.games}</span>
          <span className="gd-hstat-k">{tx("Games")}</span>
        </div>
        <div className="gd-hstat">
          <span className={`gd-hstat-v tnum ${wrTone(wr)}`}>{fmtPct(wr, 0)}</span>
          <span className="gd-hstat-k">{tx(rateLabel(d.gameMode, "Win rate"))}</span>
        </div>
        <div className="gd-hstat">
          <span className="gd-hstat-v tnum">{kda.toFixed(2)}</span>
          <span className="gd-hstat-k">KDA</span>
        </div>
      </div>
      <p className="gd-src-note">
        {tf("{k} / {d} / {a} average", { k: (r.kills / r.games).toFixed(1), d: (r.deaths / r.games).toFixed(1), a: (r.assists / r.games).toFixed(1) })}
        {r.last && ` · ${tf("last played {when}", { when: relativeDate(r.last) })}`}
      </p>
    </Card>
  );
}

// ------------------------------------------------------------------ enemy team (matchup coach)

/** Enemy portraits, their damage split and the biggest threats (the coach's context in a live game). */
export function EnemySummary({ d }: { d: Derived }) {
  const enemies = d.game?.enemies ?? [];
  if (!enemies.length) return null;
  const t = d.threat;
  const top = [...t.meters].filter((m) => m.value >= 0.45).sort((a, b) => b.value - a.value).slice(0, 3);
  const ap = Math.round(t.apShare * 100);
  return (
    <div className="gd-enemy">
      <div className="gd-enemy-champs">
        {enemies.map((e, i) => (
          <span key={i} className="gd-enemy-champ" title={e.champion ? `${e.champion.name} · ${tx(ARCHETYPE_LABEL[e.champion.archetype])}` : e.championName}>
            <GameIcon src={e.champion?.icon} name={e.champion?.name ?? e.championName} size={30} />
          </span>
        ))}
      </div>
      <div className="gd-enemy-dmg" title={tf("Enemy damage: {ap}% magic, {ad}% physical", { ap, ad: 100 - ap })}>
        <span className="gd-mini-title">{tx("Their damage")}</span>
        <span className="gd-dmg-track">
          <span className="gd-dmg-ap" style={{ width: `${ap}%` }} />
        </span>
        <span className="small dim tnum">
          {ap}% {tx("magic")} · {100 - ap}% {tx("physical")}
        </span>
      </div>
      {top.length > 0 && (
        <div className="gd-enemy-threats">
          <span className="gd-mini-title">{tx("Watch out for")}</span>
          {top.map((m) => (
            <span key={m.key} className={`gd-threat gd-threat-${threatLevel(m.value)}`} title={m.sources.join(", ")}>
              {tx(m.label)}
              {m.sources.length > 0 && <span className="dim"> · {m.sources.slice(0, 2).join(", ")}</span>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
