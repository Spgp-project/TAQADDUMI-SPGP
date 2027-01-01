// ---------------------------------------------------------------------------
// Data without a server: the demonstration accounts compiled into the page, saved in this browser's
// localStorage. Used when the page is opened from a file or from the public demo site, and when the
// server or its database does not answer.
//
// serverStore.js has the same functions, so the rest of the page does not need to know which one it
// is using. Every function returns { state?, changed?, error? }.
// ---------------------------------------------------------------------------
import { STORAGE_KEYS } from "../config.js";
import { log } from "../log.js";
import { loadAccounts, saveAccounts, resetAccounts, authenticate, validateNewAccount, validateAccountDetails } from "./accounts.js";
import { repairConfigs } from "./grades.js";
import { loadAudit, appendAudit } from "./audit.js";
import { gradeChanges, schemeChange, thresholdChange, enrollStudent, unenrollStudent, pickAccountFields } from "./actions.js";
import { checkAttendanceFile, batchesByCourse } from "./portalCsv.js";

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

export function createLocalStore() {
  let accounts = loadAccounts();
  let courseConfigs = loadConfigs();
  let audit = loadAudit();
  let waiting = null; // a checked attendance file that has not been confirmed

  const state = (userId) => ({ user: accounts.find((a) => a.id === userId) || null, accounts, courseConfigs, audit });
  const setAccounts = (next) => { if (next !== accounts) { accounts = next; saveAccounts(next); } };
  const record = (entries) => { if (entries.length) audit = appendAudit(audit, entries); };
  const find = (id) => accounts.find((a) => a.id === id);

  function saveBatches(actor, batches, reason) {
    let changed = 0;
    for (const { course, changes } of batches) {
      const r = gradeChanges({ accounts, courseConfigs }, { actor, course, changes, reason });
      if (r.rejected.length) log.warn("grades", "Some changes were ignored", { course, problems: [...new Set(r.rejected.map((x) => x.problem))], students: [...new Set(r.rejected.map((x) => x.studentId))] });
      if (r.entries.length) {
        setAccounts(r.accounts);
        record(r.entries);
      }
      changed += r.entries.length;
    }
    return { changed, state: state(actor.id) };
  }

  return {
    mode: "demo",

    /** The person who was signed in before the page was reloaded, if any. */
    restore() {
      const s = loadSession();
      if (!s) return {};
      const a = accounts.find((x) => x.id === s.id && x.active);
      if (!a) {
        log.info("auth", "Saved session no longer matches an active account; signed out", { account: s.id });
        return {};
      }
      log.info("auth", "Session restored", { account: a.id, role: a.role });
      return { state: state(a.id) };
    },
    login(identifier, password) {
      const r = authenticate(accounts, identifier, password);
      if (!r.user) {
        log.warn("auth", "Sign-in refused", { identifier: String(identifier || "").trim().slice(0, 60), reason: r.reason });
        return { error: r.error };
      }
      saveSession({ id: r.user.id });
      log.info("auth", `Signed in as ${r.user.role}`, { account: r.user.id });
      return { state: state(r.user.id) };
    },
    logout: () => saveSession(null),
    changePassword(userId, current, next) {
      if (find(userId)?.password !== current) {
        log.warn("auth", "Password change refused: current password incorrect", { account: userId });
        return { error: "Current password is incorrect." };
      }
      setAccounts(accounts.map((x) => (x.id === userId ? { ...x, password: next } : x)));
      log.info("auth", "Password changed by the account owner", { account: userId });
      return { state: state(userId) };
    },

    saveGrades: (actor, course, changes, reason) => saveBatches(actor, [{ course, changes }], reason),
    saveScheme(actor, course, items, reason) {
      const r = schemeChange({ accounts, courseConfigs }, { actor, course, items, reason });
      if (r.entries.length) {
        setAccounts(r.accounts);
        courseConfigs = r.courseConfigs;
        saveConfigs(courseConfigs);
        record(r.entries);
      }
      return { changed: r.entries.length, state: state(actor.id) };
    },
    saveThresholds(actor, course, thresholds) {
      const r = thresholdChange({ courseConfigs }, { actor, course, thresholds });
      courseConfigs = r.courseConfigs;
      saveConfigs(courseConfigs);
      record(r.entries);
      return { changed: 1, state: state(actor.id) };
    },
    enroll(actor, studentId, course) {
      const r = enrollStudent({ accounts, courseConfigs }, { actor, studentId, course });
      setAccounts(r.accounts);
      record(r.entries);
      return { state: state(actor.id) };
    },
    unenroll(actor, studentId, course) {
      const r = unenrollStudent({ accounts, courseConfigs }, { actor, studentId, course });
      setAccounts(r.accounts);
      record(r.entries);
      return { state: state(actor.id) };
    },

    createAccount(actor, u) {
      const error = validateNewAccount(accounts, u);
      if (error) return { error };
      const a = { id: u.id.trim(), username: u.username.trim(), email: u.email.trim(), name: u.name.trim(), role: u.role, password: u.password, active: true };
      if (u.role === "student") Object.assign(a, { program: u.program, enrollments: {}, transcript: {}, unassessed: [] });
      if (u.role === "instructor") a.teaching = [];
      setAccounts([...accounts, a]);
      log.info("accounts", `Account created (${a.role})`, { account: a.id, by: actor.id });
      return { id: a.id, state: state(actor.id) };
    },
    updateAccount(actor, id, patch, what = "Account changed") {
      const fields = pickAccountFields(patch);
      const error = validateAccountDetails(accounts, { ...find(id), ...fields });
      if (error) return { error };
      setAccounts(accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)));
      log.info("accounts", what, { account: id, by: actor.id });
      return { state: state(actor.id) };
    },
    resetAccounts(actor) {
      setAccounts(resetAccounts());
      return { state: state(actor.id) };
    },

    // The portal's file can be read without a server: the check is the same function that the server uses.
    previewPortal(actor, text, fileName, allowedCourses) {
      const r = checkAttendanceFile(text, { accounts, allowedCourses });
      if (r.error) {
        log.warn("portal", `Attendance file refused: ${r.error}`, { file: fileName });
        return r;
      }
      waiting = r.changes.length ? { batches: batchesByCourse(r.changes, "from the portal’s file"), reason: `Attendance from the university portal (${fileName})` } : null;
      log.info("portal", `Attendance file checked: ${r.lines} lines, ${r.changes.length} would change, ${r.rejected.length} rejected`, { file: fileName });
      for (const x of r.rejected.slice(0, 50)) log.warn("portal", `Line ${x.line}: ${x.reason}`, { file: fileName });
      return { id: waiting ? "file" : null, ...r };
    },
    confirmPending(actor) {
      if (!waiting) return { error: "There is nothing to save." };
      const { batches, reason } = waiting;
      waiting = null;
      return saveBatches(actor, batches, reason);
    },
    cancelPending() {
      waiting = null;
      return {};
    },
  };
}
