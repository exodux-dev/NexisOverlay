// Ability level order: levels 1–3, max order and the level 1–18 grid (Guide and the Champions page).

import { tf, t as tx } from "../i18n";
import { te } from "../i18nText";
import { Fragment } from "react";
import type { Derived } from "../app/store";
import type { SkillKey } from "../engine/guide";
import type { ChampionSpell } from "../engine/types";
import { Card, Pill, type Tone } from "../ui/controls";
import { gold } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { AbilityTip } from "../ui/GameTips";
import "./guide.css";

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

export function SkillOrder({ d, spells }: { d: Derived; spells: ChampionSpell[] }) {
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
        <div className="gd-max gd-start-seq">
          <span className="eyebrow">{tx("Levels 1–3")}</span>
          <div className="gd-max-row">
            {d.levelOrder.slice(0, 3).map((k, i) => (
              <Fragment key={i}>
                {i > 0 && <Icon name="chevron" size={14} className="gd-max-arrow" />}
                <span className="gd-max-chip">
                  <SpellIcon spell={byKey.get(k)} k={k} size={30} rank={d.levelOrder.slice(0, i + 1).filter((x) => x === k).length} />
                  <span className="gd-max-key">{k}</span>
                </span>
              </Fragment>
            ))}
          </div>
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
