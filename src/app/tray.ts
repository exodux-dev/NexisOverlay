// The tray icon's menu labels in the app language. The menu itself lives in the backend
// (src-tauri/src/tray_menu.rs, same ids and English text); it's rebuilt whenever these are sent.
import { useEffect } from "react";
import { setTrayLabels } from "../bridge";
import { t, type Lang } from "../i18n";

/** Menu id → English label (must match tray_menu.rs). */
export const TRAY_ITEMS: Record<string, string> = {
  show: "Show / Hide Nexis",
  hud: "Turn the in-game HUD on / off",
  "hud-edit": "Edit HUD layout",
  scan: "Scan augments now",
  overlays: "Overlays",
  settings: "Settings",
  updates: "Check for updates",
  data: "Open data folder",
  quit: "Quit Nexis",
};

/** The labels in the current language. */
export function trayLabels(): Record<string, string> {
  return Object.fromEntries(Object.entries(TRAY_ITEMS).map(([id, en]) => [id, t(en)]));
}

/** Send the labels at start and on every language change (main window only). */
export function useTrayLabels(lang: Lang) {
  useEffect(() => {
    void setTrayLabels(trayLabels()).catch(() => {});
  }, [lang]);
}
