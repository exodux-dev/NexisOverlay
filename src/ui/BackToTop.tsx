import { useEffect, useState } from "react";
import { t } from "../i18n";
import { Icon } from "./icons";

/** Round "back to top" button at the bottom right of every page, once you've scrolled down a bit. */
export function BackToTop({ page }: { page: string }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [show, setShow] = useState(false);
  // The page's scroll container is re-created on every tab change.
  useEffect(() => {
    const found = document.querySelector<HTMLElement>(".content-col > .content");
    setEl(found);
    setShow(false);
  }, [page]);
  useEffect(() => {
    if (!el) return;
    const onScroll = () => setShow(el.scrollTop > 400);
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [el]);
  if (!show || !el) return null;
  return (
    <button
      type="button"
      className="back-top"
      onClick={() => el.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
      aria-label={t("Back to top")}
      title={t("Back to top")}
    >
      <Icon name="chevronUp" size={18} />
    </button>
  );
}
