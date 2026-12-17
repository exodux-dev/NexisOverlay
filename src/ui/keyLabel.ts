// How a shortcut is shown to the user. Shortcuts are stored in the accelerator format the backend
// registers ("Super+G"), but on Windows that key is labelled Win.
export function keyLabel(combo: string): string {
  return combo
    .split("+")
    .map((k) => (k === "Super" || k === "Meta" || k === "Cmd" || k === "CommandOrControl" ? (k === "CommandOrControl" ? "Ctrl" : "Win") : k))
    .join("+");
}
