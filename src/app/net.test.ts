import { describe, expect, it } from "vitest";
import { isNetworkError } from "./net";

describe("isNetworkError", () => {
  it("spots requests that never reached the site", () => {
    for (const e of [
      "TypeError: Failed to fetch",
      "error sending request for url (https://hexmayhem.com/augments)",
      "dns error: failed to lookup address information",
      "operation timed out",
      "net::ERR_INTERNET_DISCONNECTED",
      new TypeError("NetworkError when attempting to fetch resource."),
    ])
      expect(isNetworkError(e), String(e)).toBe(true);
  });
  it("leaves site errors and empty values alone", () => {
    for (const e of ["HTTP 503 for https://op.gg/x", "No tier data on the page (the site may have changed)", "", undefined, null])
      expect(isNetworkError(e), String(e)).toBe(false);
  });
});
