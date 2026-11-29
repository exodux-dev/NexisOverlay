import { describe, expect, it } from "vitest";
import { NEW_TRACKER, stepPick, type PickTracker } from "./pickDetect";

/** Runs scans `every` ms apart (0.25 s while cards are on screen, like the app). */
const run = (scans: string[][], every = 250) => {
  let t: PickTracker = NEW_TRACKER;
  const picks: string[] = [];
  scans.forEach((s, i) => {
    const r = stepPick(t, s, i * every);
    t = r.tracker;
    if (r.picked) picks.push(r.picked);
  });
  return { t, picks };
};
const OFFER = ["Eureka", "Clown College", "Draw Your Sword"];
const times = (n: number, s: string[]) => Array.from({ length: n }, () => s);

describe("augment pick detection from scans", () => {
  it("picks the one card left on screen for 1.5 s", () => {
    expect(run([OFFER, OFFER, ...times(8, ["Clown College"])]).picks).toEqual(["Clown College"]);
  });
  it("a card seen alone right before the screen closes (and stays closed) is the pick", () => {
    expect(run([OFFER, OFFER, ["Clown College"], ...times(5, [])]).picks).toEqual(["Clown College"]);
    expect(run([OFFER, ["Eureka", "Clown College"], ["Clown College"], ...times(5, [])]).picks).toEqual(["Clown College"]);
  });
  it("hovering a card for under a second isn't a pick, even with fast scans", () => {
    expect(run([OFFER, ...times(3, ["Eureka"]), OFFER, OFFER]).picks).toEqual([]);
    // A tooltip briefly hiding every card name, then the offer again.
    expect(run([OFFER, ["Eureka"], [], [], OFFER, ...times(8, [])]).picks).toEqual([]);
  });
  it("a screen that just closes leaves the pick unknown", () => {
    const r = run([OFFER, ...times(14, [])]);
    expect(r.picks).toEqual([]);
    expect(r.t.offer).toEqual([]);
  });
  it("a reroll starts over with the new cards", () => {
    const reroll = ["Jeweled Gauntlet", "Clown College", "Infinite Recursion"];
    expect(run([OFFER, reroll, ...times(8, ["Eureka"])]).picks).toEqual([]);
    expect(run([OFFER, reroll, ...times(8, ["Infinite Recursion"])]).picks).toEqual(["Infinite Recursion"]);
  });
  it("ignores single cards when no offer was seen, and other text", () => {
    expect(run(times(8, ["Eureka"])).picks).toEqual([]);
    expect(run([OFFER, ...times(8, ["Some Other Augment"])]).picks).toEqual([]);
  });
  it("one pick per offer", () => {
    expect(run([OFFER, ...times(14, ["Eureka"])]).picks).toEqual(["Eureka"]);
  });
  it("works the same with slow (0.6 s) scans", () => {
    expect(run([OFFER, ...times(4, ["Eureka"])], 600).picks).toEqual(["Eureka"]);
    expect(run([OFFER, ["Eureka"], OFFER], 600).picks).toEqual([]);
  });
});
