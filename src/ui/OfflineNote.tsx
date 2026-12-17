// "You're offline" bar above the page while the network is down (or the stats sites can't be
// reached): saved data stays on screen, and "Try again" fetches the stats again.

import { actions, useApp } from "../app/store";
import { t } from "../i18n";
import { Icon } from "./icons";
import "./page.css";

export function OfflineNote() {
  const offline = useApp((s) => s.net === "offline");
  const webOn = useApp((s) => s.settings.webStats);
  if (!offline) return null;
  return (
    <div className="offline-note" role="status">
      <Icon name="power" size={15} />
      <span className="offline-note-text">
        <strong>{t("You're offline")}</strong>
        <span>{t(webOn ? "Showing saved data where there is some. Live stats come back once you're online." : "Builds, guides and your games still work from saved data.")}</span>
      </span>
      <button type="button" className="btn btn-sm offline-note-retry" onClick={() => actions.retryNetwork()}>
        <Icon name="refresh" size={13} />
        {t("Try again")}
      </button>
    </div>
  );
}
