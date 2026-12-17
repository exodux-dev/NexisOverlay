// Profile: your games recorded on this PC (header with totals, Overview by day, a page per match,
// Champion pool and Form). Match history management (export, backup, import, clear) is in the header menu.

import * as bridge from "../bridge";
import { tf, t as tx } from "../i18n";
import { historyCsv, historyTsv } from "../engine/historyExport";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { actions, getState, MODE_LABEL, myOpggLink, useApp, type GameModeKind } from "../app/store";
import { copyOpggLink } from "../ui/opggLink";
import { gameCsPerMin } from "../engine/farm";
import { parseHistoryImport } from "../engine/history";
import { matchMode } from "../engine/mode";
import { formSeries, groupByDay, matchAwards, MODE_ORDER, profileTotals, type DayGroup } from "../engine/profile";
import type { MatchRecord, StaticData } from "../engine/types";
import { Card, Empty, Segmented } from "../ui/controls";
import { clock, winRate } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon, type IconName } from "../ui/icons";
import { createPortal } from "react-dom";
import { Dropdown } from "../ui/Dropdown";
import { toast } from "../ui/Toasts";
import { useDialogFocus } from "../ui/useDialogFocus";
import { PostGameSummary } from "./PostGame";
import { ProfileForm } from "./ProfileForm";
import { ProfileMatch } from "./ProfileMatch";
import { onProfileMatch, takeProfileMatch } from "./profileNav";
import { AugIcons, AwardBadges, champName, ChampionPool, gamesWord, ItemSlots, kdaText, MODE_SHORT, modeLabel, ratioText, resultWord, uiLocale, wl, wrTone } from "./profileParts";
import { PageHeader } from "../ui/PageHeader";
import "./history.css";
import "./profile.css";

type ModeFilter = "all" | GameModeKind;
type ResultFilter = "all" | "Win" | "Lose";
type SubTab = "overview" | "pool" | "form";

/** Matches shown at first (and added by each "Show more"). */
const MATCH_PAGE = 30;

// ------------------------------------------------------------------ export / import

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

// ------------------------------------------------------------------ manage history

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

// ------------------------------------------------------------------ header

/** Your name and totals, Copy OP.GG link and Manage history. */
/** A slim win-rate line of your last 20 games under the totals; the Form tab has the full chart. */
function HeaderTrend({ games, onOpen }: { games: MatchRecord[]; onOpen: () => void }) {
  const series = useMemo(() => formSeries(games, "wr", 20), [games]);
  const pts = series.points;
  if (pts.length < 3) return null;
  const W = 240;
  const H = 34;
  const x = (i: number) => 2 + (i / (pts.length - 1)) * (W - 4);
  const y = (v: number) => 3 + (1 - v) * (H - 12);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const last = pts[pts.length - 1].value;
  const first = pts[0].value;
  const dir = last - first > 0.04 ? "up" : last - first < -0.04 ? "down" : "flat";
  return (
    <button type="button" className="pf-trend" onClick={onOpen} title={tx("Open the Form tab")}>
      <span className="pf-trend-text">
        <span className="pf-trend-k">{tf("Last {n} games", { n: pts.length })}</span>
        <span className={`pf-trend-v tnum hi-${wrTone(last)}`}>
          {winRate(last)} <span className={`pf-trend-dir pf-trend-${dir}`}>{dir === "up" ? "▲" : dir === "down" ? "▼" : "•"}</span>
        </span>
      </span>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="pf-trend-svg" aria-label={tf("Rolling win rate, currently {wr}", { wr: winRate(last) })} role="img">
        <line x1={0} x2={W} y1={y(0.5)} y2={y(0.5)} className="hi-grid-mid" />
        <path d={line} className="hi-line" />
        {pts.map((p, i) => (
          <rect key={p.id} x={x(i) - 1} y={H - 5} width={2} height={5} rx={1} className={p.win ? "hi-tick-w" : "hi-tick-l"} />
        ))}
      </svg>
      <Icon name="chevron" size={13} className="pf-trend-go" />
    </button>
  );
}

function ProfileHeader({ games, data, onForm }: { games: MatchRecord[]; data: StaticData; onForm: () => void }) {
  const riotId = useApp((s) => s.settings.myRiotId);
  const region = useApp((s) => s.settings.myRegion);
  const streamer = useApp((s) => s.settings.streamerMode);
  const opgg = useApp((s) => myOpggLink(s.settings));
  const totals = useMemo(() => profileTotals(games), [games]);
  // Your most played champion as the profile picture.
  const top = useMemo(() => {
    const c = new Map<string, number>();
    for (const m of games) c.set(m.champion, (c.get(m.champion) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  }, [games]);
  const [name, tag] = (riotId ?? "").split("#");
  const topChamp = top ? data.championsById.get(top) : undefined;
  return (
    <section className="card pf-head" aria-label={tx("Profile")}>
      <div className="pf-id">
        <GameIcon src={topChamp?.icon} name={topChamp?.name ?? "?"} size={48} className="pf-avatar" />
        <div className="pf-id-text">
          <h2 className="pf-name">
            {streamer ? (
              <span className="pf-name-hidden">{tx("Name hidden")}</span>
            ) : riotId ? (
              <>
                {name}
                {tag && <span className="pf-tag">#{tag}</span>}
              </>
            ) : (
              tx("Your profile")
            )}
            {region && <span className="pf-region">{region.toUpperCase()}</span>}
          </h2>
          <span className="hi-sub">{riotId || streamer ? tx("Games recorded on this PC") : tx("Your Riot ID shows here after your first game with Nexis open.")}</span>
        </div>
        <div className="pf-head-actions">
          {opgg && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyOpggLink(opgg)} title={tx("Copy the link to your OP.GG profile")}>
              <Icon name="external" size={14} />
              {tx("Copy OP.GG link")}
            </button>
          )}
          <HistoryMenu />
        </div>
      </div>
      <dl className="pf-totals">
        <div>
          <dt>{tx("Games")}</dt>
          <dd className="tnum">{totals.games}</dd>
        </div>
        <div>
          <dt>{tx("W-L")}</dt>
          <dd className="tnum">
            <span className="hi-good">{totals.wins}</span>
            <span className="pf-dash">-</span>
            <span className="hi-bad">{totals.losses}</span>
          </dd>
        </div>
        <div>
          <dt>{tx("Win rate")}</dt>
          <dd className={`tnum hi-${wrTone(totals.winRate)}`}>{winRate(totals.winRate)}</dd>
        </div>
        <div>
          <dt>KDA</dt>
          <dd className="tnum">
            {totals.deaths === 0 ? tx("Perfect") : ratioText(totals.kda)}
            <span className="hi-sub">
              {(totals.kills / Math.max(1, totals.games)).toFixed(1)} / {(totals.deaths / Math.max(1, totals.games)).toFixed(1)} / {(totals.assists / Math.max(1, totals.games)).toFixed(1)}
            </span>
          </dd>
        </div>
        <div>
          <dt>{tx("Most played||mode")}</dt>
          <dd className="pf-total-mode">
            {totals.mostPlayed ? tx(MODE_LABEL[totals.mostPlayed.mode]) : "—"}
            {totals.mostPlayed && <span className="hi-sub">{gamesWord(totals.mostPlayed.games)}</span>}
          </dd>
        </div>
        <div className="hi-sum-cs" title={totals.csPerMin ? (totals.csPerMin.games === 1 ? tx("Average over 1 game with a recorded timeline") : tf("Average over {n} games with a recorded timeline", { n: totals.csPerMin.games })) : undefined}>
          <dt>{tx("CS / min")}</dt>
          <dd className="tnum">{totals.csPerMin ? totals.csPerMin.perMin.toFixed(1) : "—"}</dd>
        </div>
      </dl>
      <HeaderTrend games={games} onOpen={onForm} />
    </section>
  );
}

// ------------------------------------------------------------------ overview

function dayLabel(g: DayGroup): string {
  if (g.daysAgo === 0) return tx("Today");
  if (g.daysAgo === 1) return tx("Yesterday");
  const [y, m, d] = g.day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(uiLocale(), {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
}

/** "Today · 3W 1L (75%) · 4.1 KDA". */
function dayHeader(g: DayGroup): string {
  const n = g.wins + g.losses;
  return `${dayLabel(g)} · ${wl(g.wins, g.losses)} (${Math.round((g.wins / n) * 100)}%) · ${tf("{kda} KDA", { kda: ratioText(g.kda) })}`;
}

function MatchCard({ m, data, history, onOpen }: { m: MatchRecord; data: StaticData; history: MatchRecord[]; onOpen: () => void }) {
  const ch = data.championsById.get(m.champion);
  const win = m.result === "Win";
  const csMin = gameCsPerMin(m);
  const name = ch?.name ?? m.champion;
  const awards = useMemo(() => matchAwards(m, history), [m, history]);
  const time = new Date(m.date).toLocaleTimeString(uiLocale(), { hour: "numeric", minute: "2-digit" });
  return (
    <li className={`hi-match ${win ? "hi-match-win" : "hi-match-loss"}`}>
      <button type="button" className="hi-match-row pf-card" data-match={m.id} onClick={onOpen} aria-label={tf("{result} on {champion}, {kda}. Open match", { result: resultWord(win), champion: name, kda: `${m.kills}/${m.deaths}/${m.assists}` })}>
        <span className="hi-m-result">
          <strong>{resultWord(win)}</strong>
          <span className="hi-sub tnum">{time}</span>
        </span>
        <span className="hi-m-champ">
          <GameIcon src={ch?.icon} name={name} size={38} />
          <span>
            <span className="hi-champ-name">{name}</span>
            <span className="hi-sub">
              {modeLabel(m)} · {clock(m.durationSec)}
              {m.source === "client" && (
                <span className="hi-src" title={tx("Imported from the League client's match history")}>
                  {tx("Imported")}
                </span>
              )}
            </span>
          </span>
        </span>
        <span className="hi-m-kda tnum">
          <span className="hi-m-kda-line">
            {m.kills} / <span className="hi-death">{m.deaths}</span> / {m.assists}
          </span>
          <span className="hi-sub">
            {m.deaths === 0 ? tx("Perfect KDA") : tf("{kda} KDA", { kda: kdaText(m.kills, m.deaths, m.assists) })}
            {csMin !== undefined && ` · ${tf("{n} CS/min", { n: csMin.toFixed(1) })}`}
          </span>
        </span>
        <span className="hi-m-items">
          <ItemSlots data={data} ids={m.items} size={24} />
        </span>
        <span className="pf-m-extra">
          <AugIcons names={m.augments} size={22} />
          <AwardBadges awards={awards} champion={name} />
        </span>
        <span className="hi-m-chev" aria-hidden="true">
          <Icon name="chevron" size={16} />
        </span>
      </button>
    </li>
  );
}

function ImportedToggle({ count }: { count: number }) {
  const showClient = useApp((s) => s.settings.showClientGames);
  if (!count) return null;
  return (
    <label className="hi-client-toggle" title={tx("Games imported from the League client's match history")}>
      <input type="checkbox" checked={showClient} onChange={(e) => void actions.updateSettings({ showClientGames: e.target.checked })} />
      {`${tx("Imported games")} (${count})`}
    </label>
  );
}

interface Filters {
  mode: ModeFilter;
  result: ResultFilter;
  champion?: string;
}

function Overview({
  history,
  all,
  clientCount,
  data,
  filters,
  setFilters,
  limit,
  setLimit,
  onOpen,
}: {
  history: MatchRecord[];
  all: MatchRecord[];
  clientCount: number;
  data: StaticData;
  filters: Filters;
  setFilters: (f: Filters) => void;
  limit: number;
  setLimit: (n: number) => void;
  onOpen: (id: string) => void;
}) {
  const showClient = useApp((s) => s.settings.showClientGames);
  const { mode, result, champion } = filters;
  const modeCounts = useMemo(() => {
    const c: Partial<Record<GameModeKind, number>> = {};
    for (const m of history) {
      const k = matchMode(m);
      if (k) c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [history]);
  const modes = MODE_ORDER.filter((k) => modeCounts[k]);
  // Mode + result; the champion list follows them.
  const base = useMemo(() => history.filter((m) => (mode === "all" || matchMode(m) === mode) && (result === "all" || m.result === result)), [history, mode, result]);
  const games = useMemo(() => (champion ? base.filter((m) => m.champion === champion) : base), [base, champion]);
  const champOptions = useMemo(() => {
    const c = new Map<string, number>();
    for (const m of base) c.set(m.champion, (c.get(m.champion) ?? 0) + 1);
    return [
      { value: "all", label: tx("All champions"), hint: gamesWord(base.length) },
      ...[...c.entries()]
        .sort((a, b) => b[1] - a[1] || champName(data, a[0]).localeCompare(champName(data, b[0])))
        .map(([id, k]) => ({ value: id, label: champName(data, id), hint: gamesWord(k) })),
    ];
  }, [base, data]);
  const recent = useMemo(() => [...games].sort((a, b) => b.date.localeCompare(a.date)), [games]);
  const days = useMemo(() => groupByDay(recent.slice(0, limit)), [recent, limit]);
  // Day headers count the whole day, not just the games shown so far.
  const dayTotals = useMemo(() => new Map(groupByDay(recent).map((g) => [g.day, g])), [recent]);
  const filtersActive = mode !== "all" || result !== "all" || !!champion;
  const resetFilters = () => {
    setFilters({ mode: "all", result: "all" });
    // Every game left is an imported one and they're hidden: resetting must show something.
    if (!history.length && !showClient) void actions.updateSettings({ showClientGames: true });
  };
  const champLabel = champion ? champName(data, champion) : undefined;

  return (
    <>
      <div className="hi-toolbar pf-filterbar">
        <div className="hi-filters">
          {modes.length > 0 && (
            <Segmented<ModeFilter>
              size="sm"
              label="Game mode"
              value={mode}
              onChange={(v) => setFilters({ ...filters, mode: v })}
              options={[{ value: "all", label: "All modes" }, ...modes.map((k) => ({ value: k, label: MODE_SHORT[k], hint: `${tx(MODE_LABEL[k])} · ${gamesWord(modeCounts[k] ?? 0)}` }))]}
            />
          )}
          <Segmented<ResultFilter>
            size="sm"
            label="Result"
            value={result}
            onChange={(v) => setFilters({ ...filters, result: v })}
            options={[
              { value: "all", label: "All" },
              { value: "Win", label: "Wins" },
              { value: "Lose", label: "Losses" },
            ]}
          />
          <Dropdown
            className="hi-champ-filter"
            label="Champion"
            value={champion ?? "all"}
            options={champOptions}
            onChange={(v) => setFilters({ ...filters, champion: v === "all" ? undefined : v })}
            trigger={
              <>
                {champion && <GameIcon src={data.championsById.get(champion)?.icon} name={champLabel ?? champion} size={18} round />}
                <span className="tb-style-label">{tx("Champion")}</span>
                <span className="tb-style-value">{champLabel ?? tx("All")}</span>
              </>
            }
          />
          <ImportedToggle count={clientCount} />
        </div>
        {filtersActive && games.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm pf-reset" onClick={resetFilters}>
            <Icon name="close" size={12} />
            {tx("Reset filters")}
          </button>
        )}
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
        <div className="pf-days">
          {days.map((g) => (
            <section key={g.day} className="card card-flush pf-day" aria-label={dayLabel(g)}>
              <header className="pf-day-head">
                <h3>{dayHeader(dayTotals.get(g.day) ?? g)}</h3>
              </header>
              <ul className="hi-matches">
                {g.games.map((m) => (
                  <MatchCard key={m.id} m={m} data={data} history={all} onOpen={() => onOpen(m.id)} />
                ))}
              </ul>
            </section>
          ))}
          {recent.length > limit && (
            <button type="button" className="btn btn-ghost pf-more" onClick={() => setLimit(limit + MATCH_PAGE)}>
              {recent.length - limit === 1 ? tx("Show more · 1 older game") : tf("Show more · {n} older games", { n: recent.length - limit })}
            </button>
          )}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ view

const SUB_TABS: Array<{ id: SubTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "pool", label: "Champion pool" },
  { id: "form", label: "Form" },
];

export function HistoryView() {
  const all = useApp((s) => s.history);
  const showClient = useApp((s) => s.settings.showClientGames);
  const clientCount = useMemo(() => all.filter((m) => m.source === "client").length, [all]);
  const history = useMemo(() => (showClient ? all : all.filter((m) => m.source !== "client")), [all, showClient]);
  const data = useApp((s) => s.data)!;
  // The tab opened last (remembered across restarts in ui.json).
  const stored = useApp((s) => s.profileTab);
  const sub: SubTab = SUB_TABS.some((t) => t.id === stored) ? (stored as SubTab) : "overview";
  const setSub = (t: SubTab) => actions.setProfileTab(t);
  const [filters, setFilters] = useState<Filters>({ mode: "all", result: "all" });
  const [limit, setLimit] = useState(MATCH_PAGE);
  const [openId, setOpenId] = useState<string | null>(() => takeProfileMatch());
  const [summary, setSummary] = useState<MatchRecord | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // Where the list was when a match was opened: Back returns there, focus on that match.
  const back = useRef<{ top: number; id: string } | null>(null);
  const scroller = () => root.current?.closest<HTMLElement>(".content") ?? null;

  useEffect(() => onProfileMatch((id) => {
    back.current = null;
    setSummary(null);
    setOpenId(id);
  }), []);
  useEffect(() => setLimit(MATCH_PAGE), [filters, showClient]);

  const open = openId ? all.find((m) => m.id === openId) : undefined;
  // A match asked for that isn't in history (e.g. the demo's game): stay on the list.
  useEffect(() => {
    if (openId && !open) setOpenId(null);
  }, [openId, open]);

  useLayoutEffect(() => {
    const sc = scroller();
    if (open) {
      sc?.scrollTo({ top: 0 });
      return;
    }
    const b = back.current;
    if (!b) return;
    back.current = null;
    if (sc) sc.scrollTop = b.top;
    root.current?.querySelector<HTMLElement>(`[data-match="${CSS.escape(b.id)}"]`)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.id]);

  const openMatch = (id: string) => {
    back.current = { top: scroller()?.scrollTop ?? 0, id };
    setOpenId(id);
  };
  const closeMatch = () => {
    if (!back.current && openId) back.current = { top: 0, id: openId };
    setOpenId(null);
  };

  const summaryModal = summary && <PostGameSummary record={summary} onClose={() => setSummary(null)} onOpenHistory={() => setSummary(null)} />;

  if (!all.length) {
    return (
      <div className="view hi-view" ref={root}>
        <PageHeader title="Profile" sub="Your recorded games, champion pool and form, kept on this PC." />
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
                <Icon name="tiers" size={13} /> {tx("After a few games you'll see your win rates, champion pool, form and awards")}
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

  if (open) {
    return (
      <div className="view hi-view pf-view" ref={root}>
        <ProfileMatch record={open} history={all} data={data} onBack={closeMatch} onSummary={() => setSummary(open)} />
        {summaryModal}
      </div>
    );
  }

  return (
    <div className="view hi-view pf-view" ref={root}>
      <ProfileHeader games={history} data={data} onForm={() => setSub("form")} />
      <div className="pf-subtabs" role="tablist" aria-label={tx("Profile sections")}>
        {SUB_TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={sub === t.id} className={`pf-subtab ${sub === t.id ? "active" : ""}`} data-sub={t.id} onClick={() => setSub(t.id)}>
            {tx(t.label)}
          </button>
        ))}
      </div>
      {sub === "overview" && (
        <Overview history={history} all={all} clientCount={clientCount} data={data} filters={filters} setFilters={setFilters} limit={limit} setLimit={setLimit} onOpen={openMatch} />
      )}
      {sub === "pool" && history.length > 0 && (
        <ChampionPool
          games={history}
          data={data}
          onPick={(champion, mode) => {
            setFilters({ mode: mode ?? "all", result: "all", champion });
            setSub("overview");
          }}
        />
      )}
      {sub === "form" && history.length > 0 && <ProfileForm games={history} data={data} />}
      {sub !== "overview" && history.length === 0 && (
        <Card>
          <Empty title="Only imported games are recorded, and they're hidden" icon="search">
            <ImportedToggle count={clientCount} />
          </Empty>
        </Card>
      )}
      {summaryModal}
    </div>
  );
}
