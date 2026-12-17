import React, { useCallback, useEffect, useState } from "react";
import Login from "./components/Login.jsx";
import StudentView from "./components/StudentView.jsx";
import InstructorView from "./components/InstructorView.jsx";
import AdminView from "./components/AdminView.jsx";
import ChangePassword from "./components/ChangePassword.jsx";
import { loadAccounts, saveAccounts, resetAccounts, authenticate } from "./data/accounts.js";
import { repairConfigs, diffItems, describeSchemeChange, describeThresholdChange } from "./data/grades.js";
import { loadAudit, appendAudit, auditEntry } from "./data/audit.js";
import { pingModel, loadLlmSettings } from "./llm/client.js";
import { STORAGE_KEYS } from "./config.js";
import { log } from "./log.js";

function loadConfigs() {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.courseConfigs) || "null");
  } catch (e) {
    log.error("config", "Stored grading schemes could not be read; using the defaults", { error: e });
  }
  return repairConfigs(stored);
}
function saveConfigs(configs) {
  try {
    localStorage.setItem(STORAGE_KEYS.courseConfigs, JSON.stringify(configs));
  } catch (e) {
    log.error("config", "Grading schemes could not be saved (storage full or blocked)", { error: e });
  }
}
function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.session) || "null");
  } catch (e) {
    log.warn("auth", "Stored session was unreadable; signing out", { error: e });
    return null;
  }
}
function saveSession(s) {
  try {
    if (s) localStorage.setItem(STORAGE_KEYS.session, JSON.stringify(s));
    else localStorage.removeItem(STORAGE_KEYS.session);
  } catch (e) {
    log.warn("auth", "Session could not be saved; you will be signed out on reload", { error: e });
  }
}
const publicUser = (a) => {
  const { password, ...u } = a;
  return u;
};

export default function App() {
  const [accounts, setAccounts] = useState(loadAccounts);
  const [courseConfigs, setCourseConfigs] = useState(loadConfigs);
  const [audit, setAudit] = useState(loadAudit);
  const [userId, setUserId] = useState(() => {
    const s = loadSession();
    if (!s) return null;
    const a = loadAccounts().find((x) => x.id === s.id && x.active);
    if (!a) {
      log.info("auth", "Saved session no longer matches an active account; signed out", { account: s.id });
      return null;
    }
    log.info("auth", "Session restored", { account: a.id, role: a.role });
    return a.id;
  });
  const [status, setStatus] = useState({ state: "checking" });
  const [showPw, setShowPw] = useState(false);

  const check = useCallback(async () => {
    setStatus({ state: "checking" });
    const r = await pingModel();
    setStatus(r.ok ? { state: "ok", model: loadLlmSettings().model, hasModel: r.hasModel, params: r.parameterSize } : { state: "bad", error: r.error });
  }, []);
  useEffect(() => { check(); }, [check]);

  const account = userId ? accounts.find((x) => x.id === userId) : null;
  const user = account && account.active ? publicUser(account) : null;
  const actor = user ? { id: user.id, name: user.name, role: user.role } : null;

  // ---- writes (persist on this device) ----
  const updateAccounts = (next) => { setAccounts(next); saveAccounts(next); };
  const record = (entries) => { if (entries.length) setAudit(appendAudit(audit, entries)); };

  const login = (identifier, password) => {
    const r = authenticate(accounts, identifier, password);
    if (r.user) {
      setUserId(r.user.id);
      saveSession({ id: r.user.id });
      log.info("auth", `Signed in as ${r.user.role}`, { account: r.user.id });
    } else {
      log.warn("auth", "Sign-in refused", { identifier: String(identifier || "").trim().slice(0, 60), reason: r.reason });
    }
    return r;
  };
  const logout = () => {
    log.info("auth", "Signed out", { account: userId });
    setUserId(null);
    saveSession(null);
  };
  const changePassword = (current, next) => {
    if (!account || account.password !== current) {
      log.warn("auth", "Password change refused: current password incorrect", { account: userId });
      return { error: "Current password is incorrect." };
    }
    updateAccounts(accounts.map((x) => (x.id === userId ? { ...x, password: next } : x)));
    log.info("auth", "Password changed by the account owner", { account: userId });
    return { ok: true };
  };

  /**
   * Marks and attendance. changes: [{ studentId, kind: "mark" | "attendance", itemId?, to, type?, note? }]
   * Returns the number of values that actually changed.
   */
  const applyGradeChanges = (course, changes, reason = "") => {
    const items = courseConfigs[course]?.items || [];
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    const entries = [];
    const next = accounts.map((a) => {
      const mine = changes.filter((c) => c.studentId === a.id);
      const e = a.enrollments?.[course];
      if (!mine.length || !e) return a;
      let attendance = e.attendance;
      const marks = { ...(e.marks || {}) };
      for (const c of mine) {
        if (c.kind === "attendance") {
          if (attendance === c.to) continue;
          entries.push(auditEntry({ actor, course, type: "attendance", studentId: a.id, studentName: a.name, from: attendance, to: c.to, reason }));
          attendance = c.to;
        } else {
          const from = marks[c.itemId] ?? null;
          if (from === c.to) continue;
          const it = byId[c.itemId];
          entries.push(auditEntry({ actor, course, type: c.type || "mark", studentId: a.id, studentName: a.name, itemId: c.itemId, itemName: it?.name ?? c.itemId, max: it?.max ?? null, from, to: c.to, reason, note: c.note }));
          marks[c.itemId] = c.to;
        }
      }
      return { ...a, enrollments: { ...a.enrollments, [course]: { ...e, attendance, marks } } };
    });
    const unknown = changes.filter((c) => !accounts.some((a) => a.id === c.studentId && a.enrollments?.[course]));
    if (unknown.length) log.warn("grades", "Some changes were ignored: student not enrolled in the course", { course, students: [...new Set(unknown.map((c) => c.studentId))] });
    if (entries.length) {
      updateAccounts(next);
      record(entries);
    }
    return entries.length;
  };

  const saveScheme = (course, items, reason = "") => {
    const before = courseConfigs[course];
    const diff = diffItems(before.items, items);
    if (!diff.changed) return;
    const removed = new Set(diff.removed.map((i) => i.id));
    const entries = [];
    if (removed.size) {
      // Marks of removed items are deleted; each deleted mark is recorded so nothing disappears silently.
      updateAccounts(accounts.map((a) => {
        const e = a.enrollments?.[course];
        if (!e) return a;
        const marks = { ...(e.marks || {}) };
        for (const it of diff.removed) {
          const from = marks[it.id];
          if (from !== null && from !== undefined) entries.push(auditEntry({ actor, course, type: "mark", studentId: a.id, studentName: a.name, itemId: it.id, itemName: it.name, max: it.max, from, to: null, reason, note: "item removed from the grading scheme" }));
          delete marks[it.id];
        }
        return { ...a, enrollments: { ...a.enrollments, [course]: { ...e, marks } } };
      }));
    }
    const next = { ...courseConfigs, [course]: { ...before, items } };
    setCourseConfigs(next);
    saveConfigs(next);
    entries.unshift(auditEntry({ actor, course, type: "scheme", reason, note: describeSchemeChange(diff, items, entries.length) }));
    record(entries);
  };

  const saveThresholds = (course, thresholds) => {
    const before = courseConfigs[course];
    const next = { ...courseConfigs, [course]: { ...before, thresholds } };
    setCourseConfigs(next);
    saveConfigs(next);
    record([auditEntry({ actor, course, type: "thresholds", note: describeThresholdChange(before.thresholds, thresholds) })]);
  };

  const enroll = (studentId, course) => {
    const items = courseConfigs[course]?.items || [];
    const s = accounts.find((a) => a.id === studentId);
    updateAccounts(accounts.map((a) => (a.id === studentId ? { ...a, enrollments: { ...(a.enrollments || {}), [course]: { attendance: 100, marks: Object.fromEntries(items.map((i) => [i.id, null])) } } } : a)));
    record([auditEntry({ actor, course, type: "enrollment-add", studentId, studentName: s?.name, note: `Enrolled in ${course}` })]);
  };
  const unenroll = (studentId, course) => {
    const s = accounts.find((a) => a.id === studentId);
    const e = s?.enrollments?.[course];
    const items = courseConfigs[course]?.items || [];
    const kept = e ? items.filter((i) => e.marks?.[i.id] !== null && e.marks?.[i.id] !== undefined).map((i) => `${i.name} ${Math.round(e.marks[i.id] * i.max) / 100}/${i.max}`) : [];
    updateAccounts(accounts.map((a) => {
      if (a.id !== studentId) return a;
      const en = { ...(a.enrollments || {}) };
      delete en[course];
      return { ...a, enrollments: en };
    }));
    record([auditEntry({ actor, course, type: "enrollment-remove", studentId, studentName: s?.name, note: `Removed from ${course}${e ? ` (attendance ${e.attendance}%${kept.length ? `; marks deleted: ${kept.join(", ")}` : ""})` : ""}` })]);
  };

  const initials = (name) => name.split(/\s+/).filter((w) => !/^dr\.?$/i.test(w)).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden="true"><svg viewBox="0 0 64 64" width="22" height="22"><circle cx="32" cy="32" r="21" fill="none" stroke="#0d1220" strokeOpacity=".25" strokeWidth="5"/><path d="M32 11 A21 21 0 1 1 11 32" fill="none" stroke="#0d1220" strokeWidth="5" strokeLinecap="round"/><path d="M22 41 L29 33 L34 37 L42 26" fill="none" stroke="#0d1220" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"/><path d="M36 25 L42.5 25.5 L42 32" fill="none" stroke="#0d1220" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"/></svg></span>TAQADDUMI (SPGP)</div>
        {user && <span className="user-chip"><span className="avatar">{initials(user.name)}</span><span>{user.name} <span className="role-tag">· {user.role === "admin" ? "registrar" : user.role}{user.program ? ` · ${user.program}` : ""}</span></span></span>}
        <span className="spacer" />
        <button className={`status ${status.state}`} onClick={check} title="Click to check Ollama again">
          <span className="dot" />
          {status.state === "checking" && "checking Ollama…"}
          {status.state === "ok" && (status.hasModel ? `Ollama: ${status.model}${status.params ? ` (${status.params})` : ""}` : `Ollama up, model "${status.model}" not installed`)}
          {status.state === "bad" && "Ollama offline: fuzzy-engine text only"}
        </button>
        {user && <button className="btn ghost sm topbar-pw" onClick={() => setShowPw(true)}>Change password</button>}
        {user && <button className="btn ghost sm topbar-out" onClick={logout}>Sign out</button>}
      </header>
      {!user ? <Login onLogin={login} />
        : user.role === "student" ? <StudentView user={user} courseConfigs={courseConfigs} />
        : user.role === "admin" ? (
          <AdminView user={user} accounts={accounts} courseConfigs={courseConfigs} audit={audit} update={updateAccounts}
            onReset={() => { updateAccounts(resetAccounts()); }} onGradeChanges={applyGradeChanges} onEnroll={enroll} onUnenroll={unenroll} onLlmChange={check} />
        ) : (
          <InstructorView user={user} accounts={accounts} courseConfigs={courseConfigs} audit={audit}
            onGradeChanges={applyGradeChanges} onSaveScheme={saveScheme} onSaveThresholds={saveThresholds} onLlmChange={check} />
        )}
      {showPw && user && <ChangePassword user={user} onChange={changePassword} onClose={() => setShowPw(false)} />}
    </div>
  );
}
