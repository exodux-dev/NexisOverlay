// The main window's root: the store, the engine (run once, here) and the app UI. Loaded lazily by
// main.tsx so the HUD layer window never downloads or runs any of it.

import { useEffect } from "react";
import App from "./App";
import { demoKit } from "./app/demo";
import { HudFeed } from "./app/hudFeed";
import { actions, devHooks, getState, init, registerDemo, DerivedProvider } from "./app/store";
import { AugmentTip, KeyAbilityTip } from "./ui/GameTips";
import { setHudTips } from "./views/MiniHud";

registerDemo(demoKit);
// Hover cards in the HUD previews (Settings, Overlays).
setHudTips({ augment: AugmentTip, ability: KeyAbilityTip });
void init("main");

/** Dev only: `window.__nexis`, handy for manual testing, the screenshot script and the e2e tests.
 *  Set once the UI has mounted, so "hooks present" still means the app is listening. */
function ExposeDevHooks() {
  useEffect(() => {
    (window as unknown as { __nexis: unknown }).__nexis = { actions, devHooks, getState };
  }, []);
  return null;
}

export default function MainWindow() {
  return (
    <DerivedProvider>
      <HudFeed />
      <App />
      {import.meta.env.DEV && <ExposeDevHooks />}
    </DerivedProvider>
  );
}
