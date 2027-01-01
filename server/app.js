// ---------------------------------------------------------------------------
// The server between the page and the database. It stores and serves data, reads Moodle and the
// portal's file, and checks who may do what. It makes no predictions: those are made in the page.
//
// Every request is written to the log with its result and time. An answer is always JSON; an error
// is { error: "what happened, in words for the page" }.
//
//   anybody        GET  /api/health, /api/real-records      POST /api/login, /api/logout
//   signed in      GET  /api/state                           POST /api/password
//   instructor     own courses only: marks, scheme, thresholds, Moodle, portal file
//   registrar      accounts, enrollments, marks, portal file, reset
// ---------------------------------------------------------------------------
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import express from "express";
import { APP_VERSION } from "../src/config.js";
import { COURSE_BY_CODE } from "../src/data/courses.js";
import { validateItems, validateThresholds, DEFAULT_THRESHOLDS } from "../src/data/grades.js";
import { validateNewAccount, validateAccountDetails } from "../src/data/accounts.js";
import { pickAccountFields } from "../src/data/actions.js";
import { checkAttendanceFile, batchesByCourse } from "../src/data/portalCsv.js";
import { log } from "../src/log.js";
import { checkSignIn } from "./auth.js";
import { createSessions, readCookie, sessionCookie, endedCookie } from "./sessions.js";
import { createPending } from "./pending.js";
import { explainDbError, isDbDown } from "./db.js";
import { readRealRecords } from "./records.js";
import { createMoodle, MoodleError } from "./moodle.js";
import { listMoodleItems, suggestItem, previewMoodle } from "./moodleSync.js";
import * as store from "./store.js";

export const MARKER = '<meta name="spgp-server" content="1" />'; // tells the page that it was opened through the server

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

export function createApp({ db, settings, pageFile = null, moodle = createMoodle(settings.moodle) }) {
  const app = express();
  const sessions = createSessions();
  const pending = createPending();
  app.disable("x-powered-by");
  app.set("etag", false);
  app.locals.sessions = sessions;

  // ---- every request ----
  app.use((req, res, next) => {
    const started = performance.now();
    res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" });
    if (req.path.startsWith("/api/")) {
      res.set("Cache-Control", "no-store");
      res.on("finish", () => {
        const level = res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : req.path === "/api/health" ? "debug" : "info";
        log[level]("server", `${req.method} ${req.path} -> ${res.statusCode}`, { ms: Math.round(performance.now() - started), account: req.account?.id, ...(res.locals.why ? { why: res.locals.why } : {}) });
      });
      // A form on another site can send a request, but not with this content type.
      if (req.method !== "GET" && !req.is("application/json")) return res.status(415).json({ error: "Send JSON." });
    }
    next();
  });
  app.use(express.json({ limit: "4mb" }));

  // ---- who is asking ----
  const signedIn = async (req, res, next) => {
    const id = sessions.find(readCookie(req.headers.cookie));
    const account = id ? await store.readAccount(db, id) : null;
    if (!account || !account.active) fail(401, "Please sign in.");
    req.account = account;
    next();
  };
  const role = (...roles) => [signedIn, (req, res, next) => (roles.includes(req.account.role) ? next() : fail(403, "Your account may not do this."))];
  /** The course in the address, if this person may change it: an instructor only the courses taught, the registrar all. */
  const ownCourse = [...role("instructor", "admin"), (req, res, next) => {
    const code = req.params.code;
    if (!COURSE_BY_CODE[code]?.assessed) fail(404, `There is no graded course ${code}.`);
    if (req.account.role === "instructor" && !req.account.teaching.includes(code)) fail(403, `${code} is not one of your courses.`);
    next();
  }];
  const actorOf = (req) => ({ id: req.account.id, name: req.account.name, role: req.account.role });
  const reasonOf = (req) => String(req.body?.reason || "").trim().slice(0, 300);
  const body = (req) => (req.body && typeof req.body === "object" ? req.body : {});
  /** Every change answers with the fresh data, so the page never shows something that is not in the database. */
  const withState = async (req, res, extra = {}) => res.json({ ...extra, state: await store.readState(db, await store.readAccount(db, req.account.id)) });

  // ---- open to everybody ----
  app.get("/api/health", async (req, res) => {
    const out = { ok: true, version: APP_VERSION, database: "connected", moodle: moodle.configured };
    try {
      const [row] = await db.query("SELECT VERSION() AS version, (SELECT COUNT(*) FROM accounts) AS accounts, (SELECT COUNT(*) FROM real_records) AS records");
      Object.assign(out, { mysql: row.version, accounts: row.accounts, records: row.records });
    } catch (e) {
      log.warn("database", "The database does not answer", { code: e.code, message: e.message });
      Object.assign(out, { database: "down", error: explainDbError(e, settings.db) });
    }
    res.json(out);
  });

  app.get("/api/real-records", async (req, res) => res.json({ datasets: await readRealRecords(db) }));

  app.post("/api/login", async (req, res) => {
    const { identifier, password } = body(req);
    const r = await checkSignIn(db, String(identifier ?? "").slice(0, 120), String(password ?? "").slice(0, 200));
    if (!r.id) {
      res.locals.why = r.reason;
      log.warn("auth", "Sign-in refused", { identifier: String(identifier ?? "").trim().slice(0, 60), reason: r.reason });
      fail(401, r.reason === "deactivated" ? "This account has been deactivated. Contact the registrar." : "Incorrect ID/username/email or password.");
    }
    const account = await store.readAccount(db, r.id);
    sessions.end(readCookie(req.headers.cookie)); // never keep a session from before the sign-in
    res.set("Set-Cookie", sessionCookie(sessions.start(account.id)));
    req.account = account;
    log.info("auth", `Signed in as ${account.role}`, { account: account.id });
    res.json({ state: await store.readState(db, account) });
  });

  app.post("/api/logout", (req, res) => {
    const token = readCookie(req.headers.cookie);
    const id = sessions.find(token);
    sessions.end(token);
    if (id) log.info("auth", "Signed out", { account: id });
    res.set("Set-Cookie", endedCookie()).json({ ok: true });
  });

  // ---- signed in ----
  // null = nobody is signed in: what a fresh page asks first, so it is not an error
  app.get("/api/state", async (req, res) => {
    const id = sessions.find(readCookie(req.headers.cookie));
    const account = id ? await store.readAccount(db, id) : null;
    if (!account?.active) return res.json({ state: null });
    req.account = account;
    await withState(req, res);
  });

  app.post("/api/password", signedIn, async (req, res) => {
    const { current, next } = body(req);
    const check = await checkSignIn(db, req.account.id, String(current ?? ""));
    if (!check.id) {
      log.warn("auth", "Password change refused: current password incorrect", { account: req.account.id });
      fail(400, "Current password is incorrect.");
    }
    if (typeof next !== "string" || next.length < 8 || next.length > 200) fail(400, "New password must be at least 8 characters.");
    await store.updateAccount(db, req.account.id, { password: next });
    sessions.endAll(req.account.id, readCookie(req.headers.cookie));
    log.info("auth", "Password changed by the account owner", { account: req.account.id });
    res.json({ ok: true });
  });

  // ---- marks and grading ----
  const logEntries = (entries) => entries.forEach((e) => log.info("grades", `${e.actorName} (${e.actorRole}) ${e.course}: ${e.type}${e.studentId ? ` ${e.studentId}` : ""}${e.itemName ? ` ${e.itemName}` : ""}`, { from: e.from, to: e.to, ...(e.reason ? { reason: e.reason } : {}), ...(e.note ? { note: e.note } : {}) }));

  app.post("/api/courses/:code/grades", ...ownCourse, async (req, res) => {
    const { changes } = body(req);
    if (!Array.isArray(changes) || !changes.length || changes.length > 5000) fail(400, "Send between 1 and 5000 changes.");
    const list = changes.map((c) => ({
      studentId: String(c?.studentId), kind: c?.kind, itemId: c?.itemId === undefined ? undefined : String(c.itemId), to: c?.to, type: c?.type === "bulk" ? "bulk" : undefined,
      // Only the server may say that a mark came from Moodle or the portal.
      note: c?.type === "bulk" ? String(c.note || "").slice(0, 60) : "",
    }));
    const r = await store.saveGradeChanges(db, { actor: actorOf(req), batches: [{ course: req.params.code, changes: list }], reason: reasonOf(req) });
    logEntries(r.entries);
    if (r.rejected.length) log.warn("grades", `${r.rejected.length} changes were refused`, { course: req.params.code, first: r.rejected[0].problem });
    if (r.rejected.length && !r.entries.length) fail(400, `Nothing was saved: ${r.rejected[0].problem}.`);
    await withState(req, res, { changed: r.entries.length, rejected: r.rejected.length });
  });

  app.put("/api/courses/:code/scheme", ...ownCourse, async (req, res) => {
    const items = (Array.isArray(body(req).items) ? body(req).items : []).map((i) => ({ id: String(i?.id ?? "").slice(0, 40), name: String(i?.name ?? "").trim().slice(0, 80), kind: i?.kind, max: Math.round(Number(i?.max) * 100) / 100 }));
    const problems = validateItems(items);
    if (items.some((i) => !i.id)) problems.push("Every grade item needs an id.");
    if (problems.length) fail(400, problems.join(" "));
    const r = await store.saveScheme(db, { actor: actorOf(req), course: req.params.code, items, reason: reasonOf(req) });
    logEntries(r.entries);
    await withState(req, res, { changed: r.entries.length });
  });

  app.put("/api/courses/:code/thresholds", ...ownCourse, async (req, res) => {
    const t = body(req).thresholds || {};
    const thresholds = Object.fromEntries(Object.keys(DEFAULT_THRESHOLDS).map((k) => [k, typeof t[k] === "number" ? Math.round(t[k] * 100) / 100 : NaN]));
    const problems = validateThresholds(thresholds);
    if (problems.length) fail(400, problems.join(" "));
    const r = await store.saveThresholds(db, { actor: actorOf(req), course: req.params.code, thresholds });
    logEntries(r.entries);
    await withState(req, res, { changed: 1 });
  });

  // ---- accounts and enrollments (registrar) ----
  const registrar = role("admin");
  const clean = (v, n) => (v === undefined ? undefined : String(v).trim().slice(0, n));
  const knownCourses = (list) => [...new Set((Array.isArray(list) ? list : []).map(String))].filter((c) => COURSE_BY_CODE[c]?.assessed);

  app.post("/api/accounts", ...registrar, async (req, res) => {
    const b = body(req);
    const u = { role: b.role, id: clean(b.id, 20), username: clean(b.username, 32), email: clean(b.email, 120), name: clean(b.name, 120), program: clean(b.program ?? "", 120), password: b.password };
    const problem = validateNewAccount(await store.readDirectory(db), u);
    if (problem) fail(400, problem);
    await store.createAccount(db, u);
    log.info("accounts", `Account created (${u.role})`, { account: u.id, by: req.account.id });
    await withState(req, res, { id: u.id });
  });

  app.patch("/api/accounts/:id", ...registrar, async (req, res) => {
    const account = await store.readAccount(db, req.params.id);
    if (!account) fail(404, "There is no account with this ID.");
    const b = pickAccountFields(body(req));
    const patch = { name: clean(b.name, 120), username: clean(b.username, 32), email: clean(b.email, 120), program: account.role === "student" ? clean(b.program, 120) : undefined };
    const problem = validateAccountDetails(await store.readDirectory(db), { ...account, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) });
    if (problem) fail(400, problem);
    if (b.active !== undefined) {
      if (account.id === req.account.id && !b.active) fail(400, "You cannot deactivate yourself.");
      patch.active = Boolean(b.active);
    }
    if (b.password !== undefined) {
      if (typeof b.password !== "string" || b.password.length < 8 || b.password.length > 200) fail(400, "Password must be at least 8 characters.");
      patch.password = b.password;
    }
    if (b.teaching !== undefined) {
      if (account.role !== "instructor") fail(400, "Only an instructor can teach courses.");
      patch.teaching = knownCourses(b.teaching);
    }
    await store.updateAccount(db, account.id, patch);
    if (patch.active === false || patch.password !== undefined) sessions.endAll(account.id, account.id === req.account.id ? readCookie(req.headers.cookie) : null);
    log.info("accounts", "Account changed", { account: account.id, by: req.account.id, fields: Object.keys(patch).filter((k) => patch[k] !== undefined).join(", ") });
    await withState(req, res);
  });

  app.post("/api/accounts/:id/enrollments", ...registrar, async (req, res) => {
    const course = String(body(req).course || "");
    if (!COURSE_BY_CODE[course]?.assessed) fail(400, `There is no graded course ${course}.`);
    const r = await store.enroll(db, { actor: actorOf(req), studentId: req.params.id, course });
    if (r.error) fail(400, r.error);
    logEntries(r.entries);
    await withState(req, res);
  });

  app.delete("/api/accounts/:id/enrollments/:code", ...registrar, async (req, res) => {
    const r = await store.unenroll(db, { actor: actorOf(req), studentId: req.params.id, course: req.params.code });
    if (r.error) fail(400, r.error);
    logEntries(r.entries);
    await withState(req, res);
  });

  app.post("/api/reset", ...registrar, async (req, res) => {
    const what = body(req).what === "all" ? "all" : "accounts";
    const counts = await store.resetDemo(db, what);
    log.warn("accounts", what === "all" ? "All demonstration data reset by the registrar" : "Accounts and marks reset by the registrar", { by: req.account.id, ...counts });
    await withState(req, res);
  });

  // ---- Moodle ----
  const moodleAccount = async () => {
    const info = await moodle.siteInfo();
    if (info.missing.length) throw new MoodleError("permission", `The token may not use: ${info.missing.join(", ")}. The Moodle administrator must add ${info.missing.length === 1 ? "this function" : "these functions"} to its service.`);
    return info;
  };
  const readLink = async (code) => {
    const [link] = await db.query("SELECT moodle_course_id, moodle_course_name, last_update FROM moodle_links WHERE course = ?", [code]);
    if (!link) return null;
    const rows = await db.query("SELECT moodle_item_id, moodle_item_name, item_id FROM moodle_items WHERE course = ? ORDER BY moodle_item_id", [code]);
    return { moodleCourseId: link.moodle_course_id, moodleCourseName: link.moodle_course_name, lastUpdate: link.last_update, items: rows.map((r) => ({ moodleItemId: r.moodle_item_id, name: r.moodle_item_name, itemId: r.item_id })) };
  };

  // Connection, the courses that can be read, and how this SPGP course is matched at present.
  app.get("/api/courses/:code/moodle", ...ownCourse, async (req, res) => {
    const link = await readLink(req.params.code);
    if (!moodle.configured) return res.json({ configured: false, link });
    const info = await moodleAccount();
    res.json({ configured: true, site: { name: info.siteName, release: info.release, account: info.account, extra: info.extra }, courses: await moodle.courses(info.userId), link });
  });

  // The grade items of one Moodle course, each with a first guess for the matching.
  app.get("/api/courses/:code/moodle/items/:moodleId", ...ownCourse, async (req, res) => {
    const moodleId = Number(req.params.moodleId);
    if (!Number.isInteger(moodleId) || moodleId < 1) fail(400, "Choose a Moodle course.");
    const usergrades = await moodle.grades(moodleId);
    const configs = await store.readConfigs(db, [req.params.code]);
    const items = listMoodleItems(usergrades).map((i) => ({ ...i, suggested: suggestItem(i, configs[req.params.code].items) }));
    res.json({ items, students: usergrades.length });
  });

  app.put("/api/courses/:code/moodle", ...ownCourse, async (req, res) => {
    const code = req.params.code;
    const b = body(req);
    const moodleCourseId = Number(b.moodleCourseId);
    const configs = await store.readConfigs(db, [code]);
    const known = new Set(configs[code].items.map((i) => i.id));
    const items = (Array.isArray(b.items) ? b.items : []).map((i) => ({ id: Number(i?.moodleItemId), name: String(i?.name || "").slice(0, 255), itemId: String(i?.itemId || "") })).filter((i) => i.itemId);
    if (!Number.isInteger(moodleCourseId) || moodleCourseId < 1) fail(400, "Choose a Moodle course.");
    if (!items.length) fail(400, "Match at least one Moodle item to a grade item of SPGP.");
    if (items.some((i) => !Number.isInteger(i.id) || i.id < 1 || !known.has(i.itemId)) || new Set(items.map((i) => i.id)).size !== items.length) fail(400, "The matching holds an item that does not exist. Load the items again.");
    await db.tx(async (q) => {
      await q.query("DELETE FROM moodle_links WHERE course = ?", [code]);
      await q.query("INSERT INTO moodle_links (course, moodle_course_id, moodle_course_name) VALUES (?, ?, ?)", [code, moodleCourseId, String(b.moodleCourseName || "").slice(0, 255)]);
      await q.query("INSERT INTO moodle_items (course, moodle_item_id, moodle_item_name, item_id) VALUES ?", [items.map((i) => [code, i.id, i.name, i.itemId])]);
    });
    log.info("moodle", `${code} matched to a Moodle course`, { moodleCourseId, items: items.length, by: req.account.id });
    res.json({ link: await readLink(code) });
  });

  // Fetch the present marks and show what would change. Nothing is saved.
  app.post("/api/courses/:code/moodle/preview", ...ownCourse, async (req, res) => {
    const code = req.params.code;
    const link = await readLink(code);
    if (!link) fail(400, "Match the Moodle items first.");
    await moodleAccount();
    const [usergrades, people] = await Promise.all([moodle.grades(link.moodleCourseId), moodle.people(link.moodleCourseId)]);
    const configs = await store.readConfigs(db, [code]);
    const accounts = await store.readAccounts(db, configs, { courses: [code] });
    const preview = previewMoodle({ usergrades, people, mapping: Object.fromEntries(link.items.map((i) => [i.moodleItemId, i.itemId])), accounts, course: code, items: configs[code].items });
    const id = preview.changes.length ? pending.add(req.account.id, { kind: "moodle", course: code, reason: `Update from Moodle (${link.moodleCourseName})`, batches: [{ course: code, changes: preview.changes }] }) : null;
    log.info("moodle", `Preview for ${code}: ${preview.changes.length} marks would change`, { unchanged: preview.unchanged, hidden: preview.hidden, notes: preview.notes.length, absent: preview.absent.length, by: req.account.id });
    res.json({ id, ...preview });
  });

  // ---- attendance from the portal's file ----
  app.post("/api/portal/preview", ...role("instructor", "admin"), async (req, res) => {
    const { text, fileName } = body(req);
    if (typeof text !== "string") fail(400, "Choose a CSV file.");
    const name = String(fileName || "file").slice(0, 120);
    const allowedCourses = req.account.role === "instructor" ? req.account.teaching : null;
    const configs = await store.readConfigs(db, allowedCourses);
    const accounts = await store.readAccounts(db, configs, allowedCourses ? { courses: allowedCourses } : {});
    const r = checkAttendanceFile(text, { accounts, allowedCourses });
    if (r.error) {
      log.warn("portal", `Attendance file refused: ${r.error}`, { file: name, by: req.account.id });
      fail(400, r.error);
    }
    const id = r.changes.length ? pending.add(req.account.id, { kind: "portal", reason: `Attendance from the university portal (${name})`, batches: batchesByCourse(r.changes, "from the portal’s file") }) : null;
    log.info("portal", `Attendance file checked: ${r.lines} lines, ${r.changes.length} would change, ${r.rejected.length} rejected`, { file: name, by: req.account.id });
    for (const x of r.rejected.slice(0, 50)) log.warn("portal", `Line ${x.line}: ${x.reason}`, { file: name });
    res.json({ id, ...r });
  });

  // ---- confirm or cancel what was shown ----
  app.post("/api/pending/:id/confirm", ...role("instructor", "admin"), async (req, res) => {
    const u = pending.find(req.params.id, req.account.id);
    if (!u) fail(410, "This preview is no longer valid (it was already saved, or it is older than 15 minutes). Make a new one.");
    if (req.account.role === "instructor" && u.batches.some((b) => !req.account.teaching.includes(b.course))) fail(403, "A course in this preview is no longer yours.");
    const r = await store.saveGradeChanges(db, { actor: actorOf(req), batches: u.batches, reason: u.reason });
    pending.drop(req.params.id, req.account.id); // only after it is saved
    if (u.kind === "moodle") await db.query("UPDATE moodle_links SET last_update = ? WHERE course = ?", [new Date(), u.course]);
    logEntries(r.entries);
    log.info(u.kind, `Saved ${r.entries.length} changes`, { reason: u.reason, rejected: r.rejected.length, by: req.account.id });
    await withState(req, res, { changed: r.entries.length, rejected: r.rejected.length });
  });
  app.post("/api/pending/:id/cancel", ...role("instructor", "admin"), (req, res) => {
    pending.drop(req.params.id, req.account.id);
    log.info("server", "Preview cancelled; nothing was saved", { by: req.account.id });
    res.json({ ok: true });
  });

  app.use("/api", (req, res) => res.status(404).json({ error: `There is no ${req.method} ${req.originalUrl.split("?")[0]}.` }));

  // ---- the page itself (the single file made by `npm run build`) ----
  app.get(["/", "/index.html"], (req, res) => {
    if (!pageFile || !existsSync(pageFile)) return res.status(503).type("text").send("The page has not been built yet. Stop the server and run: npm run server (on Windows: npm.cmd run server)");
    res.set("Cache-Control", "no-store").type("html").send(readFileSync(pageFile, "utf8").replace("<head>", `<head>\n    ${MARKER}`));
  });
  app.get("/favicon.ico", (req, res) => res.status(204).end());
  app.use((req, res) => res.status(404).type("text").send("Not found"));

  // ---- errors ----
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof MoodleError) {
      res.locals.why = err.kind;
      return res.status(err.kind === "setup" ? 409 : 502).json({ error: err.message, moodle: err.kind });
    }
    if (err instanceof HttpError) {
      res.locals.why ||= err.message;
      return res.status(err.status).json({ error: err.message });
    }
    if (err.type === "entity.too.large") return res.status(413).json({ error: "The file is too large (at most 4 MB)." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "The request was not valid JSON." });
    if (isDbDown(err)) {
      log.error("database", explainDbError(err, settings.db), { code: err.code });
      return res.status(503).json({ error: "The database does not answer, so nothing was saved.", database: "down" });
    }
    if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "Somebody else has just saved the same thing. Load the page again." });
    log.error("server", `${req.method} ${req.path} failed`, { error: err, account: req.account?.id });
    res.status(500).json({ error: "Something went wrong on the server; nothing was saved. The details are in the server's log." });
  });

  return app;
}
