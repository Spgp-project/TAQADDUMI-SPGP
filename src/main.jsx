import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { log, installGlobalHandlers } from "./log.js";
import { APP_VERSION, BUILD_TIME, DATA_VERSION, DATA_VERSION_NOTE, STORAGE_KEYS, LEGACY_KEYS, LEGACY_PREFIXES } from "./config.js";
import "./styles.css";

installGlobalHandlers(window);
log.info("app", `Taqaddumi ${APP_VERSION} started`, { build: BUILD_TIME, page: location.protocol === "file:" ? "opened from a file" : location.origin, viewport: `${innerWidth}x${innerHeight}`, storage: log.storageOk() ? "available" : "blocked" });

// Version 0.6 stored fictional courses that do not exist in the real catalogue; remove them once.
try {
  const removed = [];
  for (const k of LEGACY_KEYS) if (localStorage.getItem(k) !== null) { localStorage.removeItem(k); removed.push(k); }
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && LEGACY_PREFIXES.some((p) => k.startsWith(p))) { localStorage.removeItem(k); removed.push(k); }
  }
  if (removed.length) log.info("app", "Removed data saved by version 0.6 (fictional courses)", { keys: removed });
} catch (e) {
  log.warn("app", "Could not check for data from older versions", { error: e });
}

// Demo data saved by an earlier build is out of date (grading schemes, account names): reset it once.
try {
  const saved = localStorage.getItem(STORAGE_KEYS.dataVersion);
  if (saved !== DATA_VERSION) {
    const keys = [STORAGE_KEYS.accounts, STORAGE_KEYS.courseConfigs, STORAGE_KEYS.audit].filter((k) => localStorage.getItem(k) !== null);
    for (const k of keys) localStorage.removeItem(k);
    localStorage.setItem(STORAGE_KEYS.dataVersion, DATA_VERSION);
    if (keys.length) log.info("app", `Demo data reset for data version ${DATA_VERSION}`, { from: saved || "none", reason: DATA_VERSION_NOTE, keys });
  }
} catch (e) {
  log.warn("app", "Could not check the version of the saved demo data", { error: e });
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
