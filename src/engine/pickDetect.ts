// Infers which augment you picked from the background OCR scans alone (no mouse / input reading).
// After a 3-card offer, the game closes or dims the cards you didn't take. Your pick is the card
// that is still read alone either
//  - for PICK_MS in a row (it lingers on screen), or
//  - right before the whole augment screen closes and stays closed for CLOSED_MS (ARAM: Mayhem:
//    the picked card flies away fast).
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
}

export const NEW_TRACKER: PickTracker = { offer: [] };

/** A single card alone this long is the pick (a hover tooltip doesn't last that long). */
export const PICK_MS = 1500;
/** The screen closed on a single card and stayed closed this long: that card is the pick. */
export const CLOSED_MS = 1000;
/** No card this long: the offer is forgotten. */
const FORGET_MS = 3000;

export function stepPick(t: PickTracker, names: string[], now: number): { tracker: PickTracker; picked?: string } {
  const inOffer = names.filter((n) => t.offer.includes(n));
  if (names.length >= 3) {
    // A (new or re-read) full offer; a reroll swaps the cards and starts over.
    const same = names.length === t.offer.length && names.every((n) => t.offer.includes(n));
    return { tracker: same ? { offer: t.offer } : { offer: [...names] } };
  }
  if (!t.offer.length) return { tracker: t };
  if (inOffer.length === 1 && names.length === 1) {
    const name = inOffer[0];
    const since = t.single === name && t.singleSince !== undefined ? t.singleSince : now;
    if (now - since >= PICK_MS) return { tracker: NEW_TRACKER, picked: name };
    return { tracker: { offer: t.offer, single: name, singleSince: since, last: name } };
  }
  if (!inOffer.length) {
    const since = t.emptySince ?? now;
    if (t.last && now - since >= CLOSED_MS) return { tracker: NEW_TRACKER, picked: t.last };
    if (now - since >= FORGET_MS) return { tracker: NEW_TRACKER };
    return { tracker: { offer: t.offer, emptySince: since, last: t.last } };
  }
  // Two cards still readable: in between, nothing decided yet.
  return { tracker: { offer: t.offer, last: t.last } };
}
