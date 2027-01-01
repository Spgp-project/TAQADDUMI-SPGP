import React from "react";
import { log } from "../log.js";
import { STORAGE_KEYS } from "../config.js";
import { openedThroughServer } from "../data/serverStore.js";

// Catches any crash inside the interface, writes it to the log with the
// component stack, and offers recovery instead of a blank page.
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    log.error("ui", "The interface crashed", { error, componentStack: info?.componentStack });
  }

  resetData = () => {
    if (!confirm("Reset the demo data on this device? Accounts, marks, grading schemes, change history and chats go back to the seed. The log is kept.")) return;
    for (const k of Object.values(STORAGE_KEYS)) if (k !== STORAGE_KEYS.llm) localStorage.removeItem(k);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`${STORAGE_KEYS.chat}.`)) localStorage.removeItem(k);
    }
    log.warn("ui", "Demo data reset from the crash screen");
    location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <div className="crash-card">
          <h2>Something went wrong</h2>
          <p className="muted">The page hit an error and stopped drawing. The details were saved to the log, so the team can see exactly what happened.</p>
          <pre className="mono">{String(this.state.error?.message || this.state.error)}</pre>
          <div className="actions">
            <button className="btn primary" onClick={() => log.download()}>Download log</button>
            <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button>
            <button className="btn" onClick={() => location.reload()}>Reload page</button>
            {/* With the server the data is in MySQL: clearing this browser would repair nothing. */}
            {!openedThroughServer() && <button className="btn ghost" onClick={this.resetData}>Reset demo data</button>}
          </div>
        </div>
      </div>
    );
  }
}
