import { getState } from "../app/store";
import { t } from "../i18n";
import { toast } from "./Toasts";

/**
 * Copy a link to your OP.GG profile (OP.GG match pages use their own encrypted ids, so the profile
 * is the stable link). In streamer mode the toast doesn't show the link (it holds your Riot ID).
 */
export async function copyOpggLink(url: string): Promise<void> {
  const hidden = getState().settings.streamerMode;
  try {
    await navigator.clipboard.writeText(url);
    toast(t("OP.GG link copied"), "good", { detail: hidden ? t("Paste it anywhere. The link isn't shown here because streamer mode is on.") : url });
  } catch {
    toast(t("Couldn't copy"), "bad", { detail: hidden ? t("The clipboard is unavailable here.") : url });
  }
}
