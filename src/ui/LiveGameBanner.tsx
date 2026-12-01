import { useEffect, useState } from "react";
import { t } from "../i18n";
import { actions, useApp, type Tab } from "../app/store";
import { Icon } from "./icons";

/** Tabs that already show the current game: no banner there. */
const GAME_TABS: Tab[] = ["champselect", "build", "augments", "enemies"];

// Module-level so they survive a remount (e.g. a language change remounts the window body).
let lastGameTab: Tab = "build";
let closedFor: string | null = null;

/**
 * "You're in a game" bar at the bottom of the window while champ select or a live game is on
 * and you've wandered off to another tab (History, Tiers, Settings…). One click goes back to the
 * last game tab you used. Can be closed for the rest of that game.
 */
export function LiveGameBanner() {
  const tab = useApp((s) => s.tab);
  const inGame = useApp((s) => !!s.live && !s.live.ended);
  const inChampSelect = useApp((s) => !!s.champSelect);
  const phase = inChampSelect ? "champselect" : inGame ? "live" : null;
  const [, rerender] = useState(0);

  if (GAME_TABS.includes(tab) && tab !== "champselect") lastGameTab = tab;
  // Leaving the game (or champ select) brings the banner back for the next one.
  useEffect(() => {
    if (!phase) closedFor = null;
  }, [phase]);

  if (!phase || GAME_TABS.includes(tab) || closedFor === phase) return null;
  const target: Tab = phase === "champselect" ? "champselect" : lastGameTab;
  return (
    <div className="live-banner" role="status">
      <span className="live-banner-dot" aria-hidden="true" />
      <div className="live-banner-text">
        <strong>
          {phase === "champselect" ? t("Champ select") : t("Live game")}
        </strong>
        <span>
          {phase === "champselect"
            ? t("You're in champ select. Return to see the best picks.")
            : t("You're currently in a game. Return to view teams and builds.")}
        </span>
      </div>
      <button
        type="button"
        className="btn btn-primary live-banner-go"
        onClick={() => actions.setTab(target)}
      >
        {phase === "champselect"
          ? t("Return to champ select")
          : t("Return to game")}
      </button>
      <button
        type="button"
        className="live-banner-close"
        onClick={() => {
          closedFor = phase;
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
