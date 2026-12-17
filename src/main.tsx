import "./styles";
import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";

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
  // The HUD layer only draws what the main window sends it: no game data, no engine.
  document.documentElement.classList.add("nexis-layer");
  const layer = import("./views/Layer");
  void layer.then((m) => m.initLayer());
  const Layer = lazy(() => layer);
  root.render(
    <StrictMode>
      <Suspense fallback={null}>
        <Layer />
      </Suspense>
    </StrictMode>,
  );
} else {
  const html = document.documentElement;
  html.classList.add("nx-main");
  if (!("__TAURI_INTERNALS__" in window)) html.classList.add("nx-browser");
  // Lazy so the HUD window never downloads/parses the main window's UI or the engine (and vice
  // versa). Started right away: importing it starts loading settings and game data.
  const mainWindow = import("./MainWindow");
  const MainWindow = lazy(() => mainWindow);
  root.render(
    <StrictMode>
      <Suspense fallback={null}>
        <MainWindow />
      </Suspense>
    </StrictMode>,
  );
}
