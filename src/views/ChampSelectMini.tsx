// Champ-select pick bar: the main window as a slim bar over the League client's free lower center.
// Your pick (grade + win rate), then the best options you can still get (bench / teammate trades in
// ARAM / Mayhem / Arena, top role picks on the Rift) ranked like the pick helper. Click an option to
// open its build in the full overlay. Read-only: it never touches the client.

import { useMemo } from "react";
import { actions, useApp, type ChampSelectState, type Derived } from "../app/store";
import * as bridge from "../bridge";
import { pickOptions, pickVerdict, signedPct, type PickOption } from "../engine/pickOptions";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { t, tf } from "../i18n";
import { fmtPct, TierBadge, wrTone } from "./TierList";
import "./champselect-mini.css";

/** Chips shown at most (the bar is a glance, not the full list). */
const MAX_CHIPS = 8;
/** Width of everything but the chips (your pick, divider, buttons, padding, gaps) and one chip
 *  with its gap, in the bar's layout px (champselect-mini.css). */
const FIXED_W = 212;
const CHIP_W = 94;

/** How many option chips fit whole in a bar laid out this wide (never one cut in half). */
export function chipsThatFit(layoutWidth: number): number {
  return Math.max(1, Math.min(MAX_CHIPS, Math.floor((layoutWidth - FIXED_W + 6) / CHIP_W)));
}

/** Short chip verdicts (the helper's longer ones read "Swap if you can" etc.). */
const SHORT: Record<string, string> = { "Swap if you can": "Swap||pick bar", "Stronger duo pick": "Duo pick" };

function open(id: string) {
  actions.setExploreChampion(id);
  actions.setTab("live");
  void bridge.setMiniMode(false);
}

export function ChampSelectMini({ d, sample, maxChips = MAX_CHIPS }: { d: Derived | null; /** Preview (Overlays page): a sample champ select instead of the real one. */ sample?: ChampSelectState; maxChips?: number }) {
  const real = useApp((s) => s.champSelect);
  const cs = sample ?? real;
  const data = useApp((s) => s.data);
  const mode = d?.gameMode ?? "mayhem";
  const rows = useApp((s) => s.tierLists[mode]?.rows);
  const me = cs?.me;
  const r = useMemo(
    () => pickOptions({ mode, me, team: cs?.team ?? [], bench: cs?.bench ?? [], offers: cs?.offers, rows, myPosition: cs?.position, championsById: data?.championsById }),
    [mode, me, cs, rows, data],
  );
  const chips = r.options.filter((o) => o.source !== "you").slice(0, maxChips);
  const loading = !sample && !!cs && rows === undefined;
  const isSr = mode === "sr";
  return (
    <div
      className="csm"
      role="region"
      aria-label={t("Pick bar")}
      onMouseDown={(e) => {
        // Drag the window from anywhere that isn't a button.
        if ((e.target as HTMLElement).closest("button")) return;
        void bridge.startDrag();
      }}
    >
      <button type="button" className="csm-me" disabled={!me} onClick={() => me && open(me.id)} title={me ? tf("Open {name}", { name: me.name }) : undefined}>
        <span className="csm-me-icon">
          {me ? <GameIcon src={me.icon} name={me.name} size={44} /> : <span className="csm-ph" />}
          {r.mine && <TierBadge tier={r.mine.tier} size="sm" />}
        </span>
        <span className="csm-me-text">
          <span className="csm-eyebrow">{t("Your pick")}</span>
          <span className="csm-name">{me?.name ?? t(cs?.offers?.length ? "Pick a card" : "Pick a champion")}</span>
          {r.mine ? <span className={`csm-wr ${wrTone(r.mine.winRate)}`}>{fmtPct(r.mine.winRate)}</span> : <span className="csm-wr dim">{loading ? "…" : me ? t("No data") : ""}</span>}
        </span>
      </button>
      <div className="csm-sep" />
      <div className="csm-chips">
        {loading ? (
          Array.from({ length: 4 }, (_, i) => <span key={i} className="csm-chip csm-chip-skel" />)
        ) : chips.length ? (
          chips.map((o) => <Chip key={`${o.source}-${o.id}`} o={o} best={r.upgrade?.id === o.id} arena={mode === "arena"} />)
        ) : (
          <span className="csm-none">{t(!cs ? "Waiting for your champion…" : isSr ? "No tier data for this role yet." : mode === "arena" ? "Your duo partner's pick shows up here." : "No bench champions yet")}</span>
        )}
      </div>
      <div className="csm-actions">
        <button type="button" className="csm-btn" title={t("Expand")} aria-label={t("Expand")} onClick={() => void bridge.setMiniMode(false)}>
          <Icon name="window" size={14} />
        </button>
        <button type="button" className="csm-btn" title={t("Close")} aria-label={t("Close")} onClick={() => void bridge.hideOverlay()}>
          <Icon name="close" size={14} />
        </button>
      </div>
    </div>
  );
}

function Chip({ o, best, arena }: { o: PickOption; best: boolean; arena: boolean }) {
  const v = pickVerdict(o, arena);
  const src = o.source === "card" ? t("Card") : o.source === "bench" ? t("Bench") : o.source === "team" ? t("Teammate") : o.row?.rank !== undefined ? `#${o.row.rank}` : "";
  return (
    <button
      type="button"
      className={`csm-chip csm-tone-${v.tone} ${best ? "csm-best" : ""}`}
      onClick={() => open(o.id)}
      title={`${o.name}${src ? ` · ${src}` : ""} · ${t(v.text)} — ${tf("Open {name}", { name: o.name })}`}
      aria-label={`${o.name}: ${t(v.text)}`}
    >
      <span className="csm-chip-icon">
        <GameIcon src={o.champ?.icon} name={o.name} size={36} />
        {o.row && <TierBadge tier={o.row.tier} size="sm" />}
      </span>
      <span className="csm-chip-name">{o.name}</span>
      <span className="csm-chip-stats">
        <span className={`csm-chip-wr ${o.row ? wrTone(o.row.winRate) : "dim"}`}>{o.row ? fmtPct(o.row.winRate) : "–"}</span>
        {o.delta !== undefined && <span className={`csm-delta csm-tone-${v.tone}`}>{signedPct(o.delta)}</span>}
      </span>
      <span className={`csm-verdict csm-tone-${v.tone}`}>{t(SHORT[v.text] ?? v.text)}</span>
      {best && <span className="csm-best-tag">{t("Best||pick tag")}</span>}
    </button>
  );
}
