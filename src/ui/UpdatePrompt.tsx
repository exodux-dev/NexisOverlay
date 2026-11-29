// Tells you once per version (outside a game) that a new release is out: Download / Later / Skip
// this version. Download opens the latest release page.
import { useState } from "react";
import { actions, useApp } from "../app/store";
import { openUrl } from "../bridge";
import { t as tx } from "../i18n";
import { Icon } from "./icons";
import "./update-prompt.css";

const asked = new Set<string>();

export function UpdatePrompt() {
  const update = useApp((s) => s.update);
  const inGame = useApp((s) => !!s.live);
  const [, force] = useState(0);
  if (!update || inGame || asked.has(update.version)) return null;
  const close = () => {
    asked.add(update.version);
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
      <p className="upd-note">{tx("Get NexisOverlay-portable.zip from the release page and unzip it over this folder. Your settings and history stay as they are.")}</p>
      <div className="upd-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void actions.skipUpdate(update.version).then(close)}>
          {tx("Skip this version")}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={close}>
          {tx("Later")}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => {
            void openUrl(update.url);
            close();
          }}
        >
          {tx("Download")}
        </button>
      </div>
    </div>
  );
}
