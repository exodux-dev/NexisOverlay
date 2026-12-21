// Captures README screenshots with REAL Data Dragon assets (needs internet + `npx vite --port 1420`).
//   node scripts/readme-shots.mjs [outDir]
//   NEXIS_URL=http://localhost:1425/ node scripts/readme-shots.mjs   # point at another dev server
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  const req = createRequire(join(execSync("npm root -g").toString().trim(), "noop.js"));
  ({ chromium } = req("playwright"));
}

const out = process.argv[2] ?? "docs/screenshots";
mkdirSync(out, { recursive: true });
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: "localhost,127.0.0.1" } } : {});
const ctx = await browser.newContext({ viewport: { width: 1180, height: 760 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true });
await ctx.route("https://raw.githubusercontent.com/**", (r) => r.fulfill({ status: 404, body: "Not Found" }));
// In a plain browser the HexMayhem pages lack CORS headers (the desktop app fetches them natively).
await ctx.route("https://hexmayhem.com/**", async (r) => {
  const res = await r.fetch();
  await r.fulfill({ response: res, headers: { ...res.headers(), "access-control-allow-origin": "*" } });
});
// Skip the first-run welcome tour and "What's new" so they don't cover the screenshots.
await ctx.addInitScript(() => {
  localStorage.setItem("nexis:onboarding.json", JSON.stringify({ done: true, version: 1 }));
  localStorage.setItem("nexis:whatsnew.json", JSON.stringify({ seen: "9999" }));
});
const page = await ctx.newPage();
page.on("pageerror", (e) => console.error("pageerror", e.message));
await page.goto(process.env.NEXIS_URL ?? "http://localhost:1420/");
await page.waitForFunction(() => window.__nexis?.getState().status === "ready", null, { timeout: 60000 });
const act = (fn) => page.evaluate((f) => new Function("n", f)(window.__nexis), fn);
const settle = () => page.waitForLoadState("networkidle").then(() => page.waitForTimeout(2500)).then(() => page.waitForLoadState("networkidle"));
const shot = async (name, prepare) => {
  await settle();
  // Scroll etc. only once everything above has loaded (late content would push it away).
  if (prepare) {
    await prepare();
    await page.waitForTimeout(800);
  }
  // Park the mouse off the menu so no item shows a hover highlight.
  await page.mouse.move(4, 700);
  await page.waitForFunction(() => window.__nexis.getState().web.status !== "loading", null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log("wrote", name);
};

// Show the overlay over a game-like backdrop so its transparency is visible.
const backdrop = `html.nx-browser, html { background: linear-gradient(rgba(0,0,0,.35), rgba(0,0,0,.35)), url(https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${process.env.SPLASH ?? "Ahri_0"}.jpg) center/cover fixed !important; }`;
await page.addStyleTag({ content: backdrop });
await act("n.actions.updateSettings({ hotkeyToggle: '`' })");
const emit = (name, detail) => page.evaluate(([n, d]) => window.dispatchEvent(new CustomEvent(`nexis:${n}`, { detail: d })), [name, detail]);
const scrollTo = (sel) => page.evaluate((q) => document.querySelector(q)?.scrollIntoView({ block: "start" }), sel);
const top = () => page.evaluate(() => document.querySelector(".content-col > .content")?.scrollTo({ top: 0 }));
const only = (process.env.ONLY ?? "").split(",").filter(Boolean);
const want = (name) => !only.length || only.includes(name);

// Live game (demo game): players first, then your build.
await act("n.actions.setDemoStage('augments'); n.actions.setTab('live')");
if (want("live-game")) await shot("live-game");
await act("n.actions.setTab('build')");
// Scrolled to the build itself (the shop card for the demo game sits above it).
if (want("build")) await shot("build", () => page.evaluate(() => {
  const c = document.querySelector(".content-col > .content");
  const el = document.querySelector(".cp-stylebar") ?? document.querySelector(".cp-overview");
  if (c && el) c.scrollTo({ top: el.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - 90 });
}));
await act("n.actions.setTab('augments')");
if (want("augments-live")) await shot("augments-live");
await act("n.actions.setDemo(false); n.actions.setTab('home')");
if (want("home")) await shot("home");
await act("n.actions.setTab('tiers')");
if (want("tiers")) await shot("tiers");
await act("n.actions.setExploreChampion('Ahri'); n.actions.setTab('guide')");
if (want("guide-plan")) await shot("guide-plan");

// Champ select: you're hovering Ahri, teammates locked in, a bench to swap from.
if (want("pick-helper")) {
  await emit("client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400, platformId: "NA1" });
  await emit("champ-select", {
    localPlayerCellId: 0,
    myTeam: [
      { cellId: 0, championId: 0, championPickIntent: 103, assignedPosition: "" },
      { cellId: 1, championId: 222 },
      { cellId: 2, championId: 99 },
      { cellId: 3, championId: 54 },
      { cellId: 4, championId: 81 },
    ],
    benchChampions: [{ championId: 157 }, { championId: 4 }, { championId: 887 }, { championId: 16 }],
    benchEnabled: true,
  });
  await act("n.actions.setTab('live')");
  await shot("pick-helper");
  await emit("champ-select", null);
  await emit("client-info", { phase: "Lobby", gameMode: "KIWI", queueId: 2400, platformId: "NA1" });
}

// Settings pages open from their link (?settings=<section>).
for (const [name, section] of [["hud-settings", "overlay"], ["settings", "detection"]]) {
  if (!want(name)) continue;
  // A wider window for the HUD page, so its live preview sits beside the settings.
  await page.setViewportSize(name === "hud-settings" ? { width: 1480, height: 860 } : { width: 1180, height: 760 });
  await page.goto(`${process.env.NEXIS_URL ?? "http://localhost:1420/"}?settings=${section}`);
  await page.waitForFunction(() => window.__nexis?.getState().status === "ready", null, { timeout: 60000 });
  await page.addStyleTag({ content: backdrop });
  await act("n.actions.setTab('settings')");
  if (name === "hud-settings") {
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.querySelector(".content-col > .content")?.scrollTo({ top: 520 }));
  }
  await shot(name);
}
await browser.close();
