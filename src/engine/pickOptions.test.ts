import { describe, expect, it } from "vitest";
import { makeFixtureStaticData } from "../dev/fixture";
import { pickOptions, pickVerdict, signedPct } from "./pickOptions";
import type { ChampionTierRow } from "./sources/tierlists";
import { findChampion } from "./staticData";

const data = makeFixtureStaticData();
const c = (id: string) => findChampion(data, id)!;
const row = (championKey: string, winRate: number, extra: Partial<ChampionTierRow> = {}): ChampionTierRow => ({ championKey, tier: "B", winRate, ...extra });

describe("pick options (ARAM / Mayhem)", () => {
  const rows = [row("Ahri", 0.5), row("Lux", 0.53), row("Jinx", 0.502), row("Garen", 0.56), row("Darius", 0.47)];
  const base = { mode: "mayhem" as const, me: c("Ahri"), team: [c("Ahri"), c("Garen"), c("Darius")], bench: [c("Lux"), c("Jinx")], rows };

  it("lists you, the bench and teammates by win rate with deltas vs your pick", () => {
    const r = pickOptions(base);
    expect(r.options.map((o) => `${o.source}:${o.id}`)).toEqual(["team:Garen", "bench:Lux", "bench:Jinx", "you:Ahri", "team:Darius"]);
    expect(r.mine?.championKey).toBe("Ahri");
    expect(r.options.find((o) => o.id === "Lux")?.delta).toBeCloseTo(0.03);
    expect(r.options.find((o) => o.source === "you")?.delta).toBeUndefined();
  });

  it("prefers the bench over a trade that is only slightly better", () => {
    const r = pickOptions({ ...base, rows: rows.map((x) => (x.championKey === "Garen" ? { ...x, winRate: 0.532 } : x)) });
    expect(r.best?.id).toBe("Lux");
    expect(r.upgrade?.id).toBe("Lux");
  });

  it("no upgrade when nothing is clearly better; nothing while loading", () => {
    const r = pickOptions({ ...base, team: [c("Ahri")], bench: [c("Jinx")] });
    expect(r.best?.id).toBe("Jinx");
    expect(r.upgrade).toBeUndefined();
    const loading = pickOptions({ ...base, rows: undefined });
    expect(loading.mine).toBeUndefined();
    expect(loading.upgrade).toBeUndefined();
  });
});

describe("pick options (champion cards)", () => {
  const rows = [row("Lux", 0.53), row("Jinx", 0.502), row("Garen", 0.56), row("Ahri", 0.528)];
  it("rates the cards you're offered against the strongest one, before you choose", () => {
    const r = pickOptions({ mode: "mayhem", team: [c("Garen")], bench: [], offers: [c("Jinx"), c("Lux"), c("Ahri")], rows });
    expect(r.options.map((o) => `${o.source}:${o.id}`)).toEqual(["card:Lux", "card:Ahri", "card:Jinx", "team:Garen"]);
    expect(r.upgrade?.id).toBe("Lux");
    expect(pickVerdict(r.options[0])).toEqual({ text: "Take this card", tone: "up" });
    expect(pickVerdict(r.options[1])).toEqual({ text: "About even", tone: "even" });
    expect(r.options[2].delta).toBeCloseTo(-0.028);
    expect(pickVerdict(r.options[2])).toEqual({ text: "Weaker card", tone: "down" });
  });
  it("forgets the cards once you've chosen", () => {
    const r = pickOptions({ mode: "mayhem", me: c("Lux"), team: [c("Lux")], bench: [c("Jinx")], offers: [c("Jinx"), c("Lux")], rows });
    expect(r.options.some((o) => o.source === "card")).toBe(false);
  });
});

describe("pick options (Summoner's Rift)", () => {
  const rows = [
    row("Ahri", 0.5, { position: "mid", tier: "A", rank: 3 }),
    row("Lux", 0.52, { position: "mid", tier: "S", rank: 1 }),
    row("Garen", 0.53, { position: "top", tier: "S", rank: 1 }),
    row("Jinx", 0.51, { position: "mid", tier: "A", rank: 2 }),
  ];
  it("top picks for your role you can still pick, best tier first", () => {
    const r = pickOptions({ mode: "sr", me: c("Ahri"), team: [c("Ahri"), c("Jinx")], bench: [], rows, myPosition: "middle", championsById: data.championsById });
    expect(r.pos).toBe("mid");
    expect(r.options.map((o) => o.id)).toEqual(["Lux"]);
    expect(r.options[0].champ?.name).toBe("Lux");
    expect(r.upgrade?.id).toBe("Lux");
    expect(r.offRole).toBe(false);
  });
  it("flags an off-role pick", () => {
    const r = pickOptions({ mode: "sr", me: c("Garen"), team: [], bench: [], rows, myPosition: "middle" });
    expect(r.offRole).toBe(true);
  });
});

describe("verdicts", () => {
  it("reads the delta and where the option comes from", () => {
    const o = { id: "x", name: "x", row: row("x", 0.5) };
    expect(pickVerdict({ ...o, source: "you" }).text).toBe("Your pick");
    expect(pickVerdict({ ...o, source: "team", delta: 0.02 })).toEqual({ text: "Ask to trade", tone: "up" });
    expect(pickVerdict({ ...o, source: "bench", delta: 0.02 })).toEqual({ text: "Swap if you can", tone: "up" });
    expect(pickVerdict({ ...o, source: "bench", delta: 0.005 }).text).toBe("Slight upgrade");
    expect(pickVerdict({ ...o, source: "bench", delta: 0.001 }).tone).toBe("even");
    expect(pickVerdict({ ...o, source: "bench", delta: -0.02 })).toEqual({ text: "Keep yours", tone: "down" });
    expect(pickVerdict({ ...o, source: "team", delta: 0.02 }, true).text).toBe("Stronger duo pick");
    expect(pickVerdict({ id: "y", name: "y", source: "bench" }).text).toBe("No data");
    expect(signedPct(0.024)).toBe("+2.4%");
    expect(signedPct(-0.01)).toBe("−1.0%");
  });
});
