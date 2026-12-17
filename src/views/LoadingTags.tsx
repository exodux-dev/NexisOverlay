// The loading screen's scouting tags: each player's strongest one or two tags, drawn by the HUD
// layer in the gap between the two rows of cards (top row under its cards, bottom row above its
// own), so they don't cover the art, names or the tip line between the rows.
import { useEffect, useState } from "react";
import { useApp } from "../app/store";
import { loadingTagSpot } from "../engine/loadingTags";
import { te } from "../i18nText";
import "./loadingTags.css";

function useViewport() {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}

export function LoadingTags() {
  const tags = useApp((s) => s.loadingTags);
  const loading = useApp((s) => !!s.live?.loading || (s.demo && s.demoStage === "loading"));
  const { w, h } = useViewport();
  if (!loading || !tags.length) return null;
  // Scale with the window: ~13 px text on a 1080p loading screen.
  const font = Math.max(10, Math.round(h * 0.0118));
  return (
    <div className="nl-loading-tags" style={{ fontSize: font }}>
      {tags.map((p) => {
        const spot = loadingTagSpot(p.row, p.col, w, h);
        return (
          <div
            key={`${p.row}-${p.col}`}
            className={`nl-lt nl-lt-${p.row}`}
            data-row={p.row}
            data-col={p.col}
            style={{ left: spot.x, top: spot.y, maxWidth: spot.cardWidth }}
          >
            {p.tags.map((t) => (
              <span key={t.label} className={`nl-lt-tag nl-lt-${t.tone}`}>
                {te(t.label)}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}
