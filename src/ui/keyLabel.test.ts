import { describe, expect, it } from "vitest";
import { keyLabel } from "./keyLabel";

describe("keyLabel", () => {
  it("shows the Windows key as Win", () => {
    expect(keyLabel("Super+G")).toBe("Win+G");
    expect(keyLabel("Super+Alt+R")).toBe("Win+Alt+R");
    expect(keyLabel("Ctrl+Shift+L")).toBe("Ctrl+Shift+L");
    expect(keyLabel("`")).toBe("`");
    expect(keyLabel("")).toBe("");
  });
});
