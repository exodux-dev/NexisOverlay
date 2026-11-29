// Keyboard focus for modal dialogs: focus moves into the dialog when it opens, Tab / Shift+Tab
// stay inside while it's open, and focus goes back to the control that opened it on close.
import { useEffect, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keyboard-reachable controls inside `root`, in tab order (visible ones only). */
export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hidden && el.getClientRects().length > 0);
}

export function useDialogFocus(
  dialog: RefObject<HTMLElement | null>,
  opts: {
    /** Focused on open (defaults to the first control in the dialog). */
    initial?: RefObject<HTMLElement | null>;
    /** Where focus returns on close, when the control that opened it is gone (e.g. a menu item). */
    returnTo?: () => HTMLElement | null | undefined;
  } = {},
) {
  useEffect(() => {
    const root = dialog.current;
    const active = document.activeElement as HTMLElement | null;
    const opener = active && active !== document.body && !root?.contains(active) ? active : null;
    if (root && !root.contains(document.activeElement)) (opts.initial?.current ?? focusables(root)[0] ?? root).focus();

    const onKey = (e: KeyboardEvent) => {
      const el = dialog.current;
      if (e.key !== "Tab" || !el) return;
      const f = focusables(el);
      if (!f.length) return e.preventDefault();
      const first = f[0];
      const last = f[f.length - 1];
      const at = document.activeElement;
      if (!el.contains(at)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && at === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Only when focus would otherwise be lost (still in the dialog, or dropped to <body>).
      const now = document.activeElement;
      if (now && now !== document.body && !root?.contains(now)) return;
      const back = opener?.isConnected ? opener : opts.returnTo?.();
      back?.focus({ preventScroll: true });
    };
    // Mount / unmount only: the dialog's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
