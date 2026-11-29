// Update check: is there a newer release than the one running, and what changed. Updates are
// downloaded from the releases page. Pure — the store fetches the GitHub API and calls this.

export interface ReleaseLite {
  html_url: string;
  published_at?: string;
  tag_name?: string;
  assets?: Array<{ name: string; browser_download_url: string }>;
}

/** Where every update goes: the newest release, with the portable zip under Assets. */
export const RELEASES_URL = "https://github.com/exodux-dev/NexisOverlay/releases/latest";

export interface UpdateOffer {
  /** The new version, e.g. "1.3.0". */
  version: string;
  date: string;
  message: string;
  /** The latest release page (download the portable zip there). */
  url: string;
  /** Commit titles since your version (newest first), when known. */
  changes: string[];
}

/** "v1.10.0" > "1.9.2"? (major.minor.patch, anything else ignored) */
export function isNewerVersion(candidate: string | undefined, current: string | undefined): boolean {
  const parse = (v?: string) => (v ?? "").replace(/^v/, "").split(".").map((x) => parseInt(x, 10) || 0);
  const a = parse(candidate), b = parse(current);
  if (!candidate || !current) return false;
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

/**
 * The update to show: none for a version you chose to skip, except when you check by hand
 * (Settings → Check for updates says a new version is out, so the Update button must be there).
 */
export function shownUpdate(offer: UpdateOffer | undefined, skipVersion: string, manual: boolean): UpdateOffer | null {
  if (!offer) return null;
  return !manual && offer.version === skipVersion ? null : offer;
}

/** A release with a higher version than this app, or nothing. */
export function pickUpdate(o: { release?: ReleaseLite; changes?: string[]; appVersion?: string }): UpdateOffer | undefined {
  const { release } = o;
  if (!release || !isNewerVersion(release.tag_name, o.appVersion)) return undefined;
  return {
    version: (release.tag_name ?? "").replace(/^v/, ""),
    date: release.published_at ?? "",
    message: `Nexis ${release.tag_name}`,
    url: RELEASES_URL,
    changes: (o.changes ?? []).map((c) => c.split("\n")[0]).filter(Boolean).slice(0, 15),
  };
}
