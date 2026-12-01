import { t } from "../i18n";

/** Empty champion slot while a player is still picking: a grey tile with a gold light running around its edge. */
export function PickingIcon({ size, round }: { size: number; round?: boolean }) {
  return <span className={`pick-slot ${round ? "pick-slot-round" : ""}`} style={{ width: size, height: size }} role="img" aria-label={t("Picking…")} />;
}
