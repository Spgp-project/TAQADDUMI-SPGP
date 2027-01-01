import React, { useCallback, useEffect, useRef, useState } from "react";
import Login from "./components/Login.jsx";
import StudentView from "./components/StudentView.jsx";
import InstructorView from "./components/InstructorView.jsx";
import AdminView from "./components/AdminView.jsx";
import RealRecords from "./components/RealRecords.jsx";
import ChangePassword from "./components/ChangePassword.jsx";
import { createLocalStore } from "./data/localStore.js";
import { createServerStore, checkServer, openedThroughServer, ServerError } from "./data/serverStore.js";
import { pingModel, loadLlmSettings } from "./llm/client.js";
import { log } from "./log.js";

const publicUser = (a) => {
  const { password, ...u } = a;
  return u;
};

const DB_BADGE = {
  none: { cls: "", text: "No database: built-in demo data", title: "This page was opened without SPGP's server, so it uses the demo accounts and the copy of the real records that are built into it. To use the database, run: npm run server" },
  checking: { cls: "checking", text: "checking database…", title: "" },
  ok: { cls: "ok", text: "MySQL connected", title: "Accounts, marks and the change history are kept in the database. Click to load them again." },
  bad: { cls: "bad", text: "Database offline: built-in demo data", title: "Click to try again." },
};

export default function App() {
  // ---- where the data comes from: SPGP's server with MySQL, or the accounts built into the page ----
  const [session, setSession] = useState(() => {
    if (openedThroughServer()) return { store: null, data: null };
    const store = createLocalStore();
    return { store, data: store.restore().state || null };
  });
  const [conn, setConn] = useState({ state: openedThroughServer() ? "checking" : "none" });
  const [problem, setProblem] = useState(null); // the server stopped answering while somebody was working
  const [notice, setNotice] = useState(null); // shown on the sign-in screen
  const { store, data } = session;

  const connect = useCallback(async () => {
    setConn({ state: "checking" });
    setProblem(null);
    let why = await checkServer();
    if (why.ok) {
      try {
        const s = createServerStore();
        const r = await s.restore();
        setSession({ store: s, data: r.state || null });
        setConn({ state: "ok", mysql: why.mysql });
        return;
      } catch (e) {
        log.error("server", "The data could not be loaded; using the built-in demo accounts", { error: e });
        why = { reason: e.kind || "offline", error: e.message };
      }
    }
    const s = createLocalStore();
    setSession({ store: s, data: s.restore().state || null });
    setConn({ state: "bad", error: why.error });
  }, []);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !openedThroughServer()) return;
    started.current = true; // React's StrictMode runs effects twice in development
    connect();
  }, [connect]);

  const endSession = () => {
    setSession((s) => ({ ...s, data: null }));
    setNotice("You have been signed out, because the session ended or the server was started again. Please sign in again.");
  };

  /**
   * Run one action of the store. Returns its result, or { error } with a message for the user.
   * With the built-in accounts the result is there at once; the server takes a moment.
   */
  const act = async (fn) => {
    try {
      const r = (await fn(store)) || {};
      if (r.state) setSession((s) => ({ ...s, data: r.state }));
      if (problem) setProblem(null);
      return r;
    } catch (e) {
      if (!(e instanceof ServerError)) {
        log.error("app", "An action failed", { error: e });
        return { error: "Something went wrong. The details are in the system log." };
      }
      if (e.kind === "signed-out") endSession();
      else if (e.kind !== "refused") setProblem(e.message);
      return { error: e.message, moodle: e.moodle };
    }
  };

  // ---- Ollama ----
  const [status, setStatus] = useState({ state: "checking" });
  const check = useCallback(async () => {
    setStatus({ state: "checking" });
    const r = await pingModel();
    setStatus(r.ok ? { state: "ok", model: loadLlmSettings().model, hasModel: r.hasModel, params: r.parameterSize } : { state: "bad", error: r.error });
  }, []);
  useEffect(() => { check(); }, [check]);

  // ---- who is signed in ----
  const [showPw, setShowPw] = useState(false);
  const [showRecords, setShowRecords] = useState(false);
  const account = data?.user ? data.accounts.find((x) => x.id === data.user.id) : null;
  const user = account && account.active ? publicUser(account) : null;
  const actor = user ? { id: user.id, name: user.name, role: user.role } : null;

  const login = async (identifier, password) => {
    const r = await act((s) => s.login(identifier, password));
    if (!r.error) { setNotice(null); setShowRecords(false); }
    return r;
  };
  const logout = async () => {
    log.info("auth", "Signed out", { account: user?.id });
    setSession((s) => ({ ...s, data: null }));
    setShowPw(false);
    setShowRecords(false);
    await act((s) => s.logout());
  };
  const reload = async () => {
    const r = await act((s) => s.restore());
    if (!r.error && !r.state) endSession();
  };

  const actions = {
    onGradeChanges: (course, changes, reason = "") => act((s) => s.saveGrades(actor, course, changes, reason)),
    onSaveScheme: (course, items, reason = "") => act((s) => s.saveScheme(actor, course, items, reason)),
    onSaveThresholds: (course, thresholds) => act((s) => s.saveThresholds(actor, course, thresholds)),
    onLlmChange: check,
  };
  const sources = store && {
    mode: store.mode,
    previewPortal: (text, fileName, allowedCourses) => act((s) => s.previewPortal(actor, text, fileName, allowedCourses)),
    confirm: (id) => act((s) => s.confirmPending(actor, id)),
    cancel: (id) => act((s) => s.cancelPending(actor, id)),
    moodleStatus: (code) => act((s) => s.moodleStatus(code)),
    moodleItems: (code, moodleId) => act((s) => s.moodleItems(code, moodleId)),
    saveMoodleLink: (code, link) => act((s) => s.saveMoodleLink(code, link)),
    previewMoodle: (code) => act((s) => s.previewMoodle(code)),
  };

  const initials = (name) => name.split(/\s+/).filter((w) => !/^dr\.?$/i.test(w)).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const db = DB_BADGE[conn.state];
  const mayOpenRecords = store && !showRecords && (!user || user.role !== "student");

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden="true"><svg viewBox="0 0 64 64" width="22" height="22"><circle cx="32" cy="32" r="21" fill="none" stroke="#0d1220" strokeOpacity=".25" strokeWidth="5"/><path d="M32 11 A21 21 0 1 1 11 32" fill="none" stroke="#0d1220" strokeWidth="5" strokeLinecap="round"/><path d="M22 41 L29 33 L34 37 L42 26" fill="none" stroke="#0d1220" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"/><path d="M36 25 L42.5 25.5 L42 32" fill="none" stroke="#0d1220" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"/></svg></span>TAQADDUMI (SPGP)</div>
        {user && <span className="user-chip"><span className="avatar">{initials(user.name)}</span><span>{user.name} <span className="role-tag">· {user.role === "admin" ? "registrar" : user.role}{user.program ? ` · ${user.program}` : ""}</span></span></span>}
        <span className="spacer" />
        {mayOpenRecords && user && <button className="btn ghost sm topbar-records" onClick={() => setShowRecords(true)}>Real records</button>}
        <button className={`dbstatus ${db.cls}`} onClick={() => (conn.state === "ok" ? (user ? reload() : connect()) : conn.state === "bad" && connect())} title={conn.error || db.title} aria-label={`Database: ${db.text}`}>
          <span className="dot" />{db.text}
        </button>
        <button className={`status ${status.state}`} onClick={check} title="Click to check Ollama again">
          <span className="dot" />
          {status.state === "checking" && "checking Ollama…"}
          {status.state === "ok" && (status.hasModel ? `Ollama: ${status.model}${status.params ? ` (${status.params})` : ""}` : `Ollama up, model "${status.model}" not installed`)}
          {status.state === "bad" && "Ollama offline: fuzzy-engine text only"}
        </button>
        {user && <button className="btn ghost sm topbar-pw" onClick={() => setShowPw(true)}>Change password</button>}
        {user && <button className="btn ghost sm topbar-out" onClick={logout}>Sign out</button>}
      </header>
      {conn.state === "bad" && <div className="banner" role="status"><span><strong>The database is not connected.</strong> The page uses its built-in demo accounts; what you change stays in this browser. {conn.error}</span><button className="btn sm" onClick={connect}>Try again</button></div>}
      {problem && <div className="banner lost" role="alert"><span><strong>Connection lost.</strong> {problem}</span><button className="btn sm" onClick={reload}>Try again</button></div>}
      {!store ? <div className="loading-screen">Connecting to the database…</div>
        : showRecords ? <RealRecords fromServer={store.mode === "server"} onClose={() => setShowRecords(false)} closeLabel={user ? "Back to my view" : "Back to sign-in"} />
        : !user ? <Login key={store.mode} onLogin={login} mode={store.mode} notice={notice} onShowRecords={() => setShowRecords(true)} />
        : user.role === "student" ? <StudentView user={user} courseConfigs={data.courseConfigs} />
        : user.role === "admin" ? (
          <AdminView user={user} accounts={data.accounts} courseConfigs={data.courseConfigs} audit={data.audit} {...actions} sources={sources}
            onCreateAccount={(u) => act((s) => s.createAccount(actor, u))}
            onUpdateAccount={(id, patch, what) => act((s) => s.updateAccount(actor, id, patch, what))}
            onEnroll={(id, course) => act((s) => s.enroll(actor, id, course))}
            onUnenroll={(id, course) => act((s) => s.unenroll(actor, id, course))}
            onReset={() => act((s) => s.resetAccounts(actor))}
            onResetAll={store.resetAll ? () => act((s) => s.resetAll()) : null} />
        ) : (
          <InstructorView user={user} accounts={data.accounts} courseConfigs={data.courseConfigs} audit={data.audit} {...actions} sources={sources} />
        )}
      {showPw && user && <ChangePassword onChange={(cur, next) => act((s) => s.changePassword(user.id, cur, next))} onClose={() => setShowPw(false)} />}
    </div>
  );
}
