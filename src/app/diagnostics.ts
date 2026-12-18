// Pure helpers for Settings → Diagnostics: status levels, privacy redaction and the plain-text
// report copied for bug reports. No React / no backend here (unit-tested in diagnostics.test.ts).

import type { Diagnostics, ScanLoopStatus } from "../bridge";

export type Level = "ok" | "warn" | "bad" | "off";

export interface StatusRow {
  id: string;
  label: string;
  level: Level;
  value: string;
  hint?: string;
}

/**
 * Remove personal data from free text: Riot IDs (name#tag), PUUID-like ids, known player names,
 * user names in home-folder paths, and URL paths (profile URLs contain Riot IDs).
 */
export function redact(text: string, names: string[] = []): string {
  let out = text;
  for (const n of names) {
    const name = n.trim();
    if (name.length < 2) continue;
    out = out.split(name).join("<player>");
  }
  return out
    .replace(/(https?:\/\/[^/\s"')]+)\/[^\s"')]*/g, "$1/…")
    .replace(/([\\/](?:Users|users|home)[\\/])[^\\/"'\n)]+/g, "$1<user>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b[A-Za-z0-9_-]{60,}\b/g, "<id>")
    .replace(/[^\s#"'<>()]{2,}#[A-Za-z0-9]{2,5}\b/g, "<riot-id>");
}

/** "12s ago", "3 min ago", "2 h ago", "never". */
export function ago(t: number | null | undefined, now = Date.now()): string {
  if (!t) return "never";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function age(secs: number | null | undefined): string {
  if (secs == null) return "–";
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.round(secs / 60)} min`;
  if (secs < 86400) return `${(secs / 3600).toFixed(1)} h`;
  return `${(secs / 86400).toFixed(1)} d`;
}

/** A scan loop's back-off for the status row ("" while it's fine): "paused after 7 failures (retry in 20s)". */
export function scanLoopText(l: ScanLoopStatus | undefined, now = Date.now()): string {
  if (!l || l.failures <= 0) return "";
  const left = l.pausedUntil ? Math.ceil((l.pausedUntil - now) / 1000) : 0;
  if (left > 0) return `paused after ${l.failures} failures (retry in ${left}s)`;
  return `${l.failures} failed in a row`;
}

/** League's display mode: Borderless / Windowed are fine, Fullscreen hides overlays. */
export function windowModeLevel(mode: string | null | undefined): Level {
  if (mode === "borderless" || mode === "windowed") return "ok";
  if (mode === "fullscreen") return "bad";
  return "off";
}

/** Stats providers grouped by host (several hosts can serve one provider). */
export const PROVIDERS: Array<{ id: string; label: string; hosts: string[] }> = [
  { id: "hexmayhem", label: "HexMayhem", hosts: ["hexmayhem.com", "www.hexmayhem.com"] },
  { id: "opgg", label: "OP.GG", hosts: ["op.gg", "www.op.gg"] },
  { id: "ddragon", label: "Data Dragon (Riot)", hosts: ["ddragon.leagueoflegends.com"] },
  { id: "cdragon", label: "CommunityDragon", hosts: ["raw.communitydragon.org"] },
  { id: "github", label: "GitHub (dataset / updates)", hosts: ["raw.githubusercontent.com", "api.github.com"] },
];

export interface ProviderStatus {
  id: string;
  label: string;
  level: Level;
  value: string;
}

/** "Client events" row: League client push socket, or the polling fallback while it's down. */
export function clientEventsStatus(lcu: Diagnostics["lcu"], now = Date.now()): StatusRow {
  const row = { id: "lcu-events", label: "Client events" };
  if (lcu.socket) {
    const last = lcu.lastEvent ? `last event ${ago(lcu.lastEvent, now)}` : "no event yet";
    return { ...row, level: "ok", value: `Live (push) · ${last} · ${lcu.events ?? 0} events` };
  }
  if (!lcu.connected) return { ...row, level: "off", value: "Waiting for the League client" };
  return {
    ...row,
    level: "warn",
    value: `Fallback: polling${lcu.socketError ? ` · ${lcu.socketError}` : ""}`,
    hint: "Champ select updates every few seconds instead of instantly. Restarting the League client usually fixes this.",
  };
}

/** Merge the per-host fetch status of each provider into one status row. */
export function providerStatus(fetch: Diagnostics["fetch"], now = Date.now()): ProviderStatus[] {
  const known = new Set(PROVIDERS.flatMap((p) => p.hosts));
  const extra = Object.keys(fetch)
    .filter((h) => !known.has(h) && h !== "local")
    .map((h) => ({ id: h, label: h, hosts: [h] }));
  return [...PROVIDERS, ...extra].map((p) => {
    const rows = p.hosts.map((h) => fetch[h]).filter(Boolean);
    if (!rows.length) return { id: p.id, label: p.label, level: "off" as Level, value: "not used yet" };
    const okAt = Math.max(0, ...rows.map((r) => r.okAt ?? 0));
    const errAt = Math.max(0, ...rows.map((r) => r.errAt ?? 0));
    const cacheAge = rows.map((r) => r.cacheAgeSecs).filter((a): a is number => a != null);
    const cache = cacheAge.length ? ` · cache ${age(Math.min(...cacheAge))} old` : "";
    if (errAt > okAt) {
      const err = rows.find((r) => r.errAt === errAt)?.error ?? "error";
      // The shared Riot-API dataset on GitHub is optional and not published yet: its 404 isn't a
      // problem (stats come from the other sources).
      if (p.id === "github" && /HTTP 404/.test(err)) {
        return { id: p.id, label: p.label, level: "off" as Level, value: `shared dataset not published yet (optional)${okAt ? ` · update check OK ${ago(okAt, now)}` : ""}` };
      }
      const cached = rows.some((r) => r.fromCache);
      return { id: p.id, label: p.label, level: (cached ? "warn" : "bad") as Level, value: `${err} (${ago(errAt, now)})${cached ? " · using cached copy" : ""}${cache}` };
    }
    return { id: p.id, label: p.label, level: "ok" as Level, value: okAt ? `OK ${ago(okAt, now)}${cache}` : `cached${cache}` };
  });
}

const LEVEL_TAG: Record<Level, string> = { ok: "OK  ", warn: "WARN", bad: "FAIL", off: "--  " };

/** Plain-text report for bug reports. Everything passes through `redact`. */
export function buildReport(opts: {
  version: string;
  sha: string;
  platform: string;
  rows: StatusRow[];
  providers: ProviderStatus[];
  log: Diagnostics["log"];
  extra?: string[];
  names?: string[];
  now?: number;
}): string {
  const now = opts.now ?? Date.now();
  const lines: string[] = [];
  lines.push(`Nexis Overlay diagnostics — ${new Date(now).toISOString()}`);
  lines.push(`Version ${opts.version} · build ${opts.sha.slice(0, 12)} · ${opts.platform}`);
  lines.push("");
  lines.push("== Status");
  for (const r of opts.rows) lines.push(`[${LEVEL_TAG[r.level]}] ${r.label}: ${r.value}${r.hint ? ` — ${r.hint}` : ""}`);
  lines.push("");
  lines.push("== Stats sources");
  for (const p of opts.providers) lines.push(`[${LEVEL_TAG[p.level]}] ${p.label}: ${p.value}`);
  if (opts.extra?.length) {
    lines.push("");
    lines.push("== Details");
    lines.push(...opts.extra);
  }
  lines.push("");
  lines.push(`== Log (last ${opts.log.length})`);
  for (const e of opts.log) lines.push(`${new Date(e.t).toISOString().slice(11, 19)} ${e.level.toUpperCase().padEnd(5)} ${e.area}: ${e.msg}`);
  return redact(lines.join("\n"), opts.names);
}

/** Where the HUD layer sits: over the game window (any monitor, windowed too) or the primary monitor. */
export function layerText(diag: Pick<Diagnostics, "gameWindow" | "layerArea">): string {
  const g = diag.gameWindow;
  const a = diag.layerArea;
  const rect = (r: { x: number; y: number; w: number; h: number }) => `${r.w}x${r.h} at ${r.x},${r.y}`;
  if (!g) return a ? `no game window, on the primary monitor (${rect(a)})` : "no game window";
  const state = [g.minimized ? "minimized" : "", g.foreground ? "in front" : "in the background", `${Math.round((g.dpi / 96) * 100)}% scale`].filter(Boolean).join(", ");
  return `game window ${rect(g.client)} (${state})`;
}

/** Settings → "Hide Nexis from screen recordings and screenshots", as applied by the backend. */
export function capturePrivacyStatus(c: Diagnostics["capturePrivacy"]): StatusRow {
  const label = "Hidden from screen captures";
  if (!c?.requested) return { id: "capture", label, level: "off", value: "Off: recordings and screenshots include Nexis" };
  if (c.error && !c.excluded.length)
    return {
      id: "capture",
      label,
      level: "warn",
      value: c.supported === false ? "Not available on this Windows version" : "Couldn't hide the windows",
      hint: c.supported === false ? "Needs Windows 10 2004 or newer. Recordings and screenshots still include Nexis." : c.error,
    };
  return {
    id: "capture",
    label,
    level: c.error ? "warn" : "ok",
    value: c.excluded.includes("hud") && c.excluded.includes("main") ? "On: the HUD and the Nexis window are left out" : c.excluded.includes("hud") ? "On: the HUD is left out" : "On: the Nexis window is left out",
    hint: c.error ?? undefined,
  };
}
