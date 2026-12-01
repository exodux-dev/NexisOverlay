import "./styles";
import { StrictMode, Suspense, lazy, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { demoGame } from "./app/demo";
import { actions, devHooks, getState, init, registerDemo, DerivedProvider } from "./app/store";

registerDemo(demoGame);

/** Dev only: `window.__nexis`, handy for manual testing, the screenshot script and the e2e tests.
 *  Set once the (lazy) UI has mounted, so "hooks present" still means the app is listening. */
function ExposeDevHooks() {
  useEffect(() => {
    (window as unknown as { __nexis: unknown }).__nexis = { actions, devHooks, getState };
  }, []);
  return null;
}

// No browser right-click menu (Back / Reload / Inspect…): in an app window it only gets in the way.
// Text fields keep it for copy / paste.
window.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, [contenteditable='true']")) return;
  e.preventDefault();
});

const view = new URLSearchParams(window.location.search).get("view");
const root = createRoot(document.getElementById("root")!);

if (view === "hud") {
  document.documentElement.classList.add("nexis-layer");
  const Layer = lazy(() => import("./views/Layer"));
  root.render(
    <StrictMode>
      <Suspense fallback={null}>
        <DerivedProvider>
          <Layer />
        </DerivedProvider>
      </Suspense>
    </StrictMode>,
  );
  void init("hud");
} else {
  const html = document.documentElement;
  html.classList.add("nx-main");
  if (!("__TAURI_INTERNALS__" in window)) html.classList.add("nx-browser");
  // Lazy so the HUD window never downloads/parses the main window's UI (and vice versa).
  const App = lazy(() => import("./App"));
  root.render(
    <StrictMode>
      <Suspense fallback={null}>
        <DerivedProvider>
          <App />
          {import.meta.env.DEV && <ExposeDevHooks />}
        </DerivedProvider>
      </Suspense>
    </StrictMode>,
  );
  void init("main");
}
