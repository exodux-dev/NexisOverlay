// "?" opens a small dialog listing the app's keyboard shortcuts (in-app keys plus the global hotkeys
// set in Settings → Hotkeys). Also opened from the command palette.

import { useEffect, useRef, useState } from "react";
import { actions, useApp } from "../app/store";
import { t } from "../i18n";
import { openSettingsSection } from "../views/settingsUi";
import { Kbd } from "./controls";
import { Icon } from "./icons";
import { useDialogFocus } from "./useDialogFocus";
import "./page.css";

const OPEN_EVENT = "nexis:shortcuts";

/** Show the shortcut list (e.g. from the command palette). */
export function openShortcuts() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** A key typed into a field, or while another dialog / menu / the palette is open, isn't ours. */
function busyTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (el?.closest("input, textarea, select, [contenteditable=true], .kb-btn")) return true;
  return !!document.querySelector("[role=dialog], .modal, .cp, [role=menu]");
}

const APP_KEYS: Array<{ keys: string[]; label: string }> = [
  { keys: ["Ctrl+K"], label: "Command palette: jump to any champion, page, section or setting" },
  { keys: ["/"], label: "Search champions (Home and Champions)" },
  { keys: ["←", "→"], label: "Move between section tabs" },
  { keys: ["Esc"], label: "Close a dialog or menu; otherwise hide the overlay" },
  { keys: ["?"], label: "Show this list" },
];

export function Shortcuts() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey || e.repeat || busyTarget(e)) return;
      e.preventDefault();
      setOpen(true);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);
  return open ? <ShortcutsDialog onClose={() => setOpen(false)} /> : null;
}

function ShortcutsDialog({ onClose: close }: { onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialog, { initial: ok });
  const s = useApp((st) => st.settings);
  const global: Array<{ combo: string; label: string }> = [
    { combo: s.hotkeyToggle, label: "Show / hide overlay" },
    { combo: s.hotkeyScan, label: "Scan augments" },
    { combo: s.hotkeyHud, label: "Toggle in-game HUD" },
    { combo: s.hotkeyHudEdit, label: "Edit HUD layout" },
  ];
  return (
    <div className="ob-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={dialog}
        className="ob-dialog sk-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sk-title"
        onKeyDown={(e) => {
          if (e.key !== "Escape" && e.key !== "?") return;
          // Close just this dialog; the global Esc would hide the overlay.
          e.preventDefault();
          e.stopPropagation();
          close();
        }}
      >
        <h2 className="sk-title" id="sk-title">
          <Icon name="keyboard" size={16} />
          {t("Keyboard shortcuts")}
        </h2>
        <section className="sk-group" aria-labelledby="sk-app">
          <h3 id="sk-app">{t("In this window")}</h3>
          <dl className="sk-list">
            {APP_KEYS.map((k) => (
              <div key={k.label} className="sk-row">
                <dt>
                  {k.keys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </dt>
                <dd>{t(k.label)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="sk-group" aria-labelledby="sk-global">
          <h3 id="sk-global">{t("Anywhere, even in game")}</h3>
          <dl className="sk-list">
            {global.map((g) => (
              <div key={g.label} className="sk-row">
                <dt>
                  <Kbd>{g.combo}</Kbd>
                </dt>
                <dd>{t(g.label)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="sk-foot">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              close();
              openSettingsSection("hotkeys");
              actions.setTab("settings");
            }}
          >
            <Icon name="settings" size={13} />
            {t("Change hotkeys")}
          </button>
          <button ref={ok} type="button" className="btn btn-primary btn-sm" onClick={close}>
            {t("Got it")}
          </button>
        </div>
      </div>
    </div>
  );
}
