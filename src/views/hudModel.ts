// The mini HUD's model, built from the engine (main window only). The main window draws it in the
// Settings / Overlays previews and sends it to the HUD layer (app/hudFeed.ts), which only renders it.

import { useMemo } from "react";
import { useApp, useDerived } from "../app/store";
import { findAugment } from "../engine/augments";
import { benchStats, championBaseline, liveVisionPerMin } from "../engine/benchmark";
import { farmPace } from "../engine/farm";
import { liveStats } from "../engine/liveStats";
import { findItem } from "../engine/staticData";
import { nextStackGoal } from "../data/stackGoals";
import type { StaticData } from "../engine/types";
import type { BuildPlan } from "../engine/build";
import { damageSplit, nextSkill, pendingPoints, powerOf, shopOf } from "./hudLogic";
import { hudItem, sampleModel, type HudModel } from "./MiniHud";
import { BENCH_DEFAULTS, normalizeBench, type HudBench } from "./hudSettings";

type Basic = "Q" | "W" | "E";

/** The first seconds of a game, when you're still at the fountain and can shop. */
export const SHOP_START_S = 75;

/** HUD model from the current game / explore state (empty fields when nothing is known). */
export function useHudModel(): HudModel {
  const derived = useDerived();
  const { plan, threat, skillPlan, levelOrder, game, champion } = derived;
  const shopRaw = shopOf(derived);
  const power = useMemo(() => powerOf(derived), [derived.power, derived.shop]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useApp((s) => s.data);
  const myAugments = useApp((s) => s.myAugments);
  const enemies = game?.enemies;
  const damage = useMemo(() => damageSplit(enemies ?? []), [enemies]);
  const level = game?.me.level ?? 0;
  const ranks = game?.skills;
  const gold = game?.source === "live" ? Math.floor(game.gold) : undefined;
  const gameMode = derived.gameMode;
  const cs = game?.me.creepScore;
  const gameTimeS = game?.gameTime ?? 0;
  const shopOpen = useApp((s) => s.shopOpen);
  const canShop = shopOpen || !!game?.me.dead || gameTimeS < SHOP_START_S;
  const position = game?.me.position;
  const farm = useMemo(
    () => farmPace({ cs, gameTime: gameTimeS, mode: gameMode, position }),
    // Re-evaluated when CS changes or every 10 s of game time.
    [cs, Math.floor(gameTimeS / 10), gameMode, position], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const rawStats = useMemo(
    () => liveStats(game, data),
    // Recomputed when the scoreboard changes or every 10 s of game time (CS/min).
    [game?.me, game?.allies, game?.enemies, game?.loading, Math.floor(gameTimeS / 10), data], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // The stats box: only the stats switched on, against the game or your own champion average.
  const storedBench = useApp((s) => (s.settings as { hud?: { bench?: unknown } }).hud?.bench);
  const benchKey = JSON.stringify(storedBench ?? null);
  const bench = useMemo(() => normalizeBench(storedBench), [benchKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const history = useApp((s) => s.history);
  const baseId = derived.baseChampion?.id;
  const baseName = derived.baseChampion?.name;
  const baseline = useMemo(
    () => (bench.compare === "champion" ? championBaseline(history, baseId, gameMode) : undefined),
    [bench.compare, history, baseId, gameMode],
  );
  const vision = useMemo(
    () => (bench.vis ? liveVisionPerMin(game) : undefined),
    [bench.vis, game?.me.visionScore, game?.loading, Math.floor(gameTimeS / 10)], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const stats = useMemo(() => benchStats(rawStats, bench, baseline, vision), [rawStats, bench, baseline, vision]);
  const statsVs = useMemo(
    () => (bench.compare === "champion" && baseName && stats.length ? { champion: baseName, games: baseline?.games ?? 0 } : undefined),
    [bench.compare, baseName, baseline, stats.length],
  );
  const minute =
    game?.source === "live" ? Math.floor((game.gameTime ?? 0) / 60) : 0;
  const stack = useMemo(() => {
    if (!baseId) return undefined;
    const g = nextStackGoal(baseId, gameMode, minute);
    return g
      ? {
          name: g.name,
          stacks: g.stacks,
          unlock: g.unlock,
          by: g.by[gameMode] as number,
          late: g.late,
        }
      : undefined;
  }, [baseId, gameMode, minute]);

  return useMemo(() => {
    const nextId = plan?.next?.rec.item.id;
    const itemIcon = (id: string, icon?: string) =>
      icon || data?.items.get(Number(id))?.icon || "";
    const shop =
      shopRaw && (shopRaw.buyNow.length || shopRaw.saveFor)
        ? {
            buyNow: shopRaw.buyNow.slice(0, 2).map((b) => ({
              name: b.name,
              icon: itemIcon(b.itemId, b.icon),
              cost: b.cost,
              reason: b.reason,
              affordable:
                shopRaw.gold === undefined ? undefined : b.cost <= shopRaw.gold,
            })),
            saveFor: shopRaw.saveFor
              ? {
                  name: shopRaw.saveFor.name,
                  icon: itemIcon(shopRaw.saveFor.itemId, shopRaw.saveFor.icon),
                  need: shopRaw.saveFor.need,
                }
              : undefined,
            tip: shopRaw.tips?.[0],
          }
        : undefined;
    const pending = pendingPoints(ranks, level);
    return {
      champion: champion
        ? { name: champion.name, icon: champion.icon }
        : undefined,
      phaseLabel: shopRaw?.phaseLabel,
      gold: shopRaw?.gold ?? gold,
      canShop,
      shop,
      next: plan?.next
        ? {
            item: hudItem(plan.next.rec.item),
            affordable: plan.next.affordable,
            costLeft: plan.next.costLeft,
            missingGold: plan.next.missingGold,
            ...(plan.next.component ? { component: hudItem(plan.next.component) } : {}),
            ...(plan.next.goldUnknown ? { goldUnknown: true } : {}),
            ...(plan.next.rec.augment ? { augment: plan.next.rec.augment } : {}),
          }
        : undefined,
      path: (plan?.order ?? []).slice(0, 6).map((r) => ({
        item: hudItem(r.item),
        owned: r.owned,
        next: r.item.id === nextId && !r.owned,
        ...(r.augment ? { augment: true } : {}),
        ...(r.kind === "owned" ? { built: true } : {}),
      })),
      quest: questOf(plan),
      skill: skillPlan
        ? {
            max: skillPlan.max as Basic[],
            start: skillPlan.start as Basic[],
            pending,
            levelUp:
              ranks && pending > 0
                ? nextSkill(levelOrder, ranks, level)
                : undefined,
            upcoming:
              level > 0 && level < 18 && levelOrder[level]
                ? { level: level + 1, key: levelOrder[level]! }
                : undefined,
            ...(ranks ? { ranks } : {}),
          }
        : undefined,
      damage,
      threats: [...threat.meters]
        .filter((m) => m.value >= 0.3)
        .sort((a, b) => b.value - a.value)
        .slice(0, 3)
        .map((m) => ({ key: m.key, label: m.label, value: m.value })),
      augments: myAugments.map((name) => ({
        name,
        rarity: findAugment(name)?.rarity,
      })),
      power,
      farm,
      stats,
      ...(statsVs ? { statsVs } : {}),
      stack,
      aphelios: game?.apheliosMain,
    };
  }, [
    canShop,
    plan,
    threat,
    skillPlan,
    levelOrder,
    shopRaw,
    data,
    myAugments,
    damage,
    level,
    ranks,
    gold,
    champion,
    power,
    farm,
    stats,
    statsVs,
    stack,
    game?.apheliosMain,
  ]);
}

/** The item quest to show on the HUD: the one the next item belongs to, else the first unfinished one. */
function questOf(plan: BuildPlan | undefined): HudModel["quest"] {
  const quests = (plan?.augments ?? []).filter((a) => a.kind === "quest" && a.quest?.length);
  const q = quests.find((x) => x.augment === plan?.next?.rec.augment) ?? quests.find((x) => !x.done) ?? quests[0];
  if (!q) return undefined;
  const items = q.quest!;
  return { augment: q.augment, have: items.filter((i) => i.owned).length, total: items.length, done: !!q.done, reward: q.reward ?? "" };
}

/** Sample content with real item / champion pictures (Settings preview, layout editor). */
export function sampleHudModel(data: StaticData | null | undefined, bench: HudBench = BENCH_DEFAULTS): HudModel {
  return sampleModel(
    data
      ? {
          item: (name) => {
            const it = findItem(data, name);
            return it ? { ...hudItem(it), cost: it.cost } : undefined;
          },
          champion: data.championsById.get("Lux"),
        }
      : undefined,
    bench,
  );
}
