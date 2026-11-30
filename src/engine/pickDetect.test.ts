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

describe("pick flash (ARAM: Mayhem: the picked card turns white, the others go dark)", () => {
  // Brightness strips measured from a real 1440p recording, 24 strips across the card band.
  const before = [14, 15, 31, 45, 27, 44, 31, 23, 51, 58, 21, 37, 40, 21, 61, 64, 24, 32, 43, 27, 41, 44, 30, 26];
  const click = [14, 15, 16, 36, 15, 16, 15, 20, 29, 36, 16, 17, 19, 22, 52, 85, 73, 91, 142, 112, 86, 64, 36, 28];
  const hidden = [14, 15, 16, 20, 15, 16, 15, 17, 16, 20, 16, 17, 19, 22, 18, 20, 21, 19, 22, 18, 20, 19, 18, 17];
  const offer = ["Upgrade Immolate", "Homeguard", "Escape Plan"];
  const xs = { "Upgrade Immolate": 0.237, Homeguard: 0.5, "Escape Plan": 0.764 };
  const seen = () => stepPick(NEW_TRACKER, offer, 0, { xs, bright: before }).tracker;

  it("takes the card that flashes when no card text is readable", () => {
    const r = stepPick(seen(), [], 250, { bright: click });
    expect(r.picked).toBe("Escape Plan");
  });
  it("ignores normal brightness and hiding the cards (everything dark)", () => {
    expect(stepPick(seen(), [], 250, { bright: before }).picked).toBeUndefined();
    expect(stepPick(seen(), [], 250, { bright: hidden }).picked).toBeUndefined();
  });
  it("keeps the card positions while the offer stays the same", () => {
    const t = stepPick(seen(), offer, 100).tracker; // a re-read without positions
    expect(stepPick(t, [], 350, { bright: click }).picked).toBe("Escape Plan");
  });
});
