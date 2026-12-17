import { describe, expect, it } from "vitest";
import { statRuns } from "./statWords";
import AUGMENTS from "../data/augments.json";

const tones = (text: string) => statRuns(text).filter((r) => r.tone).map((r) => `${r.t}:${r.tone}`);

describe("statRuns", () => {
  it("colours the stat words of an augment description", () => {
    expect(tones("Gain 30 Armor and 30 Magic Resist. Gain 20 Ability Haste and 15% Movement Speed.")).toEqual([
      "Armor:armor",
      "Magic Resist:mr",
      "Ability Haste:haste",
      "Movement Speed:ms",
    ]);
    expect(tones("Gain Attack Damage, Health, Attack Speed, Lifesteal and Ability Power.")).toEqual([
      "Attack Damage:ad",
      "Health:health",
      "Attack Speed:as",
      "Lifesteal:health",
      "Ability Power:ap",
    ]);
  });

  it("prefers the longest phrase", () => {
    expect(tones("Gain Armor Penetration and Magic Penetration")).toEqual(["Armor Penetration:ad", "Magic Penetration:ap"]);
    expect(tones("deal true damage and magic damage")).toEqual(["true damage:true", "magic damage:ap"]);
  });

  it("only takes abbreviations in capitals", () => {
    expect(tones("+10 AP and 5 AD")).toEqual(["AP:ap", "AD:ad"]);
    expect(tones("an ad hoc map")).toEqual([]);
  });

  it("keeps every character (joins back to the input)", () => {
    for (const a of AUGMENTS as Array<{ desc: string }>) expect(statRuns(a.desc).map((r) => r.t).join("")).toBe(a.desc);
  });

  it("merges plain text into one run", () => {
    expect(statRuns("No stats here.")).toEqual([{ t: "No stats here." }]);
  });
});
