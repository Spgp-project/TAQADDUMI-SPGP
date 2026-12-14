// ---------------------------------------------------------------------------
// Taqaddumi logging
//
// Every module logs through this file, so that when something goes wrong the
// trail of what happened is kept:
//   - printed to the browser console as  [Taqaddumi][category] message {data}
//   - kept in a ring buffer (last 1000 entries) persisted in localStorage,
//     so the log survives a crash or a page reload
//   - viewable, filterable and downloadable in Admin -> Diagnostics, and from
//     the crash screen shown by ErrorBoundary
//   - in the browser console:  taqaddumiLog.dump()  /  taqaddumiLog.download()
//
// Privacy: keys that look like passwords/tokens are replaced by "[redacted]",
// long strings are truncated, nested data is cut at depth 3.
// Works in Node (unit tests): without localStorage the log lives in memory.
// ---------------------------------------------------------------------------

export const LOG_KEY = "spgp.v7.log";
export const MAX_ENTRIES = 1000;
const MAX_STRING = 600;
export const LEVELS = ["debug", "info", "warn", "error"];
const SENSITIVE = /pass(word)?|^pw$|token|secret|apikey/i;

let entries = [];
let storageOk = true;
let consoleLevel = "info"; // debug entries are stored but only printed when enabled
const listeners = new Set();

function storage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function load() {
  const ls = storage();
  if (!ls) {
    storageOk = false;
    return;
  }
  try {
    const raw = ls.getItem(LOG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) entries = parsed.slice(-MAX_ENTRIES);
    }
  } catch (e) {
    entries = [];
    console.warn("[Taqaddumi][log] Stored log was unreadable and has been reset.", e);
  }
}
load();

let saveTimer = null;
function persist(immediate = false) {
  const ls = storage();
  if (!ls || !storageOk) return;
  const write = () => {
    saveTimer = null;
    try {
      ls.setItem(LOG_KEY, JSON.stringify(entries));
    } catch (e) {
      storageOk = false;
      console.warn("[Taqaddumi][log] Could not save the log (storage full or blocked); it is kept in memory only.", e);
    }
  };
  if (immediate) {
    if (saveTimer) clearTimeout(saveTimer);
    write();
  } else if (!saveTimer) {
    saveTimer = setTimeout(write, 250);
  }
}

const trunc = (s) => (typeof s === "string" && s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}… [${s.length - MAX_STRING} more chars]` : s);

export function sanitize(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (value instanceof Error) return { name: value.name, message: value.message, stack: trunc(value.stack || "") };
  if (typeof value === "string") return trunc(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "function") return "[function]";
  if (depth >= 3) return "[…]";
  if (Array.isArray(value)) {
    const out = value.slice(0, 25).map((v) => sanitize(v, depth + 1));
    if (value.length > 25) out.push(`[${value.length - 25} more]`);
    return out;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE.test(k) ? "[redacted]" : sanitize(v, depth + 1);
  return out;
}

function write(level, cat, msg, data) {
  const entry = { t: new Date().toISOString(), level, cat: String(cat || "app"), msg: String(msg) };
  if (data !== undefined) entry.data = sanitize(data);
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  persist(level === "error"); // errors are flushed at once: a crash may follow
  if (LEVELS.indexOf(level) >= LEVELS.indexOf(consoleLevel)) {
    const fn = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
    if (data !== undefined) fn(`[Taqaddumi][${entry.cat}] ${entry.msg}`, entry.data);
    else fn(`[Taqaddumi][${entry.cat}] ${entry.msg}`);
  }
  for (const l of listeners) {
    try {
      l(entry);
    } catch {
      /* a broken listener must never break logging */
    }
  }
  return entry;
}

export function formatEntry(e) {
  return `${e.t} ${e.level.toUpperCase().padEnd(5)} [${e.cat}] ${e.msg}${e.data !== undefined ? ` ${JSON.stringify(e.data)}` : ""}`;
}

export const log = {
  debug: (cat, msg, data) => write("debug", cat, msg, data),
  info: (cat, msg, data) => write("info", cat, msg, data),
  warn: (cat, msg, data) => write("warn", cat, msg, data),
  error: (cat, msg, data) => write("error", cat, msg, data),

  /** Filter by minimum level, category and free text. Newest last. */
  entries({ minLevel = "debug", cat = null, text = "" } = {}) {
    const min = LEVELS.indexOf(minLevel);
    const q = text.trim().toLowerCase();
    return entries.filter(
      (e) =>
        LEVELS.indexOf(e.level) >= min &&
        (!cat || e.cat === cat) &&
        (!q || e.msg.toLowerCase().includes(q) || (e.data && JSON.stringify(e.data).toLowerCase().includes(q)))
    );
  },
  categories: () => [...new Set(entries.map((e) => e.cat))].sort(),
  counts() {
    const c = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const e of entries) c[e.level]++;
    return c;
  },
  clear() {
    entries = [];
    persist(true);
    write("info", "log", "Log cleared");
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  setConsoleLevel(level) {
    if (LEVELS.includes(level)) consoleLevel = level;
  },
  storageOk: () => storageOk,
  /** Write pending entries now (call before a reload). */
  flush: () => persist(true),
  toText: (list = entries) => list.map(formatEntry).join("\n"),
  /** Browser only: save the log as a text file. */
  download(list = entries) {
    try {
      const blob = new Blob([`Taqaddumi log exported ${new Date().toISOString()}\n`, log.toText(list), "\n"], { type: "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `taqaddumi-log-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 0);
      write("info", "log", "Log downloaded", { entries: list.length });
    } catch (e) {
      write("error", "log", "Log download failed", { error: e });
    }
  },
};

/** Browser only: catch everything that escapes React and the async code. */
export function installGlobalHandlers(win) {
  if (!win || win.__taqaddumiHandlers) return;
  win.__taqaddumiHandlers = true;
  win.addEventListener("error", (e) => {
    log.error("runtime", e.message || "Uncaught error", { source: e.filename, line: e.lineno, column: e.colno, error: e.error });
  });
  win.addEventListener("unhandledrejection", (e) => {
    log.error("runtime", "Unhandled promise rejection", { reason: e.reason });
  });
  win.taqaddumiLog = {
    dump: () => console.log(log.toText()),
    entries: log.entries,
    download: () => log.download(),
    clear: log.clear,
    debug: (on = true) => log.setConsoleLevel(on ? "debug" : "info"),
  };
}
