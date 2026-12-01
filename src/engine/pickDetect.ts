// Infers which augment you picked from the background OCR scans alone (no mouse / input reading).
// After a 3-card offer, the game closes or dims the cards you didn't take. Your pick is the card
// that is still read alone either
//  - for PICK_MS in a row (it lingers on screen), or
//  - right before the whole augment screen closes and stays closed for CLOSED_MS (ARAM: Mayhem:
//    the picked card flies away fast).
//  - or, at the moment of the pick, as the one card whose column flashes bright while the others
//    go dark (ARAM: Mayhem: the picked card turns into a white flash and no card text is readable;
//    the scan reports the brightness of vertical strips across the card band).
// A hover tooltip can hide the other cards for a moment, but then the full offer comes back, so
// it isn't taken as a pick. Everything is measured in time, not scans, because scans run faster
// while cards are on screen. A screen that closes with no single card seen leaves the pick
// unknown — the reminder covers that case.

export interface PickTracker {
  /** The current offer (3+ names), once seen. */
  offer: string[];
  /** A single remaining card of the offer, and since when (ms) it has been alone. */
  single?: string;
  singleSince?: number;
  /** Since when (ms) no card of the offer has been read (undefined while cards are read). */
  emptySince?: number;
  /** The last card seen alone since the offer was last read in full (the likely pick). */
  last?: string;
  /** Where each offered card sits across the scanned band (0..1), for the pick flash. */
  xs?: Record<string, number>;
}

/** Brightness at a card's column: the mean of its strip and its neighbors. */
function columnBrightness(bright: number[], x: number): number {
  const n = bright.length;
  const i = Math.min(n - 1, Math.max(0, Math.floor(x * n)));
  const part = bright.slice(Math.max(0, i - 1), Math.min(n, i + 2));
  return part.reduce((a, b) => a + b, 0) / part.length;
}

/** The pick flash: one offered card's column far brighter than every other card's. */
export const FLASH_MIN = 70;
export const FLASH_RATIO = 2.5;
/** The fade after the flash: the picked card still clearly lit while the others are dark. */
export const FADE_MIN = 45;
export const FADE_DARK = 30;
export const FADE_RATIO = 1.8;
/** The fade only counts this soon after the cards stopped being readable. */
export const FADE_WINDOW_MS = 600;
export function flashPick(xs: Record<string, number> | undefined, bright: number[] | undefined, fadeOk = true): string | undefined {
  if (!xs || !bright?.length) return undefined;
  const cols = Object.entries(xs)
    .map(([name, x]) => ({ name, b: columnBrightness(bright, x) }))
    .sort((a, b) => b.b - a.b);
  if (cols.length < 2) return undefined;
  const [top, second] = cols;
  if (top.b >= FLASH_MIN && top.b >= FLASH_RATIO * Math.max(1, second.b)) return top.name;
  // Fading out right after the flash: dimmer, but the other cards are already dark.
  if (fadeOk && top.b >= FADE_MIN && second.b <= FADE_DARK && top.b >= FADE_RATIO * Math.max(1, second.b)) return top.name;
  return undefined;
}

export const NEW_TRACKER: PickTracker = { offer: [] };

/** A single card alone this long is the pick (a hover tooltip doesn't last that long). */
export const PICK_MS = 1500;
/** The screen closed on a single card and stayed closed this long: that card is the pick. */
export const CLOSED_MS = 1000;
/** No card this long: the offer is forgotten. */
const FORGET_MS = 3000;

export function stepPick(
  t: PickTracker,
  names: string[],
  now: number,
  scan?: { xs?: Record<string, number>; bright?: number[] },
): { tracker: PickTracker; picked?: string } {
  const inOffer = names.filter((n) => t.offer.includes(n));
  if (names.length >= 3) {
    // A (new or re-read) full offer; a reroll swaps the cards and starts over.
    const same = names.length === t.offer.length && names.every((n) => t.offer.includes(n));
    const xs = scan?.xs ?? (same ? t.xs : undefined);
    return { tracker: same ? { offer: t.offer, ...(xs ? { xs } : {}) } : { offer: [...names], ...(xs ? { xs } : {}) } };
  }
  if (!t.offer.length) return { tracker: t };
  // The pick flash: the chosen card turns white while the others go dark (nothing readable).
  if (inOffer.length <= 1) {
    const fadeOk = t.emptySince === undefined || now - t.emptySince <= FADE_WINDOW_MS;
    const flash = flashPick(t.xs, scan?.bright, fadeOk);
    if (flash) return { tracker: NEW_TRACKER, picked: flash };
  }
  if (inOffer.length === 1 && names.length === 1) {
    const name = inOffer[0];
    const since = t.single === name && t.singleSince !== undefined ? t.singleSince : now;
    if (now - since >= PICK_MS) return { tracker: NEW_TRACKER, picked: name };
    return { tracker: { offer: t.offer, single: name, singleSince: since, last: name, xs: t.xs } };
  }
  if (!inOffer.length) {
    const since = t.emptySince ?? now;
    if (t.last && now - since >= CLOSED_MS) return { tracker: NEW_TRACKER, picked: t.last };
    if (now - since >= FORGET_MS) return { tracker: NEW_TRACKER };
    return { tracker: { offer: t.offer, emptySince: since, last: t.last, xs: t.xs } };
  }
  // Two cards still readable: in between, nothing decided yet.
  return { tracker: { offer: t.offer, last: t.last, xs: t.xs } };
}
