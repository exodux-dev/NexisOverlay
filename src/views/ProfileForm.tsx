// Profile → Form: a rolling win rate or per-game KDA over your last 20 / 50 / 100 games, with
// patch changes marked, and your record per patch.

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { tf, t as tx } from "../i18n";
import { byPatch, formSeries, type FormMetric } from "../engine/profile";
import type { MatchRecord, StaticData } from "../engine/types";
import { Card, Segmented } from "../ui/controls";
import { displayPatch, relativeDate, winRate } from "../ui/format";
import { champName, gamesWord, ratioText, resultWord, WrBar, wl, wrTone } from "./profileParts";

type Range = "20" | "50" | "100";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function FormChart({ games, data, metric, last }: { games: MatchRecord[]; data: StaticData; metric: FormMetric; last: number }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const series = useMemo(() => formSeries(games, metric, last), [games, metric, last]);
  const byId = useMemo(() => new Map(games.map((m) => [m.id, m])), [games]);
  const pts = series.points;
  const H = 168;
  const pad = { l: 38, r: 12, t: 18, b: 22 };
  const W = Math.max(220, width);
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const top = metric === "wr" ? 1 : Math.max(4, Math.ceil(Math.max(...pts.map((p) => p.value), 0) / 2) * 2);
  const ticks = metric === "wr" ? [0.25, 0.5, 0.75, 1] : [top / 4, top / 2, (top * 3) / 4, top];
  const x = (i: number) => pad.l + (pts.length <= 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
  const y = (v: number) => pad.t + (1 - Math.min(v, top) / top) * ih;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const area = pts.length ? `${line}L${x(pts.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` : "";
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = pts.length <= 1 ? 0 : Math.round(((e.clientX - r.left - pad.l) / iw) * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, i)));
  };
  const h = hover !== null ? byId.get(pts[hover].id) : undefined;
  const fmt = (v: number) => (metric === "wr" ? winRate(v) : ratioText(v));
  const lastVal = pts[pts.length - 1]?.value ?? 0;
  const avg = pts.length ? pts.reduce((s, p) => s + p.value, 0) / pts.length : 0;

  return (
    <div className="hi-trend-box pf-form-box" ref={box}>
      {width > 0 && pts.length > 1 ? (
        <svg
          width={W}
          height={H}
          className="hi-chart"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={metric === "wr" ? tf("Rolling win rate, currently {wr}", { wr: winRate(lastVal) }) : tf("KDA per game, average {kda}", { kda: ratioText(avg) })}
        >
          <defs>
            <linearGradient id="pf-area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" className="hi-area-top" />
              <stop offset="100%" className="hi-area-bot" />
            </linearGradient>
          </defs>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className={metric === "wr" && v === 0.5 ? "hi-grid-mid" : "hi-grid"} />
              <text x={pad.l - 8} y={y(v) + 3.5} className="hi-axis" textAnchor="end">
                {metric === "wr" ? `${v * 100}%` : Number.isInteger(v) ? v : v.toFixed(1)}
              </text>
            </g>
          ))}
          {series.patchMarks.map((pm) => (
            <g key={`${pm.index}-${pm.patch}`} className="pf-patch-mark">
              <line x1={x(pm.index - 0.5)} x2={x(pm.index - 0.5)} y1={pad.t - 4} y2={H - pad.b} />
              <text x={x(pm.index - 0.5) + 4} y={pad.t - 6} className="hi-axis">
                {displayPatch(pm.patch)}
              </text>
            </g>
          ))}
          <path d={area} fill="url(#pf-area)" />
          <path d={line} className="hi-line" />
          {metric === "kda" &&
            pts.map((p, i) => <circle key={p.id} cx={x(i)} cy={y(p.value)} r={2.6} className={p.win ? "pf-pt-w" : "pf-pt-l"} />)}
          {pts.map((p, i) => (
            <rect key={p.id} x={x(i) - 1.25} y={H - pad.b + 7} width={2.5} height={8} rx={1} className={p.win ? "hi-tick-w" : "hi-tick-l"} />
          ))}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b + 4} className="hi-cross" />
              <circle cx={x(hover)} cy={y(pts[hover].value)} r={4.5} className="hi-dot" />
            </g>
          )}
          {hover === null && <circle cx={x(pts.length - 1)} cy={y(lastVal)} r={4} className="hi-dot" />}
        </svg>
      ) : (
        <div className="hi-trend-empty dim small">{tx("Play a couple more games to see your trend.")}</div>
      )}
      {h && hover !== null && (
        <div
          className={`hi-chart-tip pf-chart-tip ${x(hover) > W / 2 ? "pf-tip-left" : ""}`}
          style={{ left: x(hover) + (x(hover) > W / 2 ? -12 : 12), top: pad.t }}
        >
          <span className={h.result === "Win" ? "hi-good" : "hi-bad"}>{resultWord(h.result === "Win")}</span>
          <span>
            {champName(data, h.champion)} · {h.kills}/{h.deaths}/{h.assists}
          </span>
          <span className="dim">
            {metric === "wr" ? tx("Rolling WR") : "KDA"} <strong className="tnum">{fmt(pts[hover].value)}</strong> · {relativeDate(h.date)}
            {h.patch && ` · ${tf("Patch {patch}", { patch: displayPatch(h.patch) ?? h.patch })}`}
          </span>
        </div>
      )}
    </div>
  );
}

export function ProfileForm({ games, data }: { games: MatchRecord[]; data: StaticData }) {
  const [metric, setMetric] = useState<FormMetric>("wr");
  const [range, setRange] = useState<Range>("20");
  const last = Number(range);
  const series = useMemo(() => formSeries(games, metric, last), [games, metric, last]);
  const patches = useMemo(() => byPatch(games), [games]);
  const shown = series.points.length;
  const wins = series.points.filter((p) => p.win).length;
  return (
    <div className="pf-form">
      <Card
        title="Form"
        icon="tiers"
        className="hi-trend pf-form-card"
        extra={
          <span className="pf-form-controls">
            <Segmented<FormMetric>
              size="sm"
              label="Chart"
              value={metric}
              onChange={setMetric}
              options={[
                { value: "wr", label: "Win rate" },
                { value: "kda", label: "KDA" },
              ]}
            />
            <Segmented<Range>
              size="sm"
              label="Games shown"
              value={range}
              onChange={setRange}
              options={[
                { value: "20", label: tf("Last {n}", { n: 20 }) },
                { value: "50", label: tf("Last {n}", { n: 50 }) },
                { value: "100", label: tf("Last {n}", { n: 100 }) },
              ]}
            />
          </span>
        }
      >
        <p className="hi-sub pf-form-sub tnum">
          {gamesWord(shown)} · {wl(wins, shown - wins)}
          {metric === "wr" ? ` · ${tf("Rolling {n}-game average", { n: series.window })}` : ` · ${tx("One point per game")}`}
          {series.patchMarks.length > 0 && ` · ${tx("Dashed lines mark a new patch")}`}
        </p>
        <FormChart games={games} data={data} metric={metric} last={last} />
      </Card>
      <Card title="By patch" icon="book" pad={false} className="pf-patch-card">
        {patches.length === 0 ? (
          <p className="hi-sub pf-patch-empty">{tx("The patch is saved with each new game (and with games imported from the client), so this fills in as you play.")}</p>
        ) : (
          <div className="hi-table-wrap">
            <table className="hi-table pf-patch-table">
              <thead>
                <tr>
                  <th>{tx("Patch")}</th>
                  <th className="num">{tx("Games")}</th>
                  <th>{tx("Win rate||table header")}</th>
                  <th className="num">KDA</th>
                  <th className="num">CS/min</th>
                </tr>
              </thead>
              <tbody>
                {patches.map((p) => {
                  const rate = p.wins / p.games;
                  return (
                    <tr key={p.patch}>
                      <td className="tnum">
                        <strong>{displayPatch(p.patch)}</strong>
                      </td>
                      <td className="num tnum">
                        {p.games}
                        <span className="hi-sub">{wl(p.wins, p.games - p.wins)}</span>
                      </td>
                      <td>
                        <span className="hi-cell-wr">
                          <WrBar rate={rate} />
                          <span className={`tnum hi-wr-num hi-${wrTone(rate)}`}>{winRate(rate)}</span>
                        </span>
                      </td>
                      <td className="num tnum">{p.kda.toFixed(2)}</td>
                      <td className="num tnum">{p.csPerMin !== undefined ? p.csPerMin.toFixed(1) : <span className="hi-sub">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
