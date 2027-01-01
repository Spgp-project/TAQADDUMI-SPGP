// The server with a real MySQL database: sign-in, roles, marks, accounts, the portal's file, faults.
//   npm run test:server     (needs MySQL and the .env of the project; uses a database called spgp_test)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeMoodle } from "./helpers.mjs";
import { seedAccounts } from "../../src/data/accounts.js";
import { initialCourseConfigs, DEFAULT_THRESHOLDS } from "../../src/data/grades.js";
import { decodeDatasets } from "../../src/data/realRecords.js";
import { allPredictions, courseRoster } from "../../src/data/predictions.js";
import { createDb } from "../../server/db.js";
import { setup } from "../../server/setup.js";

let S, admin, maha, omar;
const seed = seedAccounts();
const course = "/api/courses/COMP%20341";
const abdulaziz = "4410123";
const markOf = (state, id, code, item) => state.accounts.find((a) => a.id === id).enrollments[code].marks[item];
const plain = (v) => JSON.parse(JSON.stringify(v));

before(async () => {
  S = await startServer();
  admin = S.client(); maha = S.client(); omar = S.client();
});
after(() => S?.stop());

test("health: version, database and number of records, without signing in", async () => {
  const r = await S.client().call("GET", "/api/health");
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.database, r.body.accounts, r.body.records, r.body.moodle], ["connected", 54, 871, false]);
  assert.ok(!r.text.includes(S.settings.db.user + "@") && !/password|token/i.test(r.text));
});

test("sign-in: by ID, username or email; wrong passwords and unknown people get the same answer", async () => {
  for (const who of ["4410123", "ABDULAZIZ", " abdulaziz@um.edu.sa "]) assert.equal((await S.client().signIn(who, "student123")).user.id, abdulaziz);
  const c = S.client();
  const wrong = await c.call("POST", "/api/login", { identifier: "abdulaziz", password: "student1234" });
  const unknown = await c.call("POST", "/api/login", { identifier: "nobody", password: "student123" });
  assert.deepEqual([wrong.status, unknown.status], [401, 401]);
  assert.equal(wrong.body.error, unknown.body.error);
  for (const body of [{}, { identifier: null }, { identifier: { a: 1 }, password: ["x"] }, { identifier: "' OR 1=1 -- ", password: "x" }, "not json"]) assert.ok([400, 401].includes((await c.call("POST", "/api/login", body)).status));
});

test("without a session nothing is given out", async () => {
  const c = S.client();
  assert.deepEqual((await c.call("GET", "/api/state")).body, { state: null });
  for (const [m, p] of [["POST", "/api/password"], ["POST", `${course}/grades`], ["PUT", `${course}/scheme`], ["GET", `${course}/moodle`], ["POST", "/api/accounts"], ["POST", "/api/reset"], ["POST", "/api/portal/preview"]]) assert.equal((await c.call(m, p)).status, 401, `${m} ${p}`);
  c.cookie = "spgp_session=" + "0".repeat(64);
  assert.equal((await c.call("POST", "/api/reset")).status, 401);
});

test("the registrar sees everything, and it equals the built-in data, without passwords", async () => {
  const state = await admin.signIn("admin", "admin123");
  assert.equal(state.accounts.length, 54);
  assert.ok(!/scrypt|student123|password/i.test(JSON.stringify(state)));
  assert.deepEqual(state.courseConfigs, plain(initialCourseConfigs()));
  const local = allPredictions(seed, initialCourseConfigs()), stored = allPredictions(state.accounts, state.courseConfigs);
  assert.equal(stored.length, 276);
  assert.deepEqual(plain(stored), plain(local)); // the same predictions, whichever place the data comes from
});

test("an instructor sees only the own courses, their students and the prerequisites that count", async () => {
  const state = await maha.signIn("maha", "instructor123");
  assert.deepEqual(Object.keys(state.courseConfigs).sort(), ["COMP 341", "COMP 342", "COMP 470"]);
  const students = state.accounts.filter((a) => a.role === "student");
  assert.equal(students.length, 33);
  for (const s of students) {
    assert.ok(Object.keys(s.enrollments).every((c) => ["COMP 341", "COMP 342", "COMP 470"].includes(c)));
    assert.ok(Object.keys(s.transcript).every((c) => c.startsWith("COMP 2") || c.startsWith("MATH") || c.startsWith("COMP 3")));
    assert.ok(Object.keys(s.transcript).length <= 3, "not the whole transcript");
  }
  assert.equal(state.accounts.filter((a) => a.role !== "student").length, 1);
  const mine = (accounts, cfg) => plain(courseRoster(accounts, "COMP 341", cfg["COMP 341"]).map((r) => [r.id, r.prediction]));
  assert.deepEqual(mine(state.accounts, state.courseConfigs), mine(seed, initialCourseConfigs()));
});

test("a student sees only the own record", async () => {
  const state = await omar.signIn("omar", "student123");
  assert.deepEqual(state.accounts.map((a) => a.id), ["4410201"]);
  assert.equal(Object.keys(state.courseConfigs).length, 6);
  assert.deepEqual(state.audit, []);
});

test("roles: what a student or an instructor may not do is refused", async () => {
  for (const [m, p] of [["POST", "/api/courses/COMP%20321/grades"], ["PUT", "/api/courses/COMP%20321/thresholds"], ["POST", "/api/portal/preview"], ["POST", "/api/accounts"], ["POST", "/api/reset"], ["PATCH", "/api/accounts/4410201"]]) assert.equal((await omar.call(m, p, { changes: [] })).status, 403, `${m} ${p}`);
  for (const [m, p] of [["POST", "/api/courses/COMP%20351/grades"], ["GET", "/api/courses/COMP%20351/moodle"], ["POST", "/api/accounts"], ["POST", "/api/reset"], ["POST", "/api/accounts/4410201/enrollments"]]) assert.equal((await maha.call(m, p, {})).status, 403, `${m} ${p}`);
  assert.equal((await maha.call("POST", "/api/courses/NOPE/grades", {})).status, 404);
});

test("marks: saved, recorded with name and reason, and still there after a new connection", async () => {
  const r = await maha.call("POST", `${course}/grades`, { reason: "re-marked", changes: [{ studentId: abdulaziz, kind: "mark", itemId: "quiz", to: 90 }, { studentId: abdulaziz, kind: "attendance", to: 80.25 }, { studentId: abdulaziz, kind: "mark", itemId: "midterm", to: null }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.changed, 3);
  assert.equal(markOf(r.body.state, abdulaziz, "COMP 341", "quiz"), 90);
  assert.equal(markOf(r.body.state, abdulaziz, "COMP 341", "midterm"), null);
  const last = r.body.state.audit.slice(-3);
  assert.deepEqual(last.map((e) => [e.type, e.itemId, e.from, e.to, e.reason, e.actorName]), [["mark", "quiz", 52.5, 90, "re-marked", "Dr. Maha Al-Dossari"], ["attendance", null, 78, 80.25, "re-marked", "Dr. Maha Al-Dossari"], ["mark", "midterm", 47.5, null, "re-marked", "Dr. Maha Al-Dossari"]]);
  assert.match(last[0].t, /^\d{4}-\d\d-\d\dT.*Z$/);
  assert.ok(Math.abs(Date.now() - new Date(last[0].t)) < 60000, "the time is right in every time zone");
  const other = createDb(S.settings.db);
  const [row] = await other.query("SELECT percent FROM marks WHERE student_id = ? AND course = ? AND item_id = 'quiz'", [abdulaziz, "COMP 341"]);
  await other.close();
  assert.equal(row.percent, 90);
});

test("marks: impossible values are refused and nothing is saved", async () => {
  const bad = async (changes) => (await maha.call("POST", `${course}/grades`, { changes })).status;
  for (const c of [{ to: 101 }, { to: -1 }, { to: "90" }, { to: undefined }, { itemId: "nothing", to: 5 }, { studentId: "4410201", to: 5 }, { kind: "x", to: 5 }]) assert.equal(await bad([{ studentId: abdulaziz, kind: "mark", itemId: "quiz", ...c }]), 400, JSON.stringify(c));
  for (const c of [null, [], "x", [null], [[]]]) assert.equal(await bad(c), 400);
  assert.equal(markOf((await maha.call("GET", "/api/state")).body.state, abdulaziz, "COMP 341", "quiz"), 90);
});

test("the page cannot claim that a mark came from Moodle", async () => {
  const r = await maha.call("POST", `${course}/grades`, { changes: [{ studentId: abdulaziz, kind: "mark", itemId: "quiz", to: 91, note: "from Moodle: Quiz 1", type: "moodle" }] });
  const e = r.body.state.audit.at(-1);
  assert.deepEqual([e.type, e.note], ["mark", ""]);
});

test("many changes at once from two people end in one consistent state", async () => {
  const before = (await admin.call("GET", "/api/state")).body.state.audit.length;
  const jobs = Array.from({ length: 12 }, (_, i) => (i % 2 ? maha : admin).call("POST", `${course}/grades`, { changes: [{ studentId: abdulaziz, kind: "mark", itemId: "activity", to: 40 + i }] }));
  const results = await Promise.all(jobs);
  assert.ok(results.every((r) => r.status === 200));
  const state = (await admin.call("GET", "/api/state")).body.state;
  const mine = state.audit.slice(before);
  assert.equal(mine.length, 12);
  for (let i = 1; i < mine.length; i++) assert.equal(mine[i].from, mine[i - 1].to, "every entry starts where the one before ended");
  assert.equal(markOf(state, abdulaziz, "COMP 341", "activity"), mine.at(-1).to);
});

test("grading scheme: a removed item takes its marks with it, and every one is recorded", async () => {
  const items = initialCourseConfigs()["COMP 342"].items.filter((i) => i.id !== "activity").map((i) => (i.id === "assignment" ? { ...i, max: 30 } : i));
  const r = await maha.call("PUT", "/api/courses/COMP%20342/scheme", { items, reason: "no activity this year" });
  assert.equal(r.body.changed, 17);
  assert.deepEqual(r.body.state.courseConfigs["COMP 342"].items, items);
  const [{ n }] = await S.db.query("SELECT COUNT(*) AS n FROM marks WHERE course = 'COMP 342' AND item_id = 'activity'");
  assert.equal(n, 0);
  assert.equal((await maha.call("PUT", "/api/courses/COMP%20342/scheme", { items: items.slice(1) })).status, 400);
  assert.equal((await maha.call("PUT", "/api/courses/COMP%20342/scheme", {})).status, 400);
  const thirds = items.slice(0, 3).map((i, n) => ({ ...i, max: [33.333, 33.333, 33.334][n] }));
  assert.match((await maha.call("PUT", "/api/courses/COMP%20342/scheme", { items: thirds })).body.error, /add up to 99\.99/, "the database keeps two decimals, so more are refused");
});

test("thresholds are checked and saved", async () => {
  const ok = await maha.call("PUT", `${course}/thresholds`, { thresholds: { ...DEFAULT_THRESHOLDS, absenceDenial: 20 } });
  assert.equal(ok.body.state.courseConfigs["COMP 341"].thresholds.absenceDenial, 20);
  for (const t of [{ ...DEFAULT_THRESHOLDS, high: 10 }, { ...DEFAULT_THRESHOLDS, low: "55" }, {}, null]) assert.equal((await maha.call("PUT", `${course}/thresholds`, { thresholds: t })).status, 400);
});

test("accounts: create, change, enroll, remove", async () => {
  const u = { role: "student", id: "4419999", username: "new.student", email: "new@um.edu.sa", name: "New Student", program: "B.Sc. Computer Science, level 6", password: "longenough1" };
  const c = await admin.call("POST", "/api/accounts", u);
  assert.equal(c.status, 200);
  assert.deepEqual(c.body.state.accounts.at(-1).enrollments, {});
  assert.match((await admin.call("POST", "/api/accounts", u)).body.error, /already exists/);
  assert.equal((await admin.call("POST", "/api/accounts", { ...u, id: "4419998", role: "king" })).status, 400);
  const e = await admin.call("POST", "/api/accounts/4419999/enrollments", { course: "COMP 341" });
  assert.deepEqual(e.body.state.accounts.at(-1).enrollments["COMP 341"], { attendance: 100, marks: { quiz: null, assignment: null, activity: null, midterm: null, final: null } });
  assert.match((await admin.call("POST", "/api/accounts/4419999/enrollments", { course: "COMP 341" })).body.error, /already enrolled/);
  assert.match((await admin.call("PATCH", "/api/accounts/4419999", { email: "omar@um.edu.sa" })).body.error, /already uses/);
  await admin.call("PATCH", "/api/accounts/4419999", { role: "admin", name: "Renamed Student" });
  const me = await S.client().signIn("new.student", "longenough1");
  assert.deepEqual([me.user.role, me.user.name], ["student", "Renamed Student"]);
  const gone = await admin.call("DELETE", "/api/accounts/4419999/enrollments/COMP%20341");
  assert.deepEqual(gone.body.state.accounts.at(-1).enrollments, {});
  assert.equal((await admin.call("PATCH", "/api/accounts/1001", { teaching: ["COMP 351", "COMP 351", "COMP 498", "NOPE"] })).body.state.accounts.find((a) => a.id === "1001").teaching.join(), "COMP 351");
});

test("deactivating an account or resetting its password ends its sessions at once", async () => {
  const noura = S.client();
  await noura.signIn("noura", "student123");
  await admin.call("PATCH", "/api/accounts/4410156", { active: false });
  assert.deepEqual((await noura.call("GET", "/api/state")).body, { state: null });
  assert.match((await S.client().call("POST", "/api/login", { identifier: "noura", password: "student123" })).body.error, /deactivated/);
  await admin.call("PATCH", "/api/accounts/4410156", { active: true, password: "newpassword9" });
  assert.equal((await S.client().signIn("noura", "newpassword9")).user.id, "4410156");
  assert.match((await admin.call("PATCH", "/api/accounts/9001", { active: false })).body.error, /yourself/);
});

test("changing the own password needs the present one", async () => {
  const sara = S.client();
  await sara.signIn("sara", "student123");
  assert.equal((await sara.call("POST", "/api/password", { current: "wrong", next: "longenough2" })).status, 400);
  assert.equal((await sara.call("POST", "/api/password", { current: "student123", next: "short" })).status, 400);
  assert.equal((await sara.call("POST", "/api/password", { current: "student123", next: "longenough2" })).status, 200);
  assert.equal((await S.client().signIn("sara", "longenough2")).user.id, "4410087");
});

test("the portal's file: checked, shown, and saved only after confirmation", async () => {
  const text = "University ID,Course code,Absence percentage\n4410123,COMP 352,20\n4410087,COMP 470,3\n4410123,COMP 999,1\n77,COMP 352,1\n4410201,COMP 321,140\n";
  const before = (await admin.call("GET", "/api/state")).body.state;
  const p = await admin.call("POST", "/api/portal/preview", { text, fileName: "absence.csv" });
  assert.deepEqual(p.body.changes.map((c) => [c.course, c.from, c.to]), [["COMP 352", 96, 80]]);
  assert.deepEqual([p.body.unchanged, p.body.rejected.length], [1, 3]);
  assert.deepEqual((await admin.call("GET", "/api/state")).body.state.accounts, before.accounts, "a preview saves nothing");
  assert.equal((await maha.call("POST", `/api/pending/${p.body.id}/confirm`)).status, 410, "nobody else can confirm it");
  const s = await admin.call("POST", `/api/pending/${p.body.id}/confirm`);
  assert.equal(s.body.changed, 1);
  const e = s.body.state.audit.at(-1);
  assert.deepEqual([e.type, e.from, e.to, e.note, e.reason], ["attendance", 96, 80, "from the portal’s file", "Attendance from the university portal (absence.csv)"]);
  assert.equal((await admin.call("POST", `/api/pending/${p.body.id}/confirm`)).status, 410, "and only once");
});

test("the portal's file of an instructor changes only the own courses", async () => {
  const p = await maha.call("POST", "/api/portal/preview", { text: "ID;Course;Absence\n4410123;COMP 341;5\n4410123;COMP 352;5\n4410201;COMP 341;5\n", fileName: "a.csv" });
  assert.deepEqual(p.body.changes.map((c) => c.course), ["COMP 341"]);
  assert.deepEqual(p.body.rejected.map((x) => x.reason), ["COMP 352 is not one of your courses", "no student of your courses has the ID 4410201"]);
  await maha.call("POST", `/api/pending/${p.body.id}/cancel`);
  assert.equal((await maha.call("POST", `/api/pending/${p.body.id}/confirm`)).status, 410);
});

test("a file that is not an attendance file is refused with the reason", async () => {
  assert.match((await admin.call("POST", "/api/portal/preview", { text: "hello", fileName: "x" })).body.error, /first line must name the columns/);
  assert.equal((await admin.call("POST", "/api/portal/preview", {})).status, 400);
  assert.equal((await admin.call("POST", "/api/portal/preview", { text: "x".repeat(5e6) })).status, 413);
});

test("the real records come from their own tables and equal the published ones", async () => {
  const r = await S.client().call("GET", "/api/real-records");
  assert.deepEqual(r.body.datasets, plain(decodeDatasets()));
  const [{ n }] = await S.db.query("SELECT COUNT(*) AS n FROM accounts WHERE id IN (SELECT CONCAT('D', no) FROM real_records)");
  assert.equal(n, 0);
});

test("reset: accounts go back to the start, the history stays; 'all' clears that too", async () => {
  const r = await admin.call("POST", "/api/reset", { what: "accounts" });
  assert.equal(r.body.state.accounts.length, 54);
  assert.equal(markOf(r.body.state, abdulaziz, "COMP 341", "quiz"), 52.5);
  assert.ok(r.body.state.audit.length > 20);
  const all = await admin.call("POST", "/api/reset", { what: "all" });
  assert.equal(all.body.state.audit.length, 0);
  assert.deepEqual(all.body.state.courseConfigs, plain(initialCourseConfigs()));
});

test("running the setup again keeps what people have entered", async () => {
  await admin.call("POST", "/api/courses/COMP%20341/grades", { changes: [{ studentId: abdulaziz, kind: "mark", itemId: "quiz", to: 88 }] });
  const r = await setup(S.settings.db);
  assert.equal(r.existing, 54);
  const state = (await admin.call("GET", "/api/state")).body.state;
  assert.equal(markOf(state, abdulaziz, "COMP 341", "quiz"), 88);
  assert.equal(state.audit.length, 1);
});

test("requests from a form on another site, unknown addresses and broken JSON are refused", async () => {
  assert.equal((await admin.call("POST", "/api/reset", "what=all", { "Content-Type": "application/x-www-form-urlencoded" })).status, 415);
  assert.equal((await admin.call("POST", "/api/reset", "{", {})).status, 400);
  assert.equal((await admin.call("GET", "/api/nothing")).status, 404);
  assert.equal((await S.client().call("GET", "/../.env")).status, 404);
  assert.equal((await S.client().call("GET", "/.env")).status, 404);
});

test("a cookie cannot be read by scripts or sent by other sites", async () => {
  const r = await S.client().call("POST", "/api/login", { identifier: "maha", password: "instructor123" });
  assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
});

test("the database goes away: the page is told, and nothing is half saved", async (t) => {
  const T = await startServer({ database: "spgp_test_gone" });
  t.after(() => T.stop());
  const c = T.client();
  await c.signIn("maha", "instructor123");
  await T.db.query("DROP DATABASE spgp_test_gone");
  const h = (await c.call("GET", "/api/health")).body;
  assert.equal(h.database, "down");
  assert.match(h.error, /db:setup/);
  const r = await c.call("POST", `${course}/grades`, { changes: [{ studentId: abdulaziz, kind: "mark", itemId: "quiz", to: 10 }] });
  assert.equal(r.status, 503);
  assert.match(r.body.error, /nothing was saved/);
});

// ---- Moodle, with faults that a real site cannot be told to have; the real site is in moodle-live.mjs ----
test("Moodle: not set up, a wrong token, no answer, a site that is not Moodle, no permission", async (t) => {
  await maha.signIn("maha", "instructor123");
  assert.deepEqual((await maha.call("GET", `${course}/moodle`)).body, { configured: false, link: null });
  const cases = {
    token: () => ({ exception: "moodle_exception", errorcode: "invalidtoken", message: "Invalid token - token not found" }),
    timeout: () => null,
    "not-moodle": () => ({ status: 404, text: "<html>Not here</html>" }),
    permission: () => ({ sitename: "Test", userid: 5, username: "spgp", functions: [{ name: "core_webservice_get_site_info" }] }),
  };
  for (const [kind, handler] of Object.entries(cases)) {
    const m = await fakeMoodle(handler);
    const T = await startServer({ database: "spgp_test_moodle", moodle: { url: m.url, token: "very-secret-token", timeoutMs: 400 } });
    t.after(() => { m.stop(); return T.stop(); });
    const c = T.client();
    await c.signIn("maha", "instructor123");
    const r = await c.call("GET", `${course}/moodle`);
    assert.deepEqual([r.status, r.body.moodle], [502, kind], kind);
    assert.ok(!r.text.includes("very-secret-token") && !r.text.includes(m.url), "neither the token nor the address reaches the page");
    assert.ok(m.asked.every((a) => a.method === "POST" && !a.url.includes("token")));
  }
  const T = await startServer({ database: "spgp_test_moodle", moodle: { url: "http://127.0.0.1:1", token: "very-secret-token" } });
  t.after(() => T.stop());
  const c = T.client();
  await c.signIn("maha", "instructor123");
  const r = await c.call("GET", `${course}/moodle`);
  assert.deepEqual([r.status, r.body.moodle], [502, "unreachable"]);
  await T.db.query("DROP DATABASE spgp_test_moodle");
});
