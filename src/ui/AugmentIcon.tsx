import { useState } from "react";
import type { AugmentRarity } from "../engine/types";

const CDRAGON = "https://raw.communitydragon.org/latest/game/assets/ux";

/** CommunityDragon file name for an augment: "The Boom and the Bass" → "theboomandthebass_large.png". */
export function augmentIconFile(name: string): string {
  return `${name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "")}_large.png`;
}

/** Mayhem augments live under ux/kiwi, the ones shared with Arena under ux/cherry: try both. */
export function augmentIconUrls(name: string): string[] {
  const file = augmentIconFile(name);
  return [`${CDRAGON}/kiwi/augments/icons/${file}`, `${CDRAGON}/cherry/augments/icons/${file}`];
}

/** Augment icon with a rarity-coloured frame; falls back to a rarity dot when no picture exists. */
export function AugmentIcon({ name, rarity = "silver", size = 22 }: { name: string; rarity?: AugmentRarity; size?: number }) {
  const urls = augmentIconUrls(name);
  const [i, setI] = useState(0);
  if (i >= urls.length) return <span className="rar-dot" aria-hidden="true" />;
  return (
    <img
      className={`aug-icon aug-icon-${rarity}`}
      src={urls[i]}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      draggable={false}
      onError={() => setI((n) => n + 1)}
    />
  );
}
