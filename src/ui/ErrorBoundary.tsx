import { Component, type ReactNode } from "react";
import { actions } from "../app/store";
import { t } from "../i18n";
import { Icon } from "./icons";
import "./page.css";

/** Keeps one broken view from blanking the whole overlay. */
export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.warn(`[nexis] ${this.props.label} view crashed:`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="center-state">
        <div className="error-card" role="alert">
          <span className="error-icon">
            <Icon name="warning" size={22} />
          </span>
          <h2>{t("This page hit a problem")}</h2>
          <p>{t("Something on this page didn't work as expected. Try again, or go back to Home.")}</p>
          <details className="error-details">
            <summary>{t("Details")}</summary>
            <code>{this.state.error.message}</code>
          </details>
          <div className="error-actions">
            <button type="button" className="btn btn-primary" onClick={() => this.setState({ error: null })}>
              <Icon name="refresh" size={14} />
              {t("Try again")}
            </button>
            {this.props.label !== "home" && (
              <button type="button" className="btn" onClick={() => actions.setTab("home")}>
                <Icon name="home" size={14} />
                {t("Go to Home")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
