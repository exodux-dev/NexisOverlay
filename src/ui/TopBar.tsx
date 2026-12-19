import { useState } from "react";
import { t as tx } from "../i18n";
import { useId, type MouseEvent } from "react";
import { MODE_LABEL, actions, getState, useApp, type Derived, type GameModeKind } from "../app/store";
import { openUrl, setMiniMode, startDrag } from "../bridge";
import type { Playstyle } from "../engine/types";
import { Kbd } from "./controls";
import { Dropdown, type DropdownOption } from "./Dropdown";
import { ARCHETYPE_LABEL, PLAYSTYLES, clock, gold } from "./format";
import { GameIcon } from "./GameIcon";
import { Icon } from "./icons";
import { WindowMenu, toggleCompact } from "./WindowControls";

const MODE: Record<Derived["mode"], { label: string; cls: string }> = {
  live: { label: "Live", cls: "mode-live" },
  demo: { label: "Demo", cls: "mode-demo" },
  champselect: { label: "Champ select", cls: "mode-cs" },
  explore: { label: "Explore", cls: "mode-explore" },
};

/** Drag the top bar to move the window; double-click toggles Compact ⇄ Standard. */
export function dragWindow(e: MouseEvent<HTMLElement>) {
  if (e.button !== 0) return;
  if ((e.target as HTMLElement).closest("button, input, select, a, label, [role=radiogroup], [role=dialog], [role=listbox]")) return;
  if (getState().settings.windowLocked) return;
  if (e.detail === 2) return toggleCompact();
  void startDrag();
}

/** The Nexis hexagon mark (gradient ids are unique per instance). */
export function LogoMark({ size = 20 }: { size?: number }) {
  const id = `nx-g${useId().replace(/:/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="logo-mark">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5eead4" />
          <stop offset="1" stopColor="#0d9488" />
        </linearGradient>
      </defs>
      <path d="M12 2l8.66 5v10L12 22l-8.66-5V7z" fill={`url(#${id})`} opacity="0.18" />
      <path d="M12 2l8.66 5v10L12 22l-8.66-5V7z" fill="none" stroke={`url(#${id})`} strokeWidth="1.6" />
      <path d="M8.5 16V8l7 8V8" fill="none" stroke="#5eead4" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="logo" aria-label="Nexis">
      <LogoMark />
      <span className="logo-word">NEXIS</span>
    </span>
  );
}

const MODE_COLOR: Record<GameModeKind, string> = { mayhem: "#f472b6", aram: "#60a5fa", arena: "#fbbf24", sr: "#34d399" };
const MODE_ICON: Record<GameModeKind, "spark" | "build" | "star" | "shield"> = { mayhem: "spark", aram: "build", arena: "star", sr: "shield" };
const MODE_OPTIONS: DropdownOption<"auto" | GameModeKind>[] = [
  { value: "auto", label: "Auto-detect", hint: "Follows your queue: champ select and games switch it for you" },
  { value: "mayhem", label: "ARAM: Mayhem", dot: MODE_COLOR.mayhem },
  { value: "aram", label: "ARAM", dot: MODE_COLOR.aram },
  { value: "arena", label: "Arena", hint: "2v2v2v2", dot: MODE_COLOR.arena },
  { value: "sr", label: "Summoner's Rift", hint: "Normal / Ranked", dot: MODE_COLOR.sr },
];

/** Game mode: follows your queue automatically, or can be set by hand. Big and colored so it's
 *  always clear which mode Nexis is showing. */
function ModeSelect({ d }: { d: Derived }) {
  const pref = useApp((s) => s.settings.mode);
  const how = pref === "auto" ? (d.gameModeDetected ? "Auto" : "Last played") : "Set by you";
  return (
    <Dropdown
      className="tb-mode"
      data-mode={d.gameMode}
      label="Game mode"
      value={pref}
      options={MODE_OPTIONS}
      onChange={(v) => void actions.setMode(v)}
      title={pref === "auto" ? (d.gameModeDetected ? "Detected from your queue" : "Last detected mode: follows your queue automatically") : "Set in this menu"}
      trigger={
        <>
          <span className="tb-mode-icon">
            <Icon name={MODE_ICON[d.gameMode]} size={14} />
          </span>
          <span className="tb-mode-text">
            <span className="tb-mode-kicker">{`${tx("Mode")} · ${tx(how)}`}</span>
            <span className="tb-mode-name">{MODE_LABEL[d.gameMode]}</span>
          </span>
        </>
      }
    />
  );
}

/** Playstyle: a compact labeled dropdown. */
function PlaystyleSelect() {
  const value = useApp((s) => s.settings.playstyle);
  const current = PLAYSTYLES.find((p) => p.value === value);
  return (
    <Dropdown<Playstyle>
      className="tb-style"
      label="Playstyle"
      value={value}
      align="right"
      options={PLAYSTYLES}
      onChange={(playstyle) => void actions.updateSettings({ playstyle })}
      title={current?.hint}
      trigger={
        <>
          <span className="tb-style-label">{tx("Playstyle")}</span>
          <span className="tb-style-value">{tx(current?.label ?? value)}</span>
        </>
      }
    />
  );
}

/** Shown when a newer release is out: what changed, and a link to the latest release. */
function UpdatePill() {
  const update = useApp((s) => s.update);
  const [open, setOpen] = useState(false);
  if (!update) return null;
  return (
    <span className="update-wrap">
      <button type="button" className="update-pill" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={`Nexis ${update.version} ${tx("is available")}`}>
        <span className="update-dot" />
        {tx("Update")}
      </button>
      {open && (
        <div className="update-panel" role="dialog" aria-label="Update available">
          <strong>{`Nexis ${update.version}`}</strong>
          {update.changes.length > 0 && (
            <ul>
              {update.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          <p className="dim small">{tx("Download NexisOverlay-portable.zip from the release page, close Nexis and unzip it over this folder. Your settings and history stay as they are.")}</p>
          <div className="update-actions">
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>
              {tx("Later")}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void openUrl(update.url)}>
              {tx("Open release page")}
            </button>
          </div>
        </div>
      )}
    </span>
  );
}

/** Your last recorded game's post-game summary (when it didn't open by itself, or was closed). */
function LastGameButton() {
  const has = useApp((s) => s.history.length > 0);
  const open = useApp((s) => !!s.postGame);
  if (!has) return null;
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost tb-lastgame"
      onClick={actions.openLastGame}
      disabled={open}
      title={tx("Last game stats")}
      aria-label={tx("Last game stats")}
    >
      <Icon name="history" size={13} />
      <span className="tb-lastgame-label">{tx("Last game")}</span>
    </button>
  );
}

/** During champ select: shrink back to the pick bar over the League client. */
function PickBarButton() {
  const on = useApp((s) => !!s.champSelect && s.settings.autoShowChampSelect && !s.settings.champSelectFull);
  if (!on) return null;
  return (
    <button type="button" className="btn btn-sm btn-ghost tb-pickbar" onClick={() => void setMiniMode(true)} title={tx("Shrink back to the pick bar over the League client")}>
      <Icon name="window" size={13} />
      <span className="tb-pickbar-label">{tx("Pick bar")}</span>
    </button>
  );
}

export function TopBar({ derived }: { derived: Derived | null }) {
  const settings = useApp((s) => s.settings);
  const mode = derived?.mode;
  const game = derived?.game;
  const champ = derived?.baseChampion;
  const styled = derived?.champion;
  const inGame = mode === "live" || mode === "demo";

  return (
    <header className={`topbar ${settings.windowLocked ? "locked" : ""}`} onMouseDown={dragWindow}>
      <Logo />
      {mode && (
        <span className={`mode-chip ${MODE[mode].cls}`}>
          <span className="mode-dot" />
          {tx(MODE[mode].label)}
        </span>
      )}
      {derived && <ModeSelect d={derived} />}
      {champ && (
        <div className="tb-champ">
          <GameIcon src={champ.icon} name={champ.name} size={30} round />
          <div className="tb-champ-text">
            <span className="tb-champ-name">{champ.name}</span>
            <span className="tb-champ-arch">
              {derived && derived.variants.length > 1 && derived.variant ? derived.variant.label : ARCHETYPE_LABEL[(styled ?? champ).archetype]}
            </span>
          </div>
        </div>
      )}
      {inGame && game && (
        <div className="tb-stats">
          <span className="tb-stat" title={tx("Game time")}>
            <Icon name="history" size={14} />
            {clock(game.gameTime)}
          </span>
          <span className="tb-stat tb-gold" title={tx("Current gold")}>
            <Icon name="coin" size={14} />
            {gold(game.gold)}
          </span>
        </div>
      )}
      <div className="tb-spacer" />
      {derived && <PlaystyleSelect />}
      <UpdatePill />
      <PickBarButton />
      <LastGameButton />
      <WindowMenu />
      <span className="tb-hint" title={tx("Show / hide the overlay")}>
        <span className="tb-hint-label">{tx("Show / hide")}</span>
        <Kbd>{settings.hotkeyToggle}</Kbd>
      </span>
      <button type="button" className="icon-btn tb-close" onClick={actions.hide} title={tx("Hide overlay")} aria-label="Hide overlay">
        <Icon name="close" size={16} />
      </button>
    </header>
  );
}
