import "./styles";
import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { demoGame } from "./app/demo";
import { actions, devHooks, getState, init, registerDemo, DerivedProvider } from "./app/store";

registerDemo(demoGame);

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
  if (import.meta.env.DEV) {
    // Handy for manual testing and the screenshot script.
    (window as unknown as { __nexis: unknown }).__nexis = { actions, devHooks, getState };
  }
  // Lazy so the HUD window never downloads/parses the main window's UI (and vice versa).
  const App = lazy(() => import("./App"));
  root.render(
    <StrictMode>
      <Suspense fallback={null}>
        <DerivedProvider>
          <App />
        </DerivedProvider>
      </Suspense>
    </StrictMode>,
  );
  void init("main");
}
