// Telling a network failure (offline, DNS, connection refused, a timeout) apart from a site that
// answered with an error or changed its page. Used for the "You're offline" notes and messages.

const NETWORK_ERROR =
  /failed to fetch|networkerror|network request failed|load failed|internet|offline|ENOTFOUND|ECONNREFUSED|ECONNRESET|timed? ?out|error sending request|dns error|connection (refused|reset|closed)|tcp connect error|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED/i;

/** The error looks like the request never reached the site (no internet, DNS, refused, timeout). */
export function isNetworkError(error: unknown): boolean {
  const e = String(error ?? "").trim();
  return !!e && NETWORK_ERROR.test(e);
}

/** The browser / WebView says there's no network at all (unknown counts as online). */
export function browserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}
