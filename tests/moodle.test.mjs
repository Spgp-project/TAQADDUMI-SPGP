// The Moodle client and the matching of marks (server/moodle.js, server/moodleSync.js).
// The answers in tests/fixtures were recorded from a real Moodle 4.5 site with fictional students.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createMoodle, FUNCTIONS, MoodleError } from "../server/moodle.js";
import { listMoodleItems, suggestItem, previewMoodle } from "../server/moodleSync.js";
import { seedAccounts } from "../src/data/accounts.js";
import { initialCourseConfigs } from "../src/data/grades.js";

const recorded = JSON.parse(readFileSync(new URL("./fixtures/moodle-4.5-course.json", import.meta.url), "utf8"));
const accounts = seedAccounts();
const items = initialCourseConfigs()["COMP 341"].items;
const SITE = { url: "https://moodle.example", token: "secret-token-1234", timeoutMs: 300 };
/** A stand-in for fetch that answers with `body` and remembers what was asked. */
const answer = (body, { status = 200, asked = [] } = {}) => async (url, options) => {
  asked.push({ url, ...options, fields: Object.fromEntries(options.body) });
  return { ok: status < 400, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
};
const people = recorded.users.map((u) => ({ id: u.id, name: u.fullname, username: u.username || "", email: u.email || "", idNumber: u.idnumber || "", roles: u.roles.map((r) => r.shortname) }));
const mapping = Object.fromEntries(listMoodleItems(recorded.usergrades).map((i) => [i.id, suggestItem(i, items)]).filter(([, v]) => v));
const preview = (extra = {}) => previewMoodle({ usergrades: recorded.usergrades, people, mapping, accounts, course: "COMP 341", items, ...extra });

// ---- the client ----
test("only four functions can be called, and all of them only read", async () => {
  assert.equal(FUNCTIONS.length, 4);
  assert.ok(FUNCTIONS.every((f) => /_get_/.test(f)));
  const asked = [];
  const m = createMoodle(SITE, answer({}, { asked }));
  await assert.rejects(m.call("core_grades_update_grades"), /may not call/);
  assert.equal(asked.length, 0);
});

test("the token travels in the body of a POST request, never in the address, and redirects are refused", async () => {
  const asked = [];
  await createMoodle(SITE, answer(recorded.siteInfo, { asked })).siteInfo();
  assert.equal(asked[0].url, "https://moodle.example/webservice/rest/server.php");
  assert.equal(asked[0].method, "POST");
  assert.equal(asked[0].redirect, "error");
  assert.deepEqual(asked[0].fields, { wstoken: SITE.token, wsfunction: "core_webservice_get_site_info", moodlewsrestformat: "json" });
});

test("site info: functions that the token may not use are named", async () => {
  const info = await createMoodle(SITE, answer(recorded.siteInfo)).siteInfo();
  assert.deepEqual(info.missing, []);
  assert.match(info.release, /^4\.5/);
  const less = await createMoodle(SITE, answer({ ...recorded.siteInfo, functions: recorded.siteInfo.functions.slice(1) })).siteInfo();
  assert.equal(less.missing.length, 1);
});

const failsAs = async (moodle, kind, text) => {
  const e = await moodle.siteInfo().then(() => null, (x) => x);
  assert.ok(e instanceof MoodleError, "a MoodleError");
  assert.equal(e.kind, kind);
  assert.match(e.message, text);
  assert.ok(!`${e.message}${e.detail}`.includes(SITE.token), "the token is not in the message");
};
test("a wrong token", () => failsAs(createMoodle(SITE, answer({ exception: "moodle_exception", errorcode: "invalidtoken", message: "Invalid token - token not found" })), "token", /did not accept the access token/));
test("missing permission", () => failsAs(createMoodle(SITE, answer({ exception: "webservice_access_exception", errorcode: "accessexception", message: "Access control exception" })), "permission", /administrator must add the function/));
test("any other Moodle error is passed on in its own words", () => failsAs(createMoodle(SITE, answer({ exception: "dml_exception", errorcode: "dmlreadexception", message: "Error reading from database" })), "other", /Error reading from database/));
test("a site that cannot be reached", () => failsAs(createMoodle(SITE, async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }); }), "unreachable", /cannot be reached/));
test("a site that does not answer in time", async () => {
  const silent = createServer(() => {}); // accepts the request and never answers
  await new Promise((ok) => silent.listen(0, "127.0.0.1", ok));
  try {
    await failsAs(createMoodle({ ...SITE, url: `http://127.0.0.1:${silent.address().port}`, timeoutMs: 80 }), "timeout", /did not answer within/);
  } finally {
    silent.closeAllConnections();
    silent.close();
  }
});
test("a site that sends the request on to another address", async () => {
  const mover = createServer((req, res) => res.writeHead(302, { Location: "http://127.0.0.1:1/elsewhere" }).end());
  await new Promise((ok) => mover.listen(0, "127.0.0.1", ok));
  try {
    await failsAs(createMoodle({ ...SITE, url: `http://127.0.0.1:${mover.address().port}` }), "not-moodle", /sends visitors on to another address/);
  } finally {
    mover.close();
  }
});
test("an address that is not Moodle", () => failsAs(createMoodle(SITE, answer("<html>Hello</html>", { status: 404 })), "not-moodle", /not as Moodle's web service/));
test("web services switched off", () => failsAs(createMoodle(SITE, answer("Web service is not available", { status: 403 })), "setup", /switched off/));
test("no address or token in .env", () => failsAs(createMoodle({ url: "", token: "" }), "setup", /not set up yet/));

// ---- the grade items ----
test("grade items: totals and items marked with words cannot be used", () => {
  const list = listMoodleItems(recorded.usergrades);
  assert.deepEqual(list.map((i) => [i.name, i.max, i.unusable]), [
    ["Quiz 1", 10, null], ["Quiz 2", 20, null], ["Assignments", 15, null], ["Class activity", 15, null], ["Midterm exam", 20, null], ["Final exam", 40, null],
    ["Participation impression", null, "uses words instead of marks"], ["Course total", null, "course total"],
  ]);
  assert.deepEqual(list.map((i) => suggestItem(i, items)), ["quiz", "quiz", "assignment", "activity", "midterm", "final", "", ""]);
});

test("the first guess for the matching reads the name, then the kind of activity", () => {
  const guess = (name, type = "manual") => suggestItem({ name, type, unusable: null }, items);
  assert.deepEqual(["Mid-term", "MIDTERM 2026", "Final Examination", "Homework 3", "Weekly quiz", "Participation"].map((n) => guess(n)), ["midterm", "midterm", "final", "assignment", "quiz", "activity"]);
  assert.equal(guess("Week 4", "quiz"), "quiz");
  assert.equal(guess("Week 4", "assign"), "assignment");
  assert.equal(guess("Something else"), "");
});

// ---- the preview ----
test("two quizzes are added and divided by the sum of their maxima", () => {
  const change = preview().changes.find((c) => c.studentId === "4410318");
  assert.deepEqual([change.itemId, change.from, change.to, change.note], ["quiz", 35, 38.33, "from Moodle: Quiz 1 + Quiz 2"]); // (3.5 + 8) / 30
});

test("a mark that Moodle hides from the student is not imported", () => {
  const p = preview();
  assert.equal(p.hidden, 1);
  assert.ok(!p.changes.some((c) => c.studentId === "4410123" && c.itemId === "midterm"));
  const other = accounts.map((a) => (a.id === "4410123" ? { ...a, enrollments: { ...a.enrollments, "COMP 341": { ...a.enrollments["COMP 341"], marks: { ...a.enrollments["COMP 341"].marks, midterm: null } } } } : a));
  assert.ok(!preview({ accounts: other }).changes.some((c) => c.studentId === "4410123" && c.itemId === "midterm"));
});

test("people: matched by ID number, then email; strangers and missing students are named", () => {
  const p = preview();
  assert.equal(p.people, 4);
  assert.ok(p.notes.some((n) => n.person === "Aseel Al-Shammari" && /by email/.test(n.text)));
  assert.ok(p.notes.some((n) => n.person === "Visiting Student" && /9999999/.test(n.text)));
  assert.equal(p.absent.length, 16 - 4);
  assert.ok(!p.notes.some((n) => /SPGP Service/.test(n.person)));
  // A university can give its students a role with another name; they must not be skipped for that.
  assert.equal(preview({ people: people.map((x) => ({ ...x, roles: ["um_student"] })) }).people, 4);
});

test("an ID number that SPGP does not know is not overruled by a matching email", () => {
  const usergrades = [{ ...recorded.usergrades[0], useridnumber: "123", userid: people[0].id }];
  const p = preview({ usergrades });
  assert.equal(p.people, 0);
  assert.equal(p.changes.length, 0);
});

test("items without a mark change nothing, and an update that was saved finds no more changes", () => {
  const p = preview();
  assert.ok(!p.changes.some((c) => c.itemId === "final"));
  const after = accounts.map((a) => {
    const mine = p.changes.filter((c) => c.studentId === a.id);
    if (!mine.length) return a;
    const e = a.enrollments["COMP 341"];
    return { ...a, enrollments: { ...a.enrollments, "COMP 341": { ...e, marks: { ...e.marks, ...Object.fromEntries(mine.map((c) => [c.itemId, c.to])) } } } };
  });
  assert.equal(preview({ accounts: after }).changes.length, 0);
});

test("a mark above the maximum counts as full marks", () => {
  const g = structuredClone(recorded.usergrades.find((u) => u.useridnumber === "4410317"));
  g.gradeitems.find((i) => i.itemname === "Assignments").graderaw = 18;
  const p = preview({ usergrades: [g] });
  assert.equal(p.changes.find((c) => c.itemId === "assignment").to, 100);
  assert.equal(p.capped, 1);
});
