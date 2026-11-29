// A "Wrapped"-style picture of one game (1080×1350): bold gradient, a title for how it went,
// your KDA huge, a few big stats, your build and one highlight. Drawn on a canvas; images that
// refuse cross-origin use are left out, never block the picture.
import { matchMode } from "../engine/mode";
import type { MatchRecord, StaticData } from "../engine/types";
import { wrappedFacts } from "./wrappedFacts";

const W = 1080;
const H = 1350;
const SPLASH = "https://ddragon.leagueoflegends.com/cdn/img/champion/splash";
const MODE_NAME: Record<string, string> = { mayhem: "ARAM: Mayhem", aram: "ARAM", sr: "Summoner's Rift", arena: "Arena" };
const FONT = `"Sora Variable", "Manrope Variable", "Segoe UI", system-ui, sans-serif`;

function loadImage(src: string | undefined, timeoutMs = 4000): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const t = window.setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => (window.clearTimeout(t), resolve(img));
    img.onerror = () => (window.clearTimeout(t), resolve(null));
    img.src = src;
  });
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Text that shrinks until it fits `maxW`. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, weight = 800) {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${FONT}`;
    if (ctx.measureText(text).width <= maxW) break;
    s -= 2;
  } while (s > 12);
  ctx.fillText(text, x, y);
}

async function draw(rec: MatchRecord, history: MatchRecord[], data: StaticData | null | undefined, withImages: boolean): Promise<Blob> {
  const f = wrappedFacts(rec, history, data);
  // Canvas text only uses fonts that are already loaded: make sure the bundled faces are.
  await Promise.all(["800 32px \"Sora Variable\"", "600 32px \"Manrope Variable\""].map((d) => document.fonts?.load(d).catch(() => [])));
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;

  // Background: a bold gradient (warm for a win, cool for a loss) with soft color blobs.
  const g = ctx.createLinearGradient(0, 0, W, H);
  if (f.win) {
    g.addColorStop(0, "#5b21b6");
    g.addColorStop(0.55, "#be185d");
    g.addColorStop(1, "#f59e0b");
  } else {
    g.addColorStop(0, "#0b1d4a");
    g.addColorStop(0.55, "#4c1d95");
    g.addColorStop(1, "#0f766e");
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const blob = (x: number, y: number, r: number, color: string) => {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  blob(900, 180, 420, f.win ? "rgba(251,191,36,0.35)" : "rgba(94,234,212,0.28)");
  blob(120, 1150, 480, f.win ? "rgba(236,72,153,0.35)" : "rgba(124,108,255,0.35)");
  blob(1000, 1250, 300, "rgba(255,255,255,0.08)");

  const champ = data?.championsById.get(rec.champion);
  const name = champ?.name ?? rec.champion;
  const mode = matchMode(rec);
  const pad = 72;

  // Header
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `800 26px ${FONT}`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText("NEXIS  ·  GAME RECAP", pad, 96);
  ctx.textAlign = "right";
  ctx.font = `600 24px ${FONT}`;
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillText(`${mode ? MODE_NAME[mode] : "League"} · ${new Date(rec.date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`, W - pad, 96);
  ctx.textAlign = "left";

  // Champion art card
  const artY = 132, artH = 330;
  ctx.save();
  rr(ctx, pad, artY, W - 2 * pad, artH, 36);
  ctx.clip();
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.fillRect(pad, artY, W - 2 * pad, artH);
  const splash = withImages && champ ? await loadImage(`${SPLASH}/${champ.id}_0.jpg`) : null;
  const icon = withImages && !splash ? await loadImage(champ?.icon) : null;
  if (splash) {
    const sw = W - 2 * pad, sc = Math.max(sw / splash.width, artH / splash.height);
    const dw = splash.width * sc, dh = splash.height * sc;
    ctx.drawImage(splash, pad + (sw - dw) / 2, artY + (artH - dh) * 0.3, dw, dh);
  } else if (icon) {
    ctx.drawImage(icon, W / 2 - 130, artY + artH / 2 - 130, 260, 260);
  }
  const shade = ctx.createLinearGradient(0, artY + artH * 0.45, 0, artY + artH);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.75)");
  ctx.fillStyle = shade;
  ctx.fillRect(pad, artY, W - 2 * pad, artH);
  ctx.restore();
  ctx.fillStyle = "#fff";
  ctx.font = `900 64px ${FONT}`;
  ctx.fillText(name, pad + 36, artY + artH - 36);
  // Result badge
  const badge = f.win ? "VICTORY" : "DEFEAT";
  ctx.font = `900 26px ${FONT}`;
  const bw = ctx.measureText(badge).width + 44;
  rr(ctx, W - pad - 36 - bw, artY + artH - 84, bw, 50, 25);
  ctx.fillStyle = f.win ? "#fbbf24" : "rgba(255,255,255,0.92)";
  ctx.fill();
  ctx.fillStyle = f.win ? "#3b0764" : "#1e1b4b";
  ctx.fillText(badge, W - pad - 36 - bw + 22, artY + artH - 49);

  // Title + subtitle
  let y = artY + artH + 108;
  ctx.fillStyle = "#fff";
  fitText(ctx, f.title.toUpperCase(), pad, y, W - 2 * pad, 104, 900);
  y += 50;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  fitText(ctx, f.subtitle, pad, y, W - 2 * pad, 32, 600);

  // KDA, huge
  y += 116;
  ctx.fillStyle = "#fff";
  ctx.font = `900 112px ${FONT}`;
  const [k, d, a] = [String(rec.kills), String(rec.deaths), String(rec.assists)];
  let x = pad;
  const part = (txt: string, color: string) => {
    ctx.fillStyle = color;
    ctx.fillText(txt, x, y);
    x += ctx.measureText(txt).width;
  };
  part(k, "#fff");
  part(" / ", "rgba(255,255,255,0.45)");
  part(d, f.win ? "#fecaca" : "#fca5a5");
  part(" / ", "rgba(255,255,255,0.45)");
  part(a, "#fff");
  ctx.font = `700 30px ${FONT}`;
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.fillText("KILLS / DEATHS / ASSISTS", pad, y + 46);

  // Stat tiles (2 x 2)
  y += 82;
  const tw = (W - 2 * pad - 20) / 2, th = 128;
  f.tiles.forEach((t, i) => {
    const tx = pad + (i % 2) * (tw + 20), ty = y + Math.floor(i / 2) * (th + 20);
    rr(ctx, tx, ty, tw, th, 28);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fill();
    ctx.fillStyle = "#fff";
    fitText(ctx, t.value, tx + 30, ty + 72, tw - 60, 56, 900);
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    ctx.font = `700 24px ${FONT}`;
    ctx.fillText(t.label.toUpperCase(), tx + 30, ty + 106);
  });
  y += Math.ceil(f.tiles.length / 2) * (th + 20) + 8;

  // Build icons
  // Your build: real items only (no trinket, wards or potions).
  const items = (data ? rec.items.filter((id) => {
    const it = data.items.get(id);
    return !!it && !it.tags.includes("Trinket") && !it.tags.includes("Consumable");
  }) : []).slice(0, 6);
  if (items.length && withImages) {
    const imgs = await Promise.all(items.map((id) => loadImage(data?.items.get(id)?.icon)));
    const s = 74;
    imgs.forEach((im, i) => {
      const ix = pad + i * (s + 12);
      ctx.save();
      rr(ctx, ix, y, s, s, 16);
      ctx.clip();
      if (im) ctx.drawImage(im, ix, y, s, s);
      else {
        ctx.fillStyle = "rgba(0,0,0,0.3)";
        ctx.fillRect(ix, y, s, s);
      }
      ctx.restore();
      rr(ctx, ix, y, s, s, 16);
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 2;
      ctx.stroke();
    });
    y += s + 22;
  }

  // Highlight
  if (f.highlight) {
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    fitText(ctx, `★  ${f.highlight}`, pad, y + 26, W - 2 * pad, 28, 700);
  }

  // Footer
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = `900 30px ${FONT}`;
  ctx.fillText("NEXIS", pad, H - 48);
  ctx.textAlign = "right";
  ctx.font = `600 22px ${FONT}`;
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fillText("Free League of Legends companion", W - pad, H - 50);
  ctx.textAlign = "left";

  return await new Promise<Blob>((resolve, reject) => {
    try {
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png");
    } catch (e) {
      reject(e); // a cross-origin image tainted the canvas
    }
  });
}

/** The Wrapped-style PNG; retries without pictures if an image tainted the canvas. */
export async function wrappedPng(rec: MatchRecord, history: MatchRecord[], data: StaticData | null | undefined): Promise<Blob> {
  try {
    return await draw(rec, history, data, true);
  } catch {
    return draw(rec, history, data, false);
  }
}
