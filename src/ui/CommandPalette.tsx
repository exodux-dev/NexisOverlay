// Ctrl+K command palette: jump to any champion, tab, mode or setting from the keyboard.

import { championMatchScore } from "../engine/championSearch";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MODE_LABEL, THEME_PRESETS, actions, useApp, type GameModeKind, type Tab, type ThemePreset } from "../app/store";
import { norm } from "../engine/text";
import { GameIcon } from "./GameIcon";
import { Icon, type IconName } from "./icons";
import { tf, t as tx } from "../i18n";
import "./command-palette.css";

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: "Champions" | "Go to" | "Mode" | "Actions" | "Theme";
  icon?: IconName;
  image?: string;
  keywords?: string;
  run: () => void;
}

const TABS: Array<{ tab: Tab; label: string; icon: IconName; keywords?: string }> = [
  { tab: "live", label: "Live game", icon: "play", keywords: "Live game Champ select" },
  { tab: "home", label: "Home", icon: "home" },
  { tab: "build", label: "Champions", icon: "build", keywords: "Champions Build" },
  { tab: "augments", label: "Augments", icon: "augments" },
  { tab: "guide", label: "Guide", icon: "book" },
  { tab: "tiers", label: "Tier list", icon: "tiers" },
  { tab: "enemies", label: "Players", icon: "enemies" },
  { tab: "history", label: "Profile", icon: "history", keywords: "Profile History" },
  { tab: "overlays", label: "Overlays", icon: "layers", keywords: "Overlays HUD in-game badges pick bar Discord" },
  { tab: "settings", label: "Settings", icon: "settings" },
];

function score(cmd: Command, q: string): number {
  if (!q) return cmd.group === "Champions" ? 0 : 1;
  // Champions: the same guessing as every other champion search ("yas", "mf", typos).
  if (cmd.group === "Champions") {
    const s = championMatchScore(q, { id: cmd.keywords ?? cmd.label, name: cmd.label });
    return s > 0 ? s : -1;
  }
  const label = norm(cmd.label);
  const kw = norm(cmd.keywords ?? "");
  if (label === q) return 100;
  if (label.startsWith(q)) return 80 - label.length * 0.01;
  if (label.includes(q)) return 60;
  if (kw.includes(q)) return 40;
  // subsequence match ("mlph" → malphite)
  let i = 0;
  for (const ch of label) if (ch === q[i]) i++;
  return i === q.length ? 20 : -1;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const champions = useApp((s) => s.data?.champions ?? []);
  const demo = useApp((s) => !!s.demoStage);
  // Labels are translated when the list is built; English labels stay searchable as keywords.
  const lang = useApp((s) => s.settings.language);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQ("");
        setSel(0);
        setOpen((o) => !o);
      } else if (e.key === "Escape" && document.querySelector(".cp") && !input.current?.contains(e.target as Node)) {
        // Open but focus is elsewhere (clicked outside): Esc still closes it.
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Focus the search box as it mounts (before the next key event), so keys typed right after
  // Ctrl+K land in it instead of the page.
  useLayoutEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const close = (fn: () => void) => () => {
      fn();
      setOpen(false);
    };
    const out: Command[] = [];
    for (const t of TABS) out.push({ id: `tab:${t.tab}`, group: "Go to", label: tx(t.label), keywords: t.keywords ?? t.label, icon: t.icon, run: close(() => actions.setTab(t.tab)) });
    const modes: Array<["auto" | GameModeKind, string]> = [
      ["auto", "Auto-detect mode"],
      ...(Object.keys(MODE_LABEL) as GameModeKind[]).map((m) => [m, MODE_LABEL[m]] as ["auto" | GameModeKind, string]),
    ];
    for (const [m, label] of modes)
      out.push({
        id: `mode:${m}`,
        group: "Mode",
        label: `${tx("Mode")}: ${tx(label)}`,
        icon: "spark",
        keywords: `queue game mode aram mayhem normal ranked rift ${label}`,
        run: close(() => void actions.setMode(m)),
      });
    const act = (id: string, label: string, icon: IconName, keywords: string, run: () => void) =>
      out.push({ id, group: "Actions", label: tx(label), icon, keywords: `${keywords} ${label}`, run: close(run) });
    act("act:refresh", "Refresh stats now", "history", "update data reload", () => void actions.refreshData());
    act("act:demo", demo ? "Turn off demo game" : "Try the demo game", "play", "sample example", () => actions.setDemo(!demo));
    act("act:scan", "Scan screen for augments", "augments", "ocr detect", () => void actions.scan());
    act("act:hide", "Hide overlay", "close", "", () => actions.hide());
    for (const [key, p] of Object.entries(THEME_PRESETS))
      out.push({
        id: `theme:${key}`,
        group: "Theme",
        label: `${tx("Theme")}: ${p.label}`,
        icon: "spark",
        keywords: "appearance color theme",
        run: close(() => void actions.updateTheme({ preset: key as ThemePreset })),
      });
    for (const c of champions)
      out.push({
        id: `champ:${c.id}`,
        group: "Champions",
        label: c.name,
        image: c.icon,
        keywords: c.id,
        hint: tx("Show build"),
        run: close(() => {
          actions.setDemo(false);
          actions.setExploreChampion(c.id);
          actions.setTab("build");
        }),
      });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lang` re-runs tx() on a language change
  }, [champions, demo, lang]);

  const results = useMemo(() => {
    const nq = norm(q);
    const scored = commands.map((c) => ({ c, s: score(c, nq) })).filter((x) => x.s >= 0);
    scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, nq ? 12 : 9).map((x) => x.c);
  }, [commands, q]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!open) return null;
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      results[sel]?.run();
    }
  };

  let lastGroup = "";
  return (
    <div className="cp-backdrop" onMouseDown={() => setOpen(false)}>
      <div className="cp" role="dialog" aria-label={tx("Command palette")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="cp-search">
          <Icon name="search" size={16} className="dim" />
          <input
            ref={input}
            value={q}
            placeholder={tx("Search champions, tabs, modes, actions…")}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label={tx("Search commands")}
          />
          <kbd className="cp-esc">Esc</kbd>
        </div>
        <div className="cp-list" ref={list} role="listbox">
          {results.length === 0 && <div className="cp-empty">{tf("No matches for “{q}”", { q })}</div>}
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {header && <div className="cp-group">{tx(header)}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === sel}
                  data-i={i}
                  className={`cp-item ${i === sel ? "is-sel" : ""}`}
                  onMouseEnter={() => setSel(i)}
                  onClick={c.run}
                >
                  {c.image ? <GameIcon src={c.image} name={c.label} size={24} round /> : <span className="cp-ico">{c.icon && <Icon name={c.icon} size={15} />}</span>}
                  <span className="cp-label">{c.label}</span>
                  {c.hint && <span className="cp-hint">{c.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="cp-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {tx("navigate")}
          </span>
          <span>
            <kbd>Enter</kbd> {tx("run")}
          </span>
          <span>
            <kbd>Ctrl</kbd>
            <kbd>K</kbd> {tx("toggle")}
          </span>
        </div>
      </div>
    </div>
  );
}
