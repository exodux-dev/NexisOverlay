// Pieces the HUD layer (Layer.tsx) and its layout editor (LayoutEditor.tsx) both draw: tier
// badges, the level-up arrow, notice icons, and where the badges go. No engine imports: the layer
// draws badges from the view the main window sends (layerView.ts).

import { t } from "../i18n";
import { te } from "../i18nText";
import type { CSSProperties } from "react";
import type { AugmentScore } from "../engine/augments";
import type { HudLayout } from "./hudSettings";
import type { BadgeData } from "./layerView";

/** Where sample badges sit (centres of three cards across the scan region). */
export const SAMPLE_CARDS = [1 / 6, 1 / 2, 5 / 6];

/**
 * Position of a tier badge: under / above the card at `cardX` (0..1 across the scan region),
 * shifted by the badge layout. "above" anchors the badge by its bottom edge (clear of the reroll
 * buttons under the cards).
 */
export function badgeStyle(
  region: { x: number; y: number; w: number; h: number },
  cardX: number,
  badges: HudLayout["badges"],
  placement: "above" | "below",
): CSSProperties {
  const left = `${+((region.x + cardX * region.w + badges.dx) * 100).toFixed(4)}vw`;
  return placement === "below"
    ? { left, top: `calc(${+((region.y + region.h + badges.dy) * 100).toFixed(4)}vh + 8px)` }
    : ({ left, top: `calc(${+((region.y + badges.dy) * 100).toFixed(4)}vh - 8px)`, "--nl-shift": "-100%" } as CSSProperties);
}

/** Top-center point of the notices row (screen fractions; set in the layout editor). */
export function noticesStyle(n: HudLayout["notices"]): CSSProperties {
  return { left: `${+(n.x * 100).toFixed(4)}vw`, top: `${+(n.y * 100).toFixed(4)}vh` };
}

export function AbilityArrow({ slot, label, sample = false, active = true }: { slot: { left: string; top: string; size: string }; label: string; sample?: boolean; active?: boolean }) {
  return (
    <div className={`nl-lvl-arrow ${sample ? "nl-lvl-sample" : ""} ${active ? "" : "nl-lvl-idle"}`} style={{ left: slot.left, top: slot.top, width: slot.size, height: slot.size }} aria-hidden="true">
      <span className="nl-lvl-ring" />
      {active && (
        <svg className="nl-lvl-chevron" viewBox="0 0 24 16">
          <path d="M2 2l10 11L22 2" />
        </svg>
      )}
      {sample && <span className="nl-lvl-key">{label}</span>}
    </div>
  );
}

export interface SampleBadge {
  grade: string;
  line: string;
}

/** What a tier badge under an augment card shows (no rating: "Not rated"). */
export function augmentBadge(score: AugmentScore | undefined): BadgeData {
  if (!score) return { grade: "?", line: { k: "none" } };
  const wr = score.winRate;
  return {
    grade: score.grade,
    line: wr
      ? { k: "wr", rate: wr.rate, games: wr.games, source: wr.source, ...(wr.metric ? { metric: wr.metric } : {}), ...(wr.pickRate !== undefined ? { pickRate: wr.pickRate } : {}) }
      : { k: "score", score: score.score },
    ...(score.reasons[0] ? { reason: score.reasons[0] } : {}),
  };
}

export function Badge({
  name,
  data,
  sample,
  best,
  style,
}: {
  name: string;
  data?: BadgeData;
  /** Layout editor placeholder: a grade and a line of text instead of real data. */
  sample?: SampleBadge;
  best: boolean;
  style: CSSProperties;
}) {
  const grade = sample?.grade ?? data?.grade ?? "?";
  const line = sample ? ({ k: "text", text: sample.line } as const) : (data?.line ?? ({ k: "none" } as const));
  const stat =
    line.k === "text" ? (
      line.text
    ) : line.k === "stat" ? (
      <>
        {t("Stat pick")} <small>· {line.stats.map((name) => t(name)).join(" + ")}</small>
      </>
    ) : line.k === "wr" ? (
      <>
        {(line.rate * 100).toFixed(1)}% {line.metric === "top4" ? "Top 4" : "WR"}{" "}
        <small>
          {line.pickRate !== undefined && <>· {(line.pickRate * 100).toFixed(1)}% {t("pick")} </>}·{" "}
          {fmtGames(line.games)} {t(line.source === "personal" ? "of your games" : "games")}
        </small>
      </>
    ) : line.k === "score" ? (
      `${t("Score")} ${Math.round(line.score * 100)}`
    ) : (
      t("Not rated")
    );
  const reason = sample ? undefined : data?.reason;
  return (
    <div className="nl-badge-pos" style={style}>
      <div className={`nl-badge nl-g-${grade.toLowerCase()} ${best ? "nl-best" : ""}`}>
        {best && (
          <div className="nl-ribbon">
            <Crown />
            #1 PICK
          </div>
        )}
        <div className="nl-grade">{grade}</div>
        <div className="nl-body">
          <div className="nl-name">{name}</div>
          <div className="nl-stat">{stat}</div>
          {reason && <div className="nl-reason">{te(reason)}</div>}
        </div>
      </div>
    </div>
  );
}

export function RerollIcon() {
  return (
    <svg className="nl-reroll-ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" />
      <path d="M4 3v5h5" />
      <path d="M4 13a8 8 0 0 0 14.6 4.5L20 16" />
      <path d="M20 21v-5h-5" />
    </svg>
  );
}

function Crown() {
  return (
    <svg className="nl-crown" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-1.8 10H4.8L3 8z" fill="currentColor" />
    </svg>
  );
}

function fmtGames(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}
