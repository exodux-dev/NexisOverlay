import { t } from "../i18n";
import { toast } from "./Toasts";

/** Copy a link to your OP.GG profile (OP.GG match pages use their own encrypted ids, so the profile is the stable link). */
export async function copyOpggLink(url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url);
    toast(t("OP.GG link copied"), "good", { detail: url });
  } catch {
    toast(t("Couldn't copy"), "bad", { detail: url });
  }
}
