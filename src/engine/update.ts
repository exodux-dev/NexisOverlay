// Update check: is there a newer successful build (or release) than the one running, where to
// download it, and what changed. Pure — the store fetches the GitHub API and calls this.

export interface RunLite {
  head_sha: string;
  html_url: string;
  created_at: string;
  head_commit?: { message?: string };
}
export interface ReleaseLite {
  html_url: string;
  published_at?: string;
  tag_name?: string;
  assets?: Array<{ name: string; browser_download_url: string }>;
}

export interface UpdateOffer {
  sha: string;
  date: string;
  message: string;
  /** Where to download: the release zip when there's a newer release, else the build's page. */
  url: string;
  kind: "release" | "build";
  /** Commit titles since your build (newest first), when known. */
  changes: string[];
  /** A newer release than this app: its version and the download the in-app updater installs
   *  (the portable zip, or a bare exe on older releases). */
  version?: string;
  exeUrl?: string;
  /** The new exe is downloaded and swaps in when Nexis restarts. */
  staged?: boolean;
}

/** "v1.10.0" > "1.9.2"? (major.minor.patch, anything else ignored) */
export function isNewerVersion(candidate: string | undefined, current: string | undefined): boolean {
  const parse = (v?: string) => (v ?? "").replace(/^v/, "").split(".").map((x) => parseInt(x, 10) || 0);
  const a = parse(candidate), b = parse(current);
  if (!candidate || !current) return false;
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

export function pickUpdate(o: { buildSha: string; buildDate: string; run?: RunLite; release?: ReleaseLite; changes?: string[]; appVersion?: string }): UpdateOffer | undefined {
  const { run, release } = o;
  // A release with a higher version than this app: installable in place (the updater takes the
  // exe out of the portable zip).
  const zip = release?.assets?.find((a) => /\.zip$/i.test(a.name));
  const exe = release?.assets?.find((a) => /\.exe$/i.test(a.name));
  const pkg = zip ?? exe;
  if (release && pkg && isNewerVersion(release.tag_name, o.appVersion)) {
    return {
      sha: run?.head_sha ?? "",
      date: release.published_at ?? "",
      message: `Nexis ${release.tag_name}`,
      url: zip?.browser_download_url ?? release.html_url,
      kind: "release",
      changes: (o.changes ?? []).map((c) => c.split("\n")[0]).filter(Boolean).slice(0, 15),
      version: (release.tag_name ?? "").replace(/^v/, ""),
      exeUrl: pkg.browser_download_url,
    };
  }
  if (o.buildSha === "dev" || !run || run.head_sha === o.buildSha || !(run.created_at > o.buildDate)) return undefined;
  const asset = release?.assets?.find((a) => /portable.*\.zip$|\.zip$/i.test(a.name));
  const releaseNewer = !!release?.published_at && release.published_at > o.buildDate && !!asset;
  return {
    sha: run.head_sha,
    date: run.created_at,
    message: (run.head_commit?.message ?? "").split("\n")[0],
    url: releaseNewer ? asset!.browser_download_url : run.html_url,
    kind: releaseNewer ? "release" : "build",
    changes: (o.changes ?? []).map((c) => c.split("\n")[0]).filter(Boolean).slice(0, 15),
  };
}
