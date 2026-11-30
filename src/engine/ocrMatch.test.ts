import { describe, expect, it } from "vitest";
import raw from "../data/augments.json";
import { matchAugments, type OcrLine } from "./ocrMatch";
import type { Augment } from "./types";

const augments = raw as unknown as Augment[];
const line = (text: string, x: number, y = 0.55): OcrLine => ({ text, x, y, w: 0.12, h: 0.03 });

describe("matchAugments", () => {
  it("reads the three card titles left to right", () => {
    const m = matchAugments([line("Get Jinxed", 0.17), line("Heavy Is The Crown", 0.46), line("The Boom and the Bass", 0.75)], augments);
    expect(m.map((x) => x.augment.name)).toEqual(["Get Jinxed", "Heavy Is The Crown", "The Boom and the Bass"]);
  });

  it("prefers the full name over a shorter augment hidden inside it", () => {
    // "HEAVY" is its own augment; it matches the word "Heavy" just as well.
    const [m] = matchAugments([line("Heavy Is The Crown", 0.46)], augments);
    expect(m.augment.name).toBe("Heavy Is The Crown");
    const [h] = matchAugments([line("HEAVY", 0.46)], augments);
    expect(h.augment.name).toBe("HEAVY");
  });
});
