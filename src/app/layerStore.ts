// State of the HUD layer window ("hud", ?view=hud). The layer doesn't load game data or run the
// engine: the main window owns all of that and sends a ready-to-draw view (views/layerView.ts,
// sent by app/hudFeed.ts). This store keeps the last view, the layer's settings, and saves layout
// editor changes.

import { useSyncExternalStore } from "react";
import * as bridge from "../bridge";
import { HUD_VIEW_EVENT, HUD_VIEW_REQUEST, layerSettingsOf, type HudViewMessage, type LayerSettings, type LayerTheme, type LayerView } from "../views/layerView";
import type { HudSettings } from "../views/hudSettings";

export interface LayerState {
  /** "ready" once settings are known (from the main window's view, or the stored file until then). */
  status: "loading" | "ready";
  settings: LayerSettings;
  /** The main window's last view (null until the first one arrives). */
  view: LayerView | null;
}

let state: LayerState = { status: "loading", settings: layerSettingsOf({}), view: null };
const listeners = new Set<() => void>();

function set(patch: Partial<LayerState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getLayerState(): LayerState {
  return state;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLayer<T>(selector: (s: LayerState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

/** Keep the old object for anything whose content didn't change, so React skips it. */
function keepSame<T>(prev: T | undefined, next: T): T {
  return prev !== undefined && JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

/** A layout the editor saved here, kept over the views that the main window sent before it heard of the save. */
let pendingHud: { json: string; at: number } | null = null;
const PENDING_MS = 3000;

function applyTheme(theme: LayerTheme | null | undefined) {
  if (!theme) return;
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.vars)) root.style.setProperty(k, v);
  root.classList.remove("nx-solid");
  root.dataset.theme = theme.preset;
  root.dataset.density = theme.density;
}

function onView(msg: HudViewMessage) {
  if (!msg?.view) return;
  const prev = state.view;
  // A change without the rest of the view to apply it to: the full view is on its way (requested at start).
  if (!prev && !msg.full) return;
  const merged = { ...(prev ?? {}), ...msg.view } as LayerView;
  const view = {} as Record<string, unknown>;
  for (const k of Object.keys(merged) as Array<keyof LayerView>) view[k] = keepSame(prev?.[k], merged[k]);
  let settings = view.settings as LayerSettings;
  if (pendingHud) {
    // The main window may still send the layout from before the editor's save: keep ours meanwhile.
    if (JSON.stringify(settings.hud) === pendingHud.json || Date.now() - pendingHud.at > PENDING_MS) pendingHud = null;
    else settings = { ...settings, hud: state.settings.hud };
  }
  if ("theme" in msg.view) applyTheme(msg.view.theme);
  set({ view: view as unknown as LayerView, settings: keepSame(state.settings, settings), status: "ready" });
}

/** Layout editor: save the HUD layout (the main window picks it up and sends it back). */
export const layerActions = {
  async updateSettings(patch: { hud: HudSettings }) {
    pendingHud = { json: JSON.stringify(patch.hud), at: Date.now() };
    set({ settings: { ...state.settings, hud: patch.hud } });
    // Only the changed key, merged by the backend: the main window may have saved meanwhile.
    await bridge.saveSettingsRaw({ hud: patch.hud }, false, true);
  },
};

let started = false;
export async function initLayer() {
  if (started) return;
  started = true;
  await bridge.on<HudViewMessage>(HUD_VIEW_EVENT, onView);
  // Shown again after being hidden (the backend sends settings-changed then) or settings saved:
  // ask for the whole view, in case something was missed meanwhile.
  await bridge.on("settings-changed", () => void bridge.broadcast(HUD_VIEW_REQUEST, null));
  void bridge.broadcast(HUD_VIEW_REQUEST, null);
  // Until the main window answers: the stored settings (language, layout), so the layer (and the
  // layout editor) can draw right away.
  try {
    const raw = await bridge.getSettingsRaw();
    if (!state.view) set({ settings: layerSettingsOf(raw), status: "ready" });
  } catch {
    if (!state.view) set({ status: "ready" });
  }
}
