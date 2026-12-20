// Puts the README trailer together (docs/trailer/nexis-trailer.mp4 + its animated .avif preview).
//
//   1. Record the app scenes:  TRAILER=/tmp/trailer npx playwright test e2e/trailer.e2e.ts --trace off
//   2. The gameplay clips come from an earlier trailer cut from a real ARAM: Mayhem game:
//        git show 98af7fa:docs/trailer/nexis-trailer.mp4 > /tmp/trailer/source.mp4
//   3. node scripts/trailer.mjs /tmp/trailer
//
// App scenes are framed on a dark stage with their caption in a band underneath, so a caption never
// covers the app. Needs ffmpeg (with libx264 and libaom-av1 or libsvtav1 for the .avif).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  ({ chromium } = require("/opt/node-tools/node_modules/playwright"));
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(process.argv[2] ?? "/tmp/trailer");
const work = join(dir, "work");
mkdirSync(work, { recursive: true });
const source = join(dir, "source.mp4");
if (!existsSync(source)) throw new Error(`missing ${source} (see the header of this script)`);

const W = 2560;
const H = 1440;
const FPS = 30;
const FADE = 0.35;
/** Where the app sits on the stage (80%, centered, above the caption band). */
const APP = { w: 2048, h: 1152, x: 256, y: 52 };

const ff = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" });
const enc = ["-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-r", String(FPS)];

/** App scenes, in order of appearance (the recordings' folder names). */
const SCENES = {
  champselect: { eyebrow: "Champ select", title: "The best pick for your team", sub: "Win rates, bench trades and how each pick changes your team comp", skip: 0.3, len: 4.9 },
  build: { eyebrow: "In game", title: "A build that follows your game", sub: "The items you built, your augments and the next buy", skip: 0.3, len: 5.6 },
  postgame: { eyebrow: "After the game", title: "Your stats, compared", sub: "Against your team, the enemies and everyone in the game", skip: 0.2, len: 5.2 },
};

/** Clips kept from the earlier trailer (seconds in source.mp4). */
const KEPT = {
  intro: [0, 2.0],
  gameplay: [6.7, 11.6],
  augments: [12.3, 15.9],
  outro: [16.9, 20.0],
};

// ---------------------------------------------------------------- stage backgrounds (HTML → PNG)

const font = readFileSync(join(root, "src/assets/fonts/inter-latin-wght-normal.woff2")).toString("base64");
const stageHtml = (s) => `<!doctype html><html><head><style>
@font-face { font-family: Inter; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; }
html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
body { font-family: Inter, sans-serif; color: #fff;
  background: radial-gradient(120% 90% at 50% 0%, #1b1640 0%, #0c0d1a 55%, #07080f 100%); }
.slot { position: absolute; left: ${APP.x - 3}px; top: ${APP.y - 3}px; width: ${APP.w + 6}px; height: ${APP.h + 6}px;
  border-radius: 14px; background: #0a0d16; box-shadow: 0 0 0 2px rgba(139, 124, 255, 0.45), 0 30px 90px rgba(0, 0, 0, 0.65), 0 0 120px rgba(124, 92, 255, 0.18); }
.cap { position: absolute; left: 0; right: 0; top: ${APP.y + APP.h + 34}px; text-align: center; }
.eyebrow { font-size: 25px; font-weight: 800; letter-spacing: 0.22em; text-transform: uppercase; color: #a99bff; }
.title { margin-top: 10px; font-size: 60px; font-weight: 800; letter-spacing: -0.01em; }
.sub { margin-top: 10px; font-size: 30px; font-weight: 500; color: #b8bdd0; }
</style></head><body><div class="slot"></div>
<div class="cap"><div class="eyebrow">${s.eyebrow}</div><div class="title">${s.title}</div><div class="sub">${s.sub}</div></div></body></html>`;

const browser = await chromium.launch(existsSync("/opt/pw-browsers/chromium") ? { executablePath: "/opt/pw-browsers/chromium" } : {});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
for (const [name, s] of Object.entries(SCENES)) {
  await page.setContent(stageHtml(s));
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(work, `${name}-stage.png`) });
}
await browser.close();

// ---------------------------------------------------------------- app scenes (screencast frames → clips)

for (const [name, s] of Object.entries(SCENES)) {
  const frames = JSON.parse(readFileSync(join(dir, name, "frames.json"), "utf8"));
  // The screencast only sends a frame when something changed: hold each one until the next.
  const lines = [];
  for (let i = 0; i < frames.length; i++) {
    const next = frames[i + 1]?.t ?? frames[i].t + 1.5;
    lines.push(`file '${frames[i].file}'`, `duration ${Math.max(1 / FPS, next - frames[i].t).toFixed(4)}`);
  }
  lines.push(`file '${frames[frames.length - 1].file}'`);
  writeFileSync(join(work, `${name}.txt`), lines.join("\n"));
  ff(
    "-f", "concat", "-safe", "0", "-i", join(work, `${name}.txt`),
    "-loop", "1", "-i", join(work, `${name}-stage.png`),
    "-filter_complex",
    `[0:v]fps=${FPS},trim=start=${s.skip}:duration=${s.len},setpts=PTS-STARTPTS,scale=${APP.w}:${APP.h}:flags=lanczos[app];` +
      `[1:v][app]overlay=${APP.x}:${APP.y}:shortest=1,format=yuv420p[v]`,
    "-map", "[v]", "-t", String(s.len), ...enc, join(work, `${name}.mp4`),
  );
}

// ---------------------------------------------------------------- kept clips

for (const [name, [a, b]] of Object.entries(KEPT)) {
  ff("-ss", String(a), "-to", String(b), "-i", source, "-an", "-vf", `scale=${W}:${H},fps=${FPS}`, ...enc, join(work, `${name}.mp4`));
}

// ---------------------------------------------------------------- the cut

const ORDER = ["intro", "champselect", "gameplay", "augments", "build", "postgame", "outro"];
const len = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());
const files = ORDER.map((n) => join(work, `${n}.mp4`));
const lens = files.map(len);
let chain = "";
let prev = "[0:v]";
let offset = 0;
for (let i = 1; i < files.length; i++) {
  offset += lens[i - 1] - FADE;
  const out = i === files.length - 1 ? "[v]" : `[x${i}]`;
  chain += `${prev}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(3)}${out};`;
  prev = out;
}
const mp4 = join(root, "docs/trailer/nexis-trailer.mp4");
ff(...files.flatMap((f) => ["-i", f]), "-filter_complex", chain.replace(/;$/, ""), "-map", "[v]", ...enc, "-movflags", "+faststart", mp4);

// Animated preview for the README (plays inline on GitHub): 1920 wide, 30 fps.
const avif = join(root, "docs/trailer/nexis-trailer.avif");
ff("-i", mp4, "-vf", "scale=1920:-2:flags=lanczos", "-c:v", "libaom-av1", "-crf", "34", "-cpu-used", "6", "-row-mt", "1", "-pix_fmt", "yuv420p", "-an", avif);
console.log(`trailer: ${mp4} (${len(mp4).toFixed(1)} s), ${avif}`);
