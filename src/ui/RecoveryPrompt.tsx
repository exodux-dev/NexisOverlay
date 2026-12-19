// Crash recovery: Nexis restarted during a game it had been following (it or the PC crashed).
// Nothing comes back on its own: when the saved game is this same game (players, mode, start time
// and champion all match, see engine/gameSession.ts), this asks first.
import { actions, MODE_LABEL, useApp } from "../app/store";
import { modeFromGameMode } from "../engine/mode";
import { findChampion } from "../engine/staticData";
import { t, tf } from "../i18n";
import { clock } from "./format";
import { GameIcon } from "./GameIcon";
import { Icon } from "./icons";
import "./recovery.css";

export function RecoveryPrompt() {
  const recovery = useApp((s) => s.recovery);
  const data = useApp((s) => s.data);
  const inGame = useApp((s) => !!s.live && !s.live.ended);
  if (!recovery || !inGame) return null;
  const champ = data ? findChampion(data, recovery.champion) : undefined;
  const kind = modeFromGameMode(recovery.mode);
  const mode = kind ? t(MODE_LABEL[kind]) : recovery.mode;
  const n = recovery.augments.length;
  return (
    <div className="rec-backdrop">
      <section className="rec-card" role="dialog" aria-modal="true" aria-labelledby="rec-title" data-testid="recovery-prompt">
        <header className="rec-head">
          {champ ? <GameIcon src={champ.icon} name={champ.name} size={44} /> : <Icon name="history" size={22} />}
          <div>
            <h2 id="rec-title">{t("Recover your game?")}</h2>
            <p className="rec-sub">
              {[champ?.name ?? recovery.champion, mode, tf("saved at {time}", { time: clock(recovery.gameTime) })].join(" · ")}
            </p>
          </div>
        </header>
        <p className="rec-body">{t("Nexis closed during this game. It saved what it had for this same game: same players, mode and champion.")}</p>
        {n > 0 && (
          <div className="rec-augs">
            <span className="eyebrow">{n === 1 ? t("1 augment") : tf("{n} augments", { n })}</span>
            <ul>
              {recovery.augments.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        )}
        <footer className="rec-actions">
          <button type="button" className="btn btn-ghost" onClick={() => actions.discardRecovery()}>
            {t("Start fresh")}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => actions.recoverGame()} autoFocus>
            <Icon name="refresh" size={14} /> {t("Recover game")}
          </button>
        </footer>
      </section>
    </div>
  );
}
