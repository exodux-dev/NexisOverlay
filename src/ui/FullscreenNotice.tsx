// "League is in fullscreen" notice at the top of every page (the Live game page included) while
// the backend sees League running in exclusive fullscreen, where no overlay can draw over the game.
// Hide closes it until League leaves fullscreen and enters it again; "Don't show again" turns it
// off for good (the Window group in Settings brings it back).
import { useEffect, useState } from "react";
import { actions, useApp } from "../app/store";
import { t } from "../i18n";
import { Icon } from "./icons";

// Module-level so it survives a remount (a language change or a page switch remounts the page).
let hidden = false;

export function FullscreenNotice() {
  const on = useApp((s) => s.fullscreenExclusive);
  const off = useApp((s) => s.settings.fullscreenNoticeOff);
  const [, rerender] = useState(0);

  // Out of fullscreen: the next time League goes fullscreen, the notice shows again.
  useEffect(() => {
    if (!on) hidden = false;
  }, [on]);

  if (!on || off || hidden) return null;
  return (
    <div className="fs-notice" role="alert" data-testid="fullscreen-notice">
      <span className="fs-notice-icon" aria-hidden="true">
        <Icon name="warning" size={18} />
      </span>
      <div className="fs-notice-text">
        <strong>{t("League is in fullscreen, so Nexis can't draw over it.")}</strong>
        <span>{t("Switch to Borderless: in game, Esc → Video → Window Mode → Borderless.")}</span>
      </div>
      <div className="fs-notice-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void actions.updateSettings({ fullscreenNoticeOff: true })}>
          {t("Don't show again")}
        </button>
        <button
          type="button"
          className="fs-notice-close"
          onClick={() => {
            hidden = true;
            rerender((n) => n + 1);
          }}
          aria-label={t("Hide")}
          title={t("Hide")}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </div>
  );
}
