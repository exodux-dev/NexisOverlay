// "What's new" after an update: the changelog entries since the last one you saw. New installs
// skip it (they get the welcome tour) and just remember the current entry.
import { useEffect, useRef, useState } from "react";
import { loadStore, saveStore } from "../bridge";
import { t } from "../i18n";
import { CHANGELOG, entriesSince, type ChangelogEntry } from "../data/changelog";
import { useDialogFocus } from "./useDialogFocus";

const STORE = "whatsnew.json";

export function WhatsNew() {
  const [entries, setEntries] = useState<ChangelogEntry[]>([]);
  const latest = CHANGELOG[0]?.id;

  useEffect(() => {
    if (!latest) return;
    let alive = true;
    void (async () => {
      const seen = await loadStore<{ seen?: string }>(STORE);
      if (!alive) return;
      if (!seen) {
        // First run with this feature: only existing users (tour already done) see the news.
        const tour = await loadStore<{ done?: boolean }>("onboarding.json");
        if (!tour?.done) return void saveStore(STORE, { seen: latest });
        return setEntries(CHANGELOG.slice(0, 2));
      }
      if (seen.seen !== latest) setEntries(entriesSince(seen.seen));
    })();
    return () => {
      alive = false;
    };
  }, [latest]);

  if (!entries.length) return null;
  const close = () => {
    setEntries([]);
    void saveStore(STORE, { seen: latest });
  };
  return <WhatsNewDialog entries={entries} onClose={close} />;
}

function WhatsNewDialog({ entries, onClose: close }: { entries: ChangelogEntry[]; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialog, { initial: ok });
  return (
    <div className="ob-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={dialog}
        className="ob-dialog wn-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wn-title"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          // Close just this dialog; the global Esc would hide the overlay.
          e.preventDefault();
          close();
        }}
      >
        <h2 className="wn-title" id="wn-title">
          {t("What's new in Nexis")}
        </h2>
        <div className="wn-body">
          {entries.map((e) => (
            <section key={e.id} className="wn-entry">
              <h3>{t(e.title)}</h3>
              <ul>
                {e.items.map((it) => (
                  <li key={it}>{t(it)}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="wn-foot">
          <button ref={ok} type="button" className="btn btn-primary btn-sm" onClick={close}>
            {t("Got it")}
          </button>
        </div>
      </div>
    </div>
  );
}
