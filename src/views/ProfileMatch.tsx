// Profile → one match: header (result, champion, score, awards), then Overview (build, augments,
// enemies, compared with your usual, timeline) and Stats (only what was recorded for the game).
//
//   <ProfileMatch record={m} history={all} data={data} onBack={…} onSummary={…} />

import { useEffect, useMemo, useRef, useState } from "react";
import { tf, t as tx } from "../i18n";
import { compareToUsual } from "../engine/gameReport";
import { gameCsPerMin } from "../engine/farm";
import { killParticipation, matchAwards, statGroups, type StatGroupId, type StatRow } from "../engine/profile";
import type { MatchRecord, StaticData } from "../engine/types";
import { Card } from "../ui/controls";
import { clock, displayPatch } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { ItemIcon } from "../ui/ItemIcon";
import { EogStatsSection } from "./EogStats";
import { GameTimelinePanel } from "./GameTimeline";
import { AugChip, AwardBadges, champName, kdaText, modeLabel, resultWord, uiLocale } from "./profileParts";

type MatchTab = "overview" | "stats";

const GROUP_LABEL: Record<StatGroupId, string> = { combat: "Combat", damage: "Damage", income: "Income", vision: "Vision", game: "Game||stats group" };

function statValue(r: StatRow): string {
  switch (r.kind) {
    case "time":
      return clock(r.value);
    case "bool":
      return r.value ? tx("Yes") : tx("No");
    case "pct":
      return `${Math.round(r.value * 100)}%`;
    case "dec":
      return r.value.toFixed(1);
    default:
      return Math.round(r.value).toLocaleString("en-US");
  }
}

export function ProfileMatch({ record: m, history, data, onBack, onSummary }: { record: MatchRecord; history: MatchRecord[]; data: StaticData; onBack: () => void; onSummary: () => void }) {
  const [tab, setTab] = useState<MatchTab>("overview");
  const back = useRef<HTMLButtonElement>(null);
  const win = m.result === "Win";
  const ch = data.championsById.get(m.champion);
  const name = champName(data, m.champion);
  const awards = useMemo(() => matchAwards(m, history), [m, history]);
  const usual = useMemo(() => compareToUsual(m, history, data), [m, history, data]);
  const groups = useMemo(() => statGroups(m), [m]);
  const csMin = gameCsPerMin(m);
  const kp = killParticipation(m);
  const items = m.items.filter((id) => data.items.has(id));

  // The page replaces the list: start at its top, with focus on Back.
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
  }, [m.id]);

  return (
    <div className="pf-match" aria-label={tf("{result} on {champion}", { result: resultWord(win), champion: name })}>
      <div className="pf-match-top">
        <button ref={back} type="button" className="btn btn-ghost btn-sm pf-back" onClick={onBack}>
          <Icon name="chevron" size={14} className="pf-back-chev" />
          {tx("Back to matches")}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onSummary}>
          <Icon name="spark" size={14} />
          {tx("Open game summary")}
        </button>
      </div>

      <section className={`card pf-match-head ${win ? "pf-win" : "pf-loss"}`}>
        <GameIcon src={ch?.icon} name={name} size={56} />
        <div className="pf-mh-main">
          <span className={`pf-mh-result ${win ? "hi-good" : "hi-bad"}`}>{resultWord(win)}</span>
          <h2 className="pf-mh-champ">{name}</h2>
          <span className="hi-sub">
            {modeLabel(m)} · {clock(m.durationSec)} · {new Date(m.date).toLocaleString(uiLocale(), { dateStyle: "medium", timeStyle: "short" })}
            {m.patch && ` · ${tf("Patch {patch}", { patch: displayPatch(m.patch) ?? m.patch })}`}
            {m.source === "client" && <span className="hi-src">{tx("Imported")}</span>}
          </span>
        </div>
        <div className="pf-mh-score">
          <span className="pf-mh-kda tnum">
            {m.kills} / <span className="hi-death">{m.deaths}</span> / {m.assists}
          </span>
          <span className="hi-sub tnum">
            {m.deaths === 0 ? tx("Perfect KDA") : tf("{kda} KDA", { kda: kdaText(m.kills, m.deaths, m.assists) })}
            {csMin !== undefined && ` · ${tf("{n} CS/min", { n: csMin.toFixed(1) })}`}
            {kp !== undefined && ` · ${tf("{pct} KP", { pct: `${Math.round(kp * 100)}%` })}`}
          </span>
        </div>
        {awards.length > 0 && (
          <div className="pf-mh-awards">
            <AwardBadges awards={awards} champion={name} size="md" />
          </div>
        )}
      </section>

      <div className="pf-subtabs pf-subtabs-sm" role="tablist" aria-label={tx("Match sections")}>
        {(["overview", "stats"] as MatchTab[]).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`pf-subtab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>
            {k === "overview" ? tx("Overview") : tx("Stats")}
          </button>
        ))}
      </div>

      {tab === "overview" ? (
        <div className="pf-match-grid">
          <Card title="Final build" icon="build" className="pf-m-build">
            {items.length === 0 ? (
              <p className="hi-sub no-margin">{tx("No items recorded")}</p>
            ) : (
              <span className="hi-md-items">
                {items.map((id, i) => {
                  const it = data.items.get(id);
                  return (
                    <span key={`${id}-${i}`} className="hi-md-item">
                      <ItemIcon item={it} size={32} />
                      <span className="hi-md-item-name">{it?.name}</span>
                    </span>
                  );
                })}
              </span>
            )}
          </Card>
          <Card title="Augments" icon="augments" className="pf-m-augs">
            {m.augments.length ? (
              <span className="hi-md-augs">
                {m.augments.map((a) => (
                  <AugChip key={a} name={a} />
                ))}
              </span>
            ) : (
              <p className="hi-sub no-margin">{m.source === "client" ? tx("Not included in games imported from the client") : tx("None recorded")}</p>
            )}
          </Card>
          <Card title="Enemy team" icon="enemies" className="pf-m-enemies">
            {m.enemies.length ? (
              <span className="hi-md-enemies">
                {m.enemies.map((id, i) => {
                  const e = data.championsById.get(id);
                  return (
                    <span key={`${id}-${i}`} className="hi-md-enemy" title={e?.name ?? id}>
                      <GameIcon src={e?.icon} name={e?.name ?? id} size={34} />
                      <span>{e?.name ?? id}</span>
                    </span>
                  );
                })}
              </span>
            ) : (
              <p className="hi-sub no-margin">{m.source === "client" ? tx("Not included in games imported from the client") : tx("Not recorded")}</p>
            )}
          </Card>
          <Card title="Compared with your usual" icon="tiers" className="pf-m-usual" extra={<span className="hi-sub">{tf("Earlier {champion} games in this mode", { champion: name })}</span>}>
            {usual.length === 0 ? (
              <p className="hi-sub no-margin">{tx("Not enough earlier games on this champion to compare yet (2 needed), or nothing stood out.")}</p>
            ) : (
              <ul className="pf-usual">
                {usual.map((r) => (
                  <li key={r.key} className={r.better ? "pf-usual-up" : "pf-usual-down"}>
                    <Icon name={r.better ? "check" : "info"} size={12} />
                    <span className="pf-usual-label">{tx(r.label)}</span>
                    <span className="tnum pf-usual-val">{r.value}</span>
                    <span className="hi-sub tnum">
                      {tx("usually")} {r.avg}
                    </span>
                    <span className={`tnum pf-usual-diff ${r.better ? "hi-good" : "hi-bad"}`}>{r.diff.replace(/ (sooner|later|fewer|more)$/, (_, w: string) => ` ${tx(w)}`)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {m.timeline && m.timeline.samples.length > 0 && (
            <Card title="Game timeline" icon="history" className="pf-m-timeline">
              <GameTimelinePanel timeline={m.timeline} data={data} final={m} />
            </Card>
          )}
        </div>
      ) : (
        <div className="pf-stats">
          <Card title="You vs everyone" icon="enemies" className="pf-stat-players">
            <EogStatsSection record={m} data={data} />
          </Card>
          {groups.map((g) => (
            <Card key={g.id} title={tx(GROUP_LABEL[g.id])} className={`pf-stat-card pf-stat-${g.id}`}>
              <dl className="pf-stat-list">
                {g.rows.map((r) => (
                  <div key={r.key} className="pf-stat-row">
                    <dt>{tx(r.label)}</dt>
                    <dd className="tnum">{statValue(r)}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          ))}
          {!m.stats && <p className="hi-sub pf-stats-note">{tx("Damage, gold and vision come from the League client's end-of-game stats. They're filled in when the client is open after the game, and for games imported with Import past games.")}</p>}
        </div>
      )}
    </div>
  );
}
