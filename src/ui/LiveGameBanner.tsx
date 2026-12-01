import { useEffect, useState } from "react";
import { t } from "../i18n";
import { actions, useApp } from "../app/store";
import { Icon } from "./icons";

// Module-level so it survives a remount (e.g. a language change remounts the window body).
let closedFor: string | null = null;

/**
 * "You're in a game" bar at the bottom of the window while champ select or a live game is on
 * and you've wandered off the Live game page (History, Tiers, Settings…). One click goes back.
 * Can be closed for the rest of that phase; augment / stat cards on offer bring it back.
 */
export function LiveGameBanner() {
  const tab = useApp((s) => s.tab);
  const inGame = useApp((s) => !!s.live && !s.live.ended);
  const inChampSelect = useApp((s) => !!s.champSelect);
  const offer = useApp((s) => !!s.live && (s.offered.length > 0 || s.statCards.length > 0));
  const phase = inChampSelect ? "champselect" : inGame ? "live" : null;
  const [, rerender] = useState(0);

  // Leaving the game (or champ select) brings the banner back for the next one.
  useEffect(() => {
    if (!phase) closedFor = null;
  }, [phase]);

  const key = offer ? "offer" : phase;
  if (!phase || tab === "live" || tab === "champselect" || closedFor === key) return null;
  return (
    <div className={`live-banner ${offer ? "live-banner-offer" : ""}`} role="status">
      <span className="live-banner-dot" aria-hidden="true" />
      <div className="live-banner-text">
        <strong>{offer ? t("Augments offered") : phase === "champselect" ? t("Champ select") : t("Live game")}</strong>
        <span>
          {offer
            ? t("Cards are on screen. Return to the game page to see them ranked.")
            : phase === "champselect"
              ? t("You're in champ select. Return to see the best picks.")
              : t("You're currently in a game. Return to view teams and builds.")}
        </span>
      </div>
      <button type="button" className="btn btn-primary live-banner-go" onClick={() => actions.setTab("live")}>
        {phase === "champselect" ? t("Return to champ select") : t("Return to game")}
      </button>
      <button
        type="button"
        className="live-banner-close"
        onClick={() => {
          closedFor = key;
          rerender((n) => n + 1);
        }}
        aria-label={t("Hide")}
        title={t("Hide")}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
