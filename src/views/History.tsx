// Match history: your personal profile (u.gg / op.gg style) built from games Nexis recorded on this PC.

import * as bridge from "../bridge";
import { avgCsPerMin, csAt10, gameCsPerMin } from "../engine/farm";
import { tf, t as tx } from "../i18n";
import { championMatchScore } from "../engine/championSearch";
import { historyCsv, historyTsv } from "../engine/historyExport";
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { actions, getState, MODE_LABEL, modeFromGameMode, myOpggLink, useApp, type GameModeKind } from "../app/store";
import { copyOpggLink } from "../ui/opggLink";
import { findAugment } from "../engine/augments";
import { augmentStats, currentStreak, itemStats, parseHistoryImport, rollingWinRate, summarizeHistory, type ChampionSummary } from "../engine/history";
import type { Item, MatchRecord, StaticData } from "../engine/types";
import { Card, Empty, Segmented } from "../ui/controls";
import { clock, kda, relativeDate, winRate } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon, type IconName } from "../ui/icons";
import { createPortal } from "react-dom";
import { Dropdown } from "../ui/Dropdown";
import { ItemIcon } from "../ui/ItemIcon";
import { Tip } from "../ui/Tip";
import { toast } from "../ui/Toasts";
import { useDialogFocus } from "../ui/useDialogFocus";
import { GameTimelinePanel } from "./GameTimeline";
import { PostGameSummary } from "./PostGame";
import "./history.css";

type ModeFilter = "all" | GameModeKind;
type ResultFilter = "all" | "Win" | "Lose";
type SortKey = "games" | "wr" | "kda" | "cs" | "recent";

const MODE_SHORT: Record<GameModeKind, string> = { mayhem: "Mayhem", aram: "ARAM", sr: "Rift", arena: "Arena" };
const MATCH_PAGE = 20;
const CHAMP_ROWS = 8;

// ------------------------------------------------------------------ helpers

function champName(data: StaticData, id: string): string {
  return data.championsById.get(id)?.name ?? id;
}

function kdaRatio(k: number, d: number, a: number): number {
  return d === 0 ? k + a : (k + a) / d;
}

/** Completed, non-boots items worth ranking ("your best items"). */
function rankableItem(it: Item | undefined): it is Item {
  return !!it && it.completed && !it.tags.includes("Boots") && !it.tags.includes("Consumable") && !it.tags.includes("Trinket");
}

function wrTone(rate: number): "good" | "bad" | "even" {
  return rate >= 0.505 ? "good" : rate < 0.495 ? "bad" : "even";
}

function modeLabel(gameMode: string): string {
  const m = modeFromGameMode(gameMode);
  return m ? tx(MODE_LABEL[m]) : gameMode ? gameMode.charAt(0) + gameMode.slice(1).toLowerCase() : tx("Unknown mode");
}

/** "Victory" / "Defeat". */
const resultWord = (win: boolean) => (win ? tx("Victory") : tx("Defeat"));

/** KDA ratio text ("3.25", or "Perfect" translated). */
function kdaText(k: number, d: number, a: number): string {
  const r = kda(k, d, a);
  return r === "Perfect" ? tx("Perfect") : r;
}

/** "5W 3L" (V/D in Spanish and Portuguese). */
const wl = (w: number, l: number) => tf("{w}W {l}L", { w, l });

/**
 * Save text as a file: in the desktop app into data\\exports in Nexis' own folder (and show it in
 * Explorer); in a browser as a download. Falls back to the clipboard when neither works.
 */
function downloadText(text: string, file: string, mime: string, what: string) {
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => toast(tf("{what} copied to clipboard", { what }), "good", { detail: tf("Saving is unavailable here: paste it into a {ext} file.", { ext: file.split(".").pop() ?? "" }) }),
      () => toast(tx("Couldn't export history"), "bad", { detail: tx("Saving and the clipboard are both unavailable here.") }),
    );
  if (bridge.isTauri) {
    void bridge
      .saveExport(file, new Blob([text], { type: mime }))
      .then((saved) => {
        if (!saved) throw new Error("not saved");
        toast(tf("Exported {what}", { what }), "good", { detail: saved });
        void bridge.revealExport(saved).catch(() => {});
      })
      .catch(() => void copy());
    return;
  }
  try {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(tf("Exported {what}", { what }), "good", { detail: tf("Saved as {file} in your Downloads folder.", { file }) });
  } catch {
    void copy();
  }
}

const today = () => new Date().toISOString().slice(0, 10);
/** "1 game" / "5 games", translated. */
const gamesWord = (n: number) => (n === 1 ? tx("1 game") : tf("{n} games", { n }));

function exportHistory(history: MatchRecord[]) {
  downloadText(JSON.stringify(history, null, 2), `nexis-history-${today()}.json`, "application/json", gamesWord(history.length));
}

function exportCsv(history: MatchRecord[]) {
  // BOM so Excel opens the UTF-8 file with the right characters.
  downloadText("\uFEFF" + historyCsv(history, getState().data), `nexis-history-${today()}.csv`, "text/csv", tf("{games} as CSV", { games: gamesWord(history.length) }));
}

function copyForSheet(history: MatchRecord[]) {
  void navigator.clipboard.writeText(historyTsv(history, getState().data)).then(
    () => toast(tf("{games} copied", { games: gamesWord(history.length) }), "good", { detail: tx("Paste into Excel or Google Sheets: each value lands in its own cell.") }),
    () => toast(tx("Couldn't copy"), "bad", { detail: tx("The clipboard is unavailable here — use Export CSV instead.") }),
  );
}

async function importFile(file: File) {
  let parsed;
  try {
    parsed = parseHistoryImport(JSON.parse(await file.text()));
  } catch (e) {
    toast(tx("Import failed"), "bad", { detail: e instanceof SyntaxError ? tf("{file} isn't valid JSON.", { file: file.name }) : String(e instanceof Error ? e.message : e) });
    return;
  }
  const { records, invalid } = parsed;
  const existing = new Set(getState().history.map((m) => m.id));
  const fresh = records.filter((r) => !existing.has(r.id));
  const dupes = records.length - fresh.length;
  if (!fresh.length) {
    const why = records.length ? tf("All {n} games are already in your history.", { n: records.length }) : tx("No valid games found in this file.");
    const unreadable = invalid === 1 ? tx("1 entry was unreadable.") : tf("{n} entries were unreadable.", { n: invalid });
    toast(tx("Nothing new to import"), invalid && !records.length ? "bad" : "info", { detail: invalid ? `${why} ${unreadable}` : why });
    return;
  }
  await actions.importHistory(fresh);
  const extra = [dupes ? tf("{n} already present", { n: dupes }) : "", invalid ? tf("{n} unreadable skipped", { n: invalid }) : ""].filter(Boolean).join(" · ");
  toast(fresh.length === 1 ? tx("Imported 1 game") : tf("Imported {n} games", { n: fresh.length }), "good", { detail: extra || tf("From {file}.", { file: file.name }) });
}

const importedPast = (n: number) => (n === 1 ? tx("Imported 1 past game") : tf("Imported {n} past games", { n }));

// ------------------------------------------------------------------ small pieces

function WrBar({ rate, wide = false }: { rate: number; wide?: boolean }) {
  return (
    <span className={`hi-wrbar ${wide ? "hi-wrbar-wide" : ""}`} aria-hidden="true">
      <span className={`hi-wrbar-fill hi-${wrTone(rate)}`} style={{ width: `${Math.round(rate * 100)}%` }} />
      <span className="hi-wrbar-mid" />
    </span>
  );
}

function AugChip({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const aug = findAugment(name);
  const chip = (
    <span className={`hi-aug hi-aug-${size} hi-rar-${aug?.rarity ?? "silver"}`}>
      <span className={`rar-dot rar-dot-${aug?.rarity ?? "silver"}`} />
      <span className="hi-aug-name">{name}</span>
    </span>
  );
  if (!aug?.desc) return chip;
  return (
    <Tip
      content={
        <div className="tt hi-aug-tip">
          <strong>{aug.name}</strong>
          <span className={`hi-aug-tip-rar hi-rar-text-${aug.rarity}`}>{aug.rarity}</span>
          <p>{aug.desc}</p>
        </div>
      }
    >
      {chip}
    </Tip>
  );
}

function ItemSlots({ data, ids, size }: { data: StaticData; ids: number[]; size: number }) {
  const known = ids.filter((id) => data.items.has(id));
  return (
    <span className="hi-slots">
      {Array.from({ length: 6 }, (_, i) => {
        const it = known[i] !== undefined ? data.items.get(known[i]) : undefined;
        if (!it) return <span key={i} className="hi-slot-empty" style={{ width: size, height: size }} />;
        return <ItemIcon key={i} item={it} size={size} />;
      })}
    </span>
  );
}

/** "Clear history": asks first, and the Delete button stays off until you tick that you understand. */
function ClearDialog({ onClose, returnTo }: { onClose: () => void; returnTo: () => HTMLElement | null | undefined }) {
  const [sure, setSure] = useState(false);
  const n = getState().history.length;
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // Focus starts on Cancel (the safe choice), stays in the dialog, and returns to the menu button.
  useDialogFocus(dialog, { initial: cancel, returnTo });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="modal hi-clear-dialog" role="alertdialog" aria-modal="true" aria-label="Clear match history" aria-describedby="hi-clear-desc">
        <div className="hi-clear-icon">
          <Icon name="warning" size={22} />
        </div>
        <h3>{tx("Clear your match history?")}</h3>
        <p id="hi-clear-desc">
          {`${n === 1 ? tx("This deletes the 1 recorded game from this PC: results, builds, augments and timelines.") : tf("This deletes all {n} recorded games from this PC: results, builds, augments and timelines.", { n })} `}
          <strong>{tx("This can't be undone.")}</strong>
        </p>
        <p className="hi-sub no-margin">{tx("Want to keep a copy? Use Backup in this menu first.")}</p>
        <label className="hi-clear-check">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          <span>{tx("I understand my match history will be permanently deleted")}</span>
        </label>
        <div className="hi-clear-actions">
          <button ref={cancel} type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            {tx("Cancel")}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={!sure}
            onClick={() => {
              void actions.clearHistory().then(() => {
                onClose();
                toast(tx("Match history cleared"), "good", { detail: n === 1 ? tx("1 recorded game deleted from this PC.") : tf("{n} recorded games deleted from this PC.", { n }) });
              });
            }}
          >
            <Icon name="trash" size={14} />
            {tx("Delete history")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Export / copy / backup / import / clear, tucked into one menu. */
function HistoryMenu() {
  const opgg = useApp((st) => myOpggLink(st.settings));
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const menuId = useId();
  // Which item gets focus when the menu opens: the first, or the last (opened with ↑).
  const [focusAt, setFocusAt] = useState<"first" | "last">("first");
  const menuItems = () => Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
  useEffect(() => {
    if (!open) return;
    const items = menuItems();
    (focusAt === "last" ? items[items.length - 1] : items[0])?.focus();
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Close just the menu (not the overlay) and give focus back to its button.
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const show = (at: "first" | "last") => {
    setFocusAt(at);
    setOpen(true);
  };
  // ↑ ↓ move between items (wrapping), Home / End jump, Tab leaves and closes the menu.
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = menuItems();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to = (n: number) => {
      e.preventDefault();
      items[(n + items.length) % items.length]?.focus();
    };
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i < 0 ? -1 : i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(-1);
    else if (e.key === "Tab") setOpen(false);
  };
  const importPast = async () => {
    const id = toast(tx("Importing past games from the League client…"), "info", { duration: 60_000 });
    try {
      const n = await actions.importClientHistory();
      toast(n ? importedPast(n) : tx("No new games to import"), "good", { id, detail: n ? tx("From the League client's match history. Augments and the enemy team aren't included for these.") : tx("Your recent games are already in History.") });
    } catch (e) {
      toast(tx("Couldn't import past games"), "bad", { id, detail: String((e as Error)?.message ?? e) });
    }
  };
  const run = (f: () => void) => () => {
    setOpen(false);
    // The item is about to disappear: keep keyboard focus on the menu button.
    trigger.current?.focus();
    f();
  };
  const item = (icon: IconName, label: string, hint: string, onClick: () => void, cls = "") => (
    <button type="button" role="menuitem" tabIndex={-1} className={`hi-menu-item ${cls}`} onClick={run(onClick)}>
      <Icon name={icon} size={15} />
      <span className="hi-menu-text">
        <span className="hi-menu-label">{tx(label)}</span>
        <span className="hi-menu-hint">{tx(hint)}</span>
      </span>
    </button>
  );
  return (
    <div className={`dd hi-menu ${open ? "is-open" : ""}`} ref={root}>
      <button
        ref={trigger}
        type="button"
        className="dd-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? setOpen(false) : show("first"))}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show(e.key === "ArrowUp" ? "last" : "first");
          }
        }}
      >
        <Icon name="folder" size={14} />
        {tx("Manage history")}
        <Icon name="chevronDown" size={14} className="dd-chev" />
      </button>
      {open && (
        <div ref={menu} id={menuId} className="dd-menu dd-right hi-menu-list" role="menu" aria-label="Manage history" onKeyDown={onMenuKey}>
          <div className="hi-menu-group" aria-hidden="true">
            {tx("Export")}
          </div>
          {item("external", "Export CSV", "A spreadsheet file (.csv) of every game", () => exportCsv(getState().history))}
          {item("grid", "Copy for spreadsheet", "Paste into Excel or Google Sheets", () => void copyForSheet(getState().history))}
          {item("book", "Backup", "A full copy (.json) Nexis can import again", () => exportHistory(getState().history))}
          {opgg && item("external", "Copy OP.GG link", "Your OP.GG profile, with every game", () => void copyOpggLink(opgg))}
          <div className="hi-menu-group" aria-hidden="true">
            {tx("Import")}
          </div>
          {item("refresh", "Import past games", "Your recent games from the League client's match history", () => void importPast())}
          {item("folder", "Import backup", "Merge games from a Nexis backup (.json)", () => file.current?.click())}
          <div className="hi-menu-sep" role="separator" />
          {item("trash", "Clear history", "Delete every recorded game", () => setClearing(true), "hi-menu-danger")}
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void importFile(f);
        }}
      />
      {clearing && <ClearDialog onClose={() => setClearing(false)} returnTo={() => trigger.current} />}
    </div>
  );
}

/** Empty History: pull your recent games in from the League client. */
function ImportPastButton() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sm btn-primary"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void actions
          .importClientHistory()
          .then((n) => toast(n ? importedPast(n) : tx("No games found"), n ? "good" : "info", { detail: n ? tx("From the League client's match history.") : tx("Open the League client, then try again.") }))
          .catch((e) => toast(tx("Couldn't import past games"), "bad", { detail: String((e as Error)?.message ?? e) }))
          .finally(() => setBusy(false));
      }}
      title={tx("Your recent games from the League client's match history (the client must be open)")}
    >
      <Icon name="refresh" size={14} />
      {busy ? tx("Importing…") : tx("Import past games")}
    </button>
  );
}

function ImportButton({ label = "Import", primary = false }: { label?: string; primary?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) void importFile(f);
  };
  return (
    <>
      <button type="button" className={`btn btn-sm ${primary ? "btn-primary" : "btn-ghost"}`} onClick={() => input.current?.click()} title={tx("Merge games from a Nexis history export (.json)")}>
        <Icon name="folder" size={14} />
        {tx(label)}
      </button>
      <input ref={input} type="file" accept="application/json,.json" hidden onChange={onChange} />
    </>
  );
}

// ------------------------------------------------------------------ summary + trend

function Donut({ rate }: { rate: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <svg className="hi-donut" viewBox="0 0 64 64" width={64} height={64} aria-hidden="true">
      <circle cx="32" cy="32" r={r} className="hi-donut-track" />
      <circle cx="32" cy="32" r={r} className={`hi-donut-arc hi-${wrTone(rate)}`} strokeDasharray={`${c * rate} ${c}`} transform="rotate(-90 32 32)" />
    </svg>
  );
}

/** Tiny trend line (oldest → newest), e.g. CS/min over your last games. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 3) return null;
  const w = 96, h = 26, lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - lo) / span) * (h - 6)] as const);
  const up = values[values.length - 1] >= values[0];
  return (
    <svg className={`hi-spark ${up ? "hi-spark-up" : "hi-spark-down"}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={tf("Last {n} games: {values}", { n: values.length, values: values.map((v) => v.toFixed(1)).join(", ") })}>
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.6" />
    </svg>
  );
}

function SummaryCard({ games, data }: { games: MatchRecord[]; data: StaticData }) {
  const n = games.length;
  const wins = games.filter((m) => m.result === "Win").length;
  const wr = wins / n;
  const k = games.reduce((s, m) => s + m.kills, 0);
  const d = games.reduce((s, m) => s + m.deaths, 0);
  const a = games.reduce((s, m) => s + m.assists, 0);
  const streak = currentStreak(games);
  let best = 0;
  let run = 0;
  for (const m of games) {
    run = m.result === "Win" ? run + 1 : 0;
    best = Math.max(best, run);
  }
  const form = games.slice(-20);
  const formWins = form.filter((m) => m.result === "Win").length;
  const avgDur = games.reduce((s, m) => s + m.durationSec, 0) / n;
  const farm = avgCsPerMin(games);
  const at10 = games.map(csAt10).filter((v): v is number => v !== undefined);
  return (
    <section className="card hi-summary" aria-label="Summary">
      <div className="hi-sum-wr">
        <Donut rate={wr} />
        <div>
          <span className="stat-label">{tx("Win rate")}</span>
          <span className={`hi-big hi-${wrTone(wr)}`}>{winRate(wr)}</span>
          <span className="hi-sub tnum">
            {wl(wins, n - wins)} · {gamesWord(n)}
          </span>
        </div>
      </div>
      <div className="hi-sum-cell">
        <span className="stat-label">{tx("Avg KDA")}</span>
        <span className="hi-mid-num">{kdaText(k, d, a)}</span>
        <span className="hi-sub tnum">
          {(k / n).toFixed(1)} / <span className="hi-death">{(d / n).toFixed(1)}</span> / {(a / n).toFixed(1)}
        </span>
      </div>
      <div className="hi-sum-cell">
        <span className="stat-label">{tx("Streak")}</span>
        {streak && (
          <span className={`hi-mid-num ${streak.result === "Win" ? "hi-good" : "hi-bad"}`}>
            {streak.result === "Win" ? tf("{n}W", { n: streak.count }) : tf("{n}L", { n: streak.count })}
          </span>
        )}
        <span className="hi-sub">
          {streak?.result === "Win" ? tx("Win streak") : tx("Loss streak")} · {tf("best {n}W", { n: best })}
        </span>
      </div>
      {farm && (
        <div className="hi-sum-cell hi-sum-cs" title={farm.games === 1 ? tx("Average over 1 game with a recorded timeline") : tf("Average over {n} games with a recorded timeline", { n: farm.games })}>
          <span className="stat-label">{tx("CS / min")}</span>
          <span className="hi-mid-num tnum">{farm.perMin.toFixed(1)}</span>
          <Sparkline values={games.map(gameCsPerMin).filter((v): v is number => v !== undefined).slice(-12)} />
          <span className="hi-sub tnum">{at10.length ? `${Math.round(at10.reduce((a, b) => a + b, 0) / at10.length)} ${tx("at 10 min")}` : gamesWord(farm.games)}</span>
        </div>
      )}
      <div className="hi-sum-form">
        <span className="hi-form-head">
          <span className="stat-label">{tf("Last {n}", { n: form.length })}</span>
          <span className="hi-sub tnum">
            {wl(formWins, form.length - formWins)} · {tf("avg {time}", { time: clock(avgDur) })}
          </span>
        </span>
        <span className="hi-form" role="img" aria-label={tf("Last {n} games: {w} wins, {l} losses", { n: form.length, w: formWins, l: form.length - formWins })}>
          {form.map((m) => (
            <span
              key={m.id}
              className={`hi-form-cell ${m.result === "Win" ? "w" : "l"}`}
              title={`${resultWord(m.result === "Win")} · ${champName(data, m.champion)} · ${m.kills}/${m.deaths}/${m.assists} · ${relativeDate(m.date)}`}
            />
          ))}
          {Array.from({ length: 20 - form.length }, (_, i) => (
            <span key={`e${i}`} className="hi-form-cell e" />
          ))}
        </span>
      </div>
    </section>
  );
}

function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const TREND_MAX = 60;

function TrendChart({ games, data }: { games: MatchRecord[]; data: StaticData }) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const window_ = games.length >= 20 ? 10 : 5;
  const roll = useMemo(() => rollingWinRate(games, window_), [games, window_]);
  // Skip the warm-up (fewer games than the window) once there's enough history to show without it.
  const warm = games.length >= window_ * 2 ? window_ - 1 : 0;
  const start = Math.max(warm, games.length - TREND_MAX);
  const shown = games.slice(start);
  const values = roll.slice(start);
  const H = 132;
  const pad = { l: 34, r: 12, t: 10, b: 22 };
  const W = Math.max(200, width);
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const x = (i: number) => pad.l + (values.length <= 1 ? iw / 2 : (i / (values.length - 1)) * iw);
  const y = (v: number) => pad.t + (1 - v) * ih;
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = values.length ? `${line}L${x(values.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` : "";
  const last = values[values.length - 1] ?? 0;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left - pad.l;
    const i = values.length <= 1 ? 0 : Math.round((px / iw) * (values.length - 1));
    setHover(Math.max(0, Math.min(values.length - 1, i)));
  };
  const h = hover !== null ? shown[hover] : undefined;

  return (
    <Card
      title="Win rate trend"
      icon="tiers"
      className="hi-trend"
      extra={
        <span className="hi-sub tnum">
          {tf("Rolling {n}-game average", { n: window_ })}
        </span>
      }
    >
      <div className="hi-trend-box" ref={box}>
        {width > 0 && values.length > 1 ? (
          <svg width={W} height={H} className="hi-chart" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={tf("Rolling win rate, currently {wr}", { wr: winRate(last) })}>
            <defs>
              <linearGradient id="hi-area" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" className="hi-area-top" />
                <stop offset="100%" className="hi-area-bot" />
              </linearGradient>
            </defs>
            {[0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className={v === 0.5 ? "hi-grid-mid" : "hi-grid"} />
                <text x={pad.l - 8} y={y(v) + 3.5} className="hi-axis" textAnchor="end">
                  {v * 100}%
                </text>
              </g>
            ))}
            <path d={area} fill="url(#hi-area)" />
            <path d={line} className="hi-line" />
            {shown.map((m, i) => (
              <rect key={m.id} x={x(i) - 1.25} y={H - pad.b + 7} width={2.5} height={8} rx={1} className={m.result === "Win" ? "hi-tick-w" : "hi-tick-l"} />
            ))}
            {hover !== null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b + 4} className="hi-cross" />
                <circle cx={x(hover)} cy={y(values[hover])} r={4.5} className="hi-dot" />
              </g>
            )}
            {hover === null && <circle cx={x(values.length - 1)} cy={y(last)} r={4} className="hi-dot" />}
          </svg>
        ) : (
          <div className="hi-trend-empty dim small">{tx("Play a couple more games to see your trend.")}</div>
        )}
        {h && hover !== null && (
          <div className="hi-chart-tip" style={{ left: Math.min(Math.max(x(hover), 90), W - 90) }}>
            <span className={h.result === "Win" ? "hi-good" : "hi-bad"}>{resultWord(h.result === "Win")}</span>
            <span>
              {champName(data, h.champion)} · {h.kills}/{h.deaths}/{h.assists}
            </span>
            <span className="dim">
              {tx("Rolling WR")} <strong className="tnum">{winRate(values[hover])}</strong> · {relativeDate(h.date)}
            </span>
          </div>
        )}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ champions table

interface ChampRow extends ChampionSummary {
  rate: number;
  ratio: number;
  /** Average CS/min over this champion's games with a timeline. */
  cs?: number;
  topAug?: string;
  topItems: Item[];
}

function SortTh({ k, sort, setSort, children, className = "" }: { k: SortKey; sort: SortKey; setSort: (k: SortKey) => void; children: ReactNode; className?: string }) {
  return (
    <th className={className} aria-sort={sort === k ? "descending" : "none"}>
      <button type="button" className={`hi-sort ${sort === k ? "active" : ""}`} onClick={() => setSort(k)}>
        {children}
        <span className="hi-sort-caret" aria-hidden="true">▾</span>
      </button>
    </th>
  );
}

function ChampionTable({ games, data, focus, onFocus }: { games: MatchRecord[]; data: StaticData; focus?: string; onFocus: (id: string | undefined) => void }) {
  const [sort, setSort] = useState<SortKey>("games");
  const [all, setAll] = useState(false);
  const rows = useMemo<ChampRow[]>(() => {
    return summarizeHistory(games).map((c) => {
      const augs = Object.entries(augmentStats(games, c.champion))
        .filter(([, s]) => s.games >= 2)
        .sort(([, a], [, b]) => b.wins / b.games - a.wins / a.games || b.games - a.games);
      const anyAug = Object.entries(augmentStats(games, c.champion)).sort(([, a], [, b]) => b.games - a.games)[0];
      const items = Object.entries(itemStats(games, c.champion))
        .map(([id, s]) => ({ it: data.items.get(Number(id)), ...s }))
        .filter((x): x is { it: Item; games: number; wins: number } => rankableItem(x.it))
        .sort((a, b) => b.games - a.games || b.wins - a.wins)
        .slice(0, 3)
        .map((x) => x.it);
      const cs = avgCsPerMin(games.filter((m) => m.champion === c.champion))?.perMin;
      return { ...c, rate: c.wins / c.games, ratio: kdaRatio(c.kills, c.deaths, c.assists), ...(cs !== undefined ? { cs } : {}), topAug: augs[0]?.[0] ?? anyAug?.[0], topItems: items };
    });
  }, [games, data]);
  const sorted = useMemo(() => {
    const by: Record<SortKey, (a: ChampRow, b: ChampRow) => number> = {
      games: (a, b) => b.games - a.games || b.rate - a.rate,
      wr: (a, b) => b.rate - a.rate || b.games - a.games,
      kda: (a, b) => b.ratio - a.ratio || b.games - a.games,
      cs: (a, b) => (b.cs ?? -1) - (a.cs ?? -1) || b.games - a.games,
      recent: (a, b) => b.lastPlayed.localeCompare(a.lastPlayed),
    };
    return [...rows].sort(by[sort]);
  }, [rows, sort]);
  const hasCs = rows.some((r) => r.cs !== undefined);

  return (
    <Card title="Champions" icon="user" pad={false} className="hi-champs" extra={<span className="hi-sub">{tf("{n} played · click to focus", { n: rows.length })}</span>}>
      <div className="hi-table-wrap">
        <table className="hi-table">
          <thead>
            <tr>
              <th className="hi-th-champ">{tx("Champion")}</th>
              <SortTh k="games" sort={sort} setSort={setSort} className="num">
                {tx("Games")}
              </SortTh>
              <SortTh k="wr" sort={sort} setSort={setSort}>
                {tx("Win rate||table header")}
              </SortTh>
              <SortTh k="kda" sort={sort} setSort={setSort} className="num">
                KDA
              </SortTh>
              {hasCs && (
                <SortTh k="cs" sort={sort} setSort={setSort} className="num hi-col-cs">
                  CS/min
                </SortTh>
              )}
              <th className="hi-col-aug">{tx("Top augment")}</th>
              <th className="hi-col-items">{tx("Core items||table header")}</th>
            </tr>
          </thead>
          <tbody>
            {(all ? sorted : sorted.slice(0, CHAMP_ROWS)).map((c) => {
              const ch = data.championsById.get(c.champion);
              const active = focus === c.champion;
              return (
                <tr
                  key={c.champion}
                  className={active ? "active" : ""}
                  tabIndex={0}
                  aria-selected={active}
                  onClick={() => onFocus(active ? undefined : c.champion)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onFocus(active ? undefined : c.champion);
                    }
                  }}
                >
                  <td>
                    <span className="hi-cell-champ">
                      <GameIcon src={ch?.icon} name={ch?.name ?? c.champion} size={30} />
                      <span>
                        <span className="hi-champ-name">{ch?.name ?? c.champion}</span>
                        <span className="hi-sub">{relativeDate(c.lastPlayed)}</span>
                      </span>
                    </span>
                  </td>
                  <td className="num tnum">{c.games}</td>
                  <td>
                    <span className="hi-cell-wr">
                      <WrBar rate={c.rate} />
                      <span className={`tnum hi-wr-num hi-${wrTone(c.rate)}`}>{winRate(c.rate)}</span>
                    </span>
                  </td>
                  <td className="num">
                    <span className="hi-kda-cell">
                      <span className="tnum">{kdaText(c.kills, c.deaths, c.assists)}</span>
                      <span className="hi-sub tnum">
                        {(c.kills / c.games).toFixed(1)}/{(c.deaths / c.games).toFixed(1)}/{(c.assists / c.games).toFixed(1)}
                      </span>
                    </span>
                  </td>
                  {hasCs && <td className="num tnum hi-col-cs">{c.cs !== undefined ? c.cs.toFixed(1) : <span className="hi-sub">—</span>}</td>}
                  <td className="hi-col-aug">{c.topAug ? <AugChip name={c.topAug} size="sm" /> : <span className="hi-sub">—</span>}</td>
                  <td className="hi-col-items">
                    <span className="hi-slots">
                      {c.topItems.length ? c.topItems.map((it) => <ItemIcon key={it.id} item={it} size={22} />) : <span className="hi-sub">—</span>}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sorted.length > CHAMP_ROWS && (
        <button type="button" className="hi-more-btn" onClick={() => setAll(!all)}>
          {all ? tx("Show fewer") : tf("Show all {n} champions", { n: sorted.length })}
        </button>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ best augments / items

function BestAugments({ games, scope }: { games: MatchRecord[]; scope: string }) {
  const rows = useMemo(
    () =>
      Object.entries(augmentStats(games))
        .filter(([, s]) => s.games >= 2)
        .map(([name, s]) => ({ name, ...s, rate: s.wins / s.games }))
        .sort((a, b) => b.rate - a.rate || b.games - a.games)
        .slice(0, 6),
    [games],
  );
  return (
    <Card title="Your best augments" icon="augments" className="hi-best" extra={<span className="hi-scope">{scope === "All champions" ? tx("All champions||history scope") : scope}</span>}>
      {rows.length === 0 ? (
        <p className="hi-sub no-margin">{scope === "All champions" ? tx("Augments show up here once you've taken one in at least 2 games.") : tf("Augments show up here once you've taken one in at least 2 games on {champion}.", { champion: scope })}</p>
      ) : (
        <ul className="hi-best-list">
          {rows.map((s) => (
            <li key={s.name}>
              <AugChip name={s.name} />
              <span className="hi-sub tnum">{tf("{n}g", { n: s.games })}</span>
              <WrBar rate={s.rate} />
              <span className={`tnum hi-wr-num hi-${wrTone(s.rate)}`}>{winRate(s.rate)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function BestItems({ games, data, scope }: { games: MatchRecord[]; data: StaticData; scope: string }) {
  const rows = useMemo(
    () =>
      Object.entries(itemStats(games))
        .map(([id, s]) => ({ it: data.items.get(Number(id)), ...s, rate: s.wins / s.games }))
        .filter((x): x is { it: Item; games: number; wins: number; rate: number } => rankableItem(x.it) && x.games >= 2)
        .sort((a, b) => b.rate - a.rate || b.games - a.games)
        .slice(0, 6),
    [games, data],
  );
  return (
    <Card title="Your best items" icon="build" className="hi-best" extra={<span className="hi-scope">{scope === "All champions" ? tx("All champions||history scope") : scope}</span>}>
      {rows.length === 0 ? (
        <p className="hi-sub no-margin">{tx("Finish an item in at least 2 games to see how it performs for you.")}</p>
      ) : (
        <ul className="hi-best-list hi-best-items">
          {rows.map((s) => (
            <li key={s.it.id}>
              <span className="hi-item-cell">
                <ItemIcon item={s.it} size={26} />
                <span className="hi-item-name">{s.it.name}</span>
              </span>
              <span className="hi-sub tnum">{tf("{n}g", { n: s.games })}</span>
              <WrBar rate={s.rate} />
              <span className={`tnum hi-wr-num hi-${wrTone(s.rate)}`}>{winRate(s.rate)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ matches

function MatchRow({ m, data, open, onToggle, onSummary }: { m: MatchRecord; data: StaticData; open: boolean; onToggle: () => void; onSummary: () => void }) {
  const ch = data.championsById.get(m.champion);
  const win = m.result === "Win";
  const ratio = kda(m.kills, m.deaths, m.assists);
  const csMin = gameCsPerMin(m);
  return (
    <li className={`hi-match ${win ? "hi-match-win" : "hi-match-loss"} ${open ? "open" : ""}`}>
      <button type="button" className="hi-match-row" onClick={onToggle} aria-expanded={open}>
        <span className="hi-m-result">
          <strong>{resultWord(win)}</strong>
          <span className="hi-sub">{relativeDate(m.date)}</span>
        </span>
        <span className="hi-m-champ">
          <GameIcon src={ch?.icon} name={ch?.name ?? m.champion} size={36} />
          <span>
            <span className="hi-champ-name">{ch?.name ?? m.champion}</span>
            <span className="hi-sub">
              {modeLabel(m.gameMode)} · {clock(m.durationSec)}
              {m.source === "client" && <span className="hi-src" title={tx("Imported from the League client's match history")}>{tx("Imported")}</span>}
            </span>
          </span>
        </span>
        <span className="hi-m-kda tnum">
          <span className="hi-m-kda-line">
            {m.kills} / <span className="hi-death">{m.deaths}</span> / {m.assists}
          </span>
          <span className="hi-sub">
            {ratio === "Perfect" ? tx("Perfect KDA") : `${ratio} KDA`}
            {csMin !== undefined && ` · ${csMin.toFixed(1)} CS/m`}
          </span>
        </span>
        <span className="hi-m-items">
          <ItemSlots data={data} ids={m.items} size={24} />
        </span>
        <span className="hi-m-augs">
          {m.augments.slice(0, 2).map((name) => (
            <span key={name} className={`hi-aug hi-aug-sm hi-rar-${findAugment(name)?.rarity ?? "silver"}`} title={name}>
              <span className={`rar-dot rar-dot-${findAugment(name)?.rarity ?? "silver"}`} />
              <span className="hi-aug-name">{name}</span>
            </span>
          ))}
          {m.augments.length > 2 && <span className="hi-more">+{m.augments.length - 2}</span>}
        </span>
        <span className="hi-m-chev" aria-hidden="true">
          <Icon name="chevronDown" size={16} />
        </span>
      </button>
      {open && (
        <div className="hi-match-detail">
          <div className="hi-md-sec">
            <span className="stat-label">{tx("Final build")}</span>
            <span className="hi-md-items">
              {m.items.length === 0 && <span className="hi-sub">{tx("No items recorded")}</span>}
              {m.items.filter((id) => data.items.has(id)).map((id, i) => {
                const it = data.items.get(id);
                return (
                  <span key={`${id}-${i}`} className="hi-md-item">
                    <ItemIcon item={it} name={tf("Item {id}", { id })} size={32} />
                    <span className="hi-md-item-name">{it?.name ?? tf("Item {id}", { id })}</span>
                  </span>
                );
              })}
            </span>
          </div>
          <div className="hi-md-sec">
            <span className="stat-label">{tx("Augments")}</span>
            <span className="hi-md-augs">{m.augments.length ? m.augments.map((a) => <AugChip key={a} name={a} />) : <span className="hi-sub">{tx("None recorded")}</span>}</span>
          </div>
          <div className="hi-md-sec">
            <span className="stat-label">{tx("Enemy team")}</span>
            <span className="hi-md-enemies">
              {m.enemies.length === 0 && <span className="hi-sub">{tx("Not recorded")}</span>}
              {m.enemies.map((id, i) => {
                const e = data.championsById.get(id);
                return (
                  <span key={`${id}-${i}`} className="hi-md-enemy" title={e?.name ?? id}>
                    <GameIcon src={e?.icon} name={e?.name ?? id} size={30} />
                    <span>{e?.name ?? id}</span>
                  </span>
                );
              })}
            </span>
          </div>
          {m.timeline && m.timeline.samples.length > 0 && (
            <div className="hi-md-sec hi-md-timeline">
              <span className="stat-label">{tx("Game timeline")}</span>
              <GameTimelinePanel timeline={m.timeline} data={data} compact final={m} />
            </div>
          )}
          <div className="hi-md-foot">
            <span className="hi-sub">{new Date(m.date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onSummary}>
              <Icon name="spark" size={14} />
              {tx("Game summary")}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

// ------------------------------------------------------------------ view

export function HistoryView() {
  const all = useApp((s) => s.history);
  const showClient = useApp((s) => s.settings.showClientGames);
  const clientCount = useMemo(() => all.filter((m) => m.source === "client").length, [all]);
  const history = useMemo(() => (showClient ? all : all.filter((m) => m.source !== "client")), [all, showClient]);
  const data = useApp((s) => s.data)!;
  const [mode, setMode] = useState<ModeFilter>("all");
  const [result, setResult] = useState<ResultFilter>("all");
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<string | undefined>();
  const [openId, setOpenId] = useState<string | null>(null);
  const [limit, setLimit] = useState(MATCH_PAGE);
  const [summary, setSummary] = useState<MatchRecord | null>(null);

  const modeCounts = useMemo(() => {
    const c: Partial<Record<GameModeKind, number>> = {};
    for (const m of history) {
      const k = modeFromGameMode(m.gameMode);
      if (k) c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [history]);
  const modes = (["mayhem", "aram", "sr", "arena"] as GameModeKind[]).filter((k) => modeCounts[k]);

  // Games matching mode + result (+ search); the champion focus narrows everything below the table.
  const base = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((m) => {
      if (mode !== "all" && modeFromGameMode(m.gameMode) !== mode) return false;
      if (result !== "all" && m.result !== result) return false;
      if (q && championMatchScore(q, { id: m.champion, name: champName(data, m.champion) }) <= 0) return false;
      return true;
    });
  }, [history, mode, result, query, data]);
  const games = useMemo(() => (focus ? base.filter((m) => m.champion === focus) : base), [base, focus]);
  // Champions played (in the current mode / result / search), most played first, for the filter.
  const champOptions = useMemo(() => {
    const c = new Map<string, number>();
    for (const m of base) c.set(m.champion, (c.get(m.champion) ?? 0) + 1);
    return [
      { value: "all", label: "All champions", hint: gamesWord(base.length) },
      ...[...c.entries()]
        .sort((a, b) => b[1] - a[1] || champName(data, a[0]).localeCompare(champName(data, b[0])))
        .map(([id, k]) => ({ value: id, label: champName(data, id), hint: gamesWord(k) })),
    ];
  }, [base, data]);
  const recent = useMemo(() => [...games].reverse(), [games]);
  const scope = focus ? champName(data, focus) : "All champions";

  useEffect(() => setLimit(MATCH_PAGE), [mode, result, query, focus, showClient]);
  // Drop a focus that no longer exists in the filtered set.
  useEffect(() => {
    if (focus && !base.some((m) => m.champion === focus)) setFocus(undefined);
  }, [base, focus]);

  const summaryModal = summary && (
    <PostGameSummary
      record={summary}
      onClose={() => setSummary(null)}
      onOpenHistory={() => setSummary(null)}
    />
  );

  if (!all.length) {
    return (
      <div className="view hi-view">
        <Card className="hi-empty-card">
          <Empty title="No games recorded yet" icon="history">
            <p className="no-margin">{tx("Nexis records every game automatically when it ends while the app is running — your champion, result, KDA, final items, augments and the enemy team.")}</p>
            <ul className="hi-empty-steps">
              <li>
                <Icon name="play" size={13} /> {tx("Play a game with Nexis open (ARAM: Mayhem, ARAM or Summoner's Rift)")}
              </li>
              <li>
                <Icon name="check" size={13} /> {tx("When it ends you'll get a summary, and it lands here")}
              </li>
              <li>
                <Icon name="tiers" size={13} /> {tx("After a few games you'll see your win rates, best augments and best items")}
              </li>
            </ul>
            <p className="hi-sub no-margin">{tx("Everything stays on this PC. Moving from another PC? Import a history export.")}</p>
            <div className="hi-empty-actions">
              <ImportPastButton />
              <ImportButton label="Import a backup" />
            </div>
          </Empty>
        </Card>
      </div>
    );
  }

  const filtersActive = mode !== "all" || result !== "all" || !!query || !!focus;
  const resetFilters = () => {
    setMode("all");
    setResult("all");
    setQuery("");
    setFocus(undefined);
    // Every game left is an imported one and they're hidden: resetting must show something.
    if (!history.length && !showClient) void actions.updateSettings({ showClientGames: true });
  };

  return (
    <div className="view hi-view">
      <div className="hi-toolbar">
        <div className="hi-filters">
          {modes.length > 0 && (
            <Segmented<ModeFilter>
              size="sm"
              label="Game mode"
              value={mode}
              onChange={setMode}
              options={[{ value: "all", label: "All modes" }, ...modes.map((k) => ({ value: k, label: MODE_SHORT[k], hint: `${tx(MODE_LABEL[k])} · ${gamesWord(modeCounts[k] ?? 0)}` }))]}
            />
          )}
          <Segmented<ResultFilter>
            size="sm"
            label="Result"
            value={result}
            onChange={setResult}
            options={[
              { value: "all", label: "All" },
              { value: "Win", label: "Wins" },
              { value: "Lose", label: "Losses" },
            ]}
          />
          <label className="search search-sm hi-search">
            <Icon name="search" size={14} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx("Search champion")} aria-label="Search champion" spellCheck={false} />
            {query && (
              <button type="button" className="hi-search-clear" onClick={() => setQuery("")} aria-label="Clear search">
                <Icon name="close" size={12} />
              </button>
            )}
          </label>
          <Dropdown
            className="hi-champ-filter"
            label="Champion"
            value={focus ?? "all"}
            options={champOptions}
            onChange={(v) => setFocus(v === "all" ? undefined : v)}
            trigger={
              <>
                {focus && <GameIcon src={data.championsById.get(focus)?.icon} name={scope} size={18} round />}
                <span className="tb-style-label">{tx("Champion")}</span>
                <span className="tb-style-value">{focus ? scope : tx("All")}</span>
              </>
            }
          />
        </div>
        <div className="hi-actions">
          {clientCount > 0 && (
            <label className="hi-client-toggle" title={tx("Games imported from the League client's match history")}>
              <input type="checkbox" checked={showClient} onChange={(e) => void actions.updateSettings({ showClientGames: e.target.checked })} />
              {`${tx("Imported games")} (${clientCount})`}
            </label>
          )}
          <HistoryMenu />
        </div>
      </div>

      {games.length === 0 ? (
        <Card>
          <Empty title="No games match these filters" icon="search">
            <button type="button" className="btn btn-sm btn-ghost" onClick={resetFilters}>
              {tx("Reset filters")}
            </button>
          </Empty>
        </Card>
      ) : (
        <>
          <div className="hi-top">
            <div className="hi-summary-wrap">
              <SummaryCard games={games} data={data} />
            </div>
            <TrendChart games={games} data={data} />
          </div>

          <div className="hi-grid">
            <ChampionTable games={base} data={data} focus={focus} onFocus={setFocus} />
            <div className="hi-side">
              <BestAugments games={games} scope={scope} />
              <BestItems games={games} data={data} scope={scope} />
            </div>
          </div>

          <Card
            title="Matches"
            icon="history"
            pad={false}
            className="hi-matches-card"
            extra={
              <span className="hi-sub">
                {gamesWord(games.length)}
                {filtersActive ? ` · ${tx("filtered")}` : ""}
              </span>
            }
          >
            <ul className="hi-matches">
              {recent.slice(0, limit).map((m) => (
                <MatchRow key={m.id} m={m} data={data} open={openId === m.id} onToggle={() => setOpenId(openId === m.id ? null : m.id)} onSummary={() => setSummary(m)} />
              ))}
            </ul>
            {recent.length > limit && (
              <button type="button" className="hi-more-btn" onClick={() => setLimit(limit + MATCH_PAGE)}>
                {recent.length - limit === 1 ? tx("Show more · 1 older game") : tf("Show more · {n} older games", { n: recent.length - limit })}
              </button>
            )}
          </Card>
        </>
      )}
      {summaryModal}
    </div>
  );
}
