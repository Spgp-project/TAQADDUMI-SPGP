// ---------------------------------------------------------------------------
// Data from the server (server/app.js), which keeps it in MySQL. Same functions as localStore.js.
//
// The server checks the sign-in, the role and every value again, whatever the page sends. Each change
// answers with the fresh data, so the page shows what the database holds.
// ---------------------------------------------------------------------------
import { log } from "../log.js";

const TIMEOUT_MS = 60000; // an update from Moodle can take a while

/** True when the page was opened through SPGP's server (it adds a marker) or through `npm run dev`. */
export const openedThroughServer = () => typeof document !== "undefined" && Boolean(document.querySelector('meta[name="spgp-server"]'));

/** kind: "offline" = no answer; "database" = the server runs but MySQL does not; "signed-out"; "refused" = a message for the user */
export class ServerError extends Error {
  constructor(kind, message, status = 0, moodle = null) {
    super(message);
    this.name = "ServerError";
    this.kind = kind;
    this.status = status;
    this.moodle = moodle;
  }
}

export async function request(method, path, body = {}) {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(method === "GET" ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (e) {
    log.error("server", `${method} ${path} got no answer`, { ms: ms(), error: e.message });
    throw new ServerError("offline", "The server does not answer, so nothing was saved. Is the window with “npm run server” still open?");
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.ok && data) {
    log[path === "/api/health" ? "debug" : "info"]("server", `${method} ${path} -> ${res.status}`, { ms: ms() });
    return data;
  }
  const message = data?.error || (res.status >= 502 ? "The server does not answer, so nothing was saved." : `The server answered with an error (HTTP ${res.status}).`);
  log.warn("server", `${method} ${path} -> ${res.status}: ${message}`, { ms: ms() });
  const kind = data?.database === "down" ? "database" : res.status === 401 && path !== "/api/login" ? "signed-out" : !data ? "offline" : "refused";
  throw new ServerError(kind, message, res.status, data?.moodle || null);
}

/** Is there a server with a working database? Returns { ok, version, mysql, moodle } or { ok: false, reason }. */
export async function checkServer() {
  if (!openedThroughServer()) return { ok: false, reason: "none" };
  try {
    const h = await request("GET", "/api/health");
    if (h.database !== "connected") {
      log.warn("server", "The server runs, but its database does not answer; using the built-in demo accounts", { error: h.error });
      return { ok: false, reason: "database", error: h.error };
    }
    log.info("server", "Connected to the server and its database", { version: h.version, mysql: h.mysql, accounts: h.accounts, realRecords: h.records });
    return { ok: true, ...h };
  } catch (e) {
    log.warn("server", "The server does not answer; using the built-in demo accounts", { error: e.message });
    return { ok: false, reason: "offline", error: "SPGP's server does not answer. Start it with: npm run server (on Windows: npm.cmd run server)." };
  }
}

const course = (code) => `/api/courses/${encodeURIComponent(code)}`;
const account = (id) => `/api/accounts/${encodeURIComponent(id)}`;

export function createServerStore() {
  return {
    mode: "server",
    restore: () => request("GET", "/api/state"), // { state: null } when nobody is signed in
    login: (identifier, password) => request("POST", "/api/login", { identifier, password }),
    logout: () => request("POST", "/api/logout"),
    changePassword: (userId, current, next) => request("POST", "/api/password", { current, next }),

    saveGrades: (actor, code, changes, reason) => request("POST", `${course(code)}/grades`, { changes, reason }),
    saveScheme: (actor, code, items, reason) => request("PUT", `${course(code)}/scheme`, { items, reason }),
    saveThresholds: (actor, code, thresholds) => request("PUT", `${course(code)}/thresholds`, { thresholds }),
    enroll: (actor, studentId, code) => request("POST", `${account(studentId)}/enrollments`, { course: code }),
    unenroll: (actor, studentId, code) => request("DELETE", `${account(studentId)}/enrollments/${encodeURIComponent(code)}`),

    createAccount: (actor, u) => request("POST", "/api/accounts", u),
    updateAccount: (actor, id, patch) => request("PATCH", account(id), patch),
    resetAccounts: () => request("POST", "/api/reset", { what: "accounts" }),
    resetAll: () => request("POST", "/api/reset", { what: "all" }),

    previewPortal: (actor, text, fileName) => request("POST", "/api/portal/preview", { text, fileName }),
    confirmPending: (actor, id) => request("POST", `/api/pending/${encodeURIComponent(id)}/confirm`),
    cancelPending: (actor, id) => request("POST", `/api/pending/${encodeURIComponent(id)}/cancel`),

    // Moodle needs the server: the token must never reach the page.
    moodleStatus: (code) => request("GET", `${course(code)}/moodle`),
    moodleItems: (code, moodleId) => request("GET", `${course(code)}/moodle/items/${Number(moodleId)}`),
    saveMoodleLink: (code, link) => request("PUT", `${course(code)}/moodle`, link),
    previewMoodle: (code) => request("POST", `${course(code)}/moodle/preview`),
  };
}

/** The real student records from MySQL. */
export const fetchRealRecords = async () => (await request("GET", "/api/real-records")).datasets;
