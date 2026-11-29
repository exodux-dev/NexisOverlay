import { Tip } from "./Tip";
import { tf, t as tx } from "../i18n";
import "./build-options.css";

/** Compact "?" explaining how the option lists are ranked (Recommended vs Most played). */
export function OptionsHelp({ top4, note }: { top4?: boolean; note?: string }) {
  const rate = tx(top4 ? "top-4 rate" : "win rate");
  return (
    <Tip
      content={
        <div className="bo-help-tip">
          <p>
            <b>{tx("Recommended")}</b> — {tf("the highest {rate} among builds with at least 3% of games.", { rate })}
          </p>
          <p>
            <b>{tx("Most played")}</b> — {tx("the option picked in the most games.")}
          </p>
          {note && <p className="bo-help-note">{note}</p>}
          <p className="bo-help-note">{tx("Your pick is saved per champion and mode.")}</p>
        </div>
      }
    >
      <span className="bo-help" tabIndex={0} role="img" aria-label={`${tx("How options are ranked")}. ${tx("Recommended")}: ${tf("the highest {rate} among builds with at least 3% of games.", { rate })} ${tx("Most played")}: ${tx("the option picked in the most games.")}`}>
        ?
      </span>
    </Tip>
  );
}
