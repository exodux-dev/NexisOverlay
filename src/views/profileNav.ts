// Opening a match page in Profile from elsewhere (the post-game summary's "View in Profile").
//
//   openProfileMatch(record.id);          // switches to Profile, which shows that match
//   const id = takeProfileMatch();        // Profile, when it mounts
//   useEffect(() => onProfileMatch(show)); // Profile, while it's already open

import { actions } from "../app/store";

let pending: string | null = null;
const listeners = new Set<(id: string) => void>();

/** Show a recorded game's match page in Profile. */
export function openProfileMatch(id: string) {
  actions.setTab("history");
  if (listeners.size) {
    pending = null;
    for (const f of listeners) f(id);
  } else pending = id;
}

/** The match asked for before Profile was open (cleared once taken). */
export function takeProfileMatch(): string | null {
  const id = pending;
  pending = null;
  return id;
}

/** Listen for match requests while Profile is open; returns the unsubscribe function. */
export function onProfileMatch(f: (id: string) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}
