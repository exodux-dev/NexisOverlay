// How worrying a threat meter value is (kept apart from threat.ts, which carries the item tables,
// so the in-game HUD window can color its flags without loading them).

export function threatLevel(v: number): "low" | "medium" | "high" | "extreme" {
  if (v >= 0.8) return "extreme";
  if (v >= 0.55) return "high";
  if (v >= 0.3) return "medium";
  return "low";
}
