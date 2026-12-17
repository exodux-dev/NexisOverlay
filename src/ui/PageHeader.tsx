// The header every top-level page opens with: a small kicker, the page title, one line on what the
// page is for, and when its data was last updated. Actions (a count, a refresh button) sit on the right.

import type { ReactNode } from "react";
import { t, tf } from "../i18n";
import { relativeDate } from "./format";
import "./page.css";

export function PageHeader({
  title,
  kicker,
  sub,
  updatedAt,
  children,
  className = "",
}: {
  /** English text, translated here. */
  title: string;
  kicker?: string;
  sub?: ReactNode;
  /** epoch ms of the data on show ("Updated 5 min ago"). */
  updatedAt?: number;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`page-head ${className}`.trim()}>
      <div className="page-head-text">
        {kicker && <span className="page-kicker">{t(kicker)}</span>}
        <h1 className="page-title">{t(title)}</h1>
        {(sub || updatedAt) && (
          <p className="page-sub">
            {sub && <span className="page-sub-text">{typeof sub === "string" ? t(sub) : sub}</span>}
            {updatedAt ? (
              <span className="page-updated" title={new Date(updatedAt).toLocaleString()}>
                {tf("Updated {t}", { t: relativeDate(new Date(updatedAt).toISOString()) })}
              </span>
            ) : null}
          </p>
        )}
      </div>
      {children && <div className="page-head-extra">{children}</div>}
    </header>
  );
}
