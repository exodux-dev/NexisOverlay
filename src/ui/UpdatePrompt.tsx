// Asks once per version (outside a game) whether to install a new release: Update now / Later /
// Skip this version. "Install updates automatically" (Settings → About) skips the question.
import { useState } from "react";
import { actions, useApp } from "../app/store";
import { t as tx } from "../i18n";
import { Icon } from "./icons";
import "./update-prompt.css";

const asked = new Set<string>();

export function UpdatePrompt() {
  const update = useApp((s) => s.update);
  const inGame = useApp((s) => !!s.live);
  const auto = useApp((s) => s.settings.autoUpdate);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [, force] = useState(0);
  if (!update?.exeUrl || !update.version || auto || inGame || asked.has(update.version)) return null;
  const close = () => {
    asked.add(update.version!);
    force((n) => n + 1);
  };
  return (
    <div className="upd-prompt" role="dialog" aria-label={`Nexis ${update.version} is out`}>
      <div className="upd-head">
        <span className="upd-icon">
          <Icon name="spark" size={16} />
        </span>
        <strong>{`Nexis ${update.version} ${tx("is out")}`}</strong>
      </div>
      {update.changes.length > 0 && (
        <ul className="upd-changes">
          {update.changes.slice(0, 3).map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      )}
      <p className="upd-note">
        {failed ? tx("The download didn't work. Try again later, or use Download in the Update menu.") : tx("Update now downloads it and restarts Nexis. Your settings and history stay as they are.")}
      </p>
      <div className="upd-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void actions.skipUpdate(update.version!).then(close)}>
          {tx("Skip this version")}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={close}>
          {tx("Later")}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setFailed(false);
            void actions.installUpdate().then((ok) => {
              if (!ok) {
                setBusy(false);
                setFailed(true);
              }
            });
          }}
        >
          {busy ? tx("Downloading…") : tx("Update now")}
        </button>
      </div>
    </div>
  );
}
