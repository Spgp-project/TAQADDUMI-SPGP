// Parts of the server that need no database: settings, sessions, passwords, previews, and the
// sentence that explains a score beside the category. The routes are tested in tests/server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readSettings, checkMoodleUrl, SettingsError } from "../server/settings.js";
import { hashPassword, verifyPassword } from "../server/auth.js";
import { createSessions, readCookie, sessionCookie } from "../server/sessions.js";
import { createPending } from "../server/pending.js";
import { connectionOptions, explainDbError } from "../server/db.js";
import { schemaStatements } from "../server/setup.js";
import { predict, scoreNote, scoreBand } from "../src/rules/ruleEngine.js";
import { defaultCourseConfig, DEFAULT_THRESHOLDS } from "../src/data/grades.js";

test("settings: defaults, and mistakes in .env are explained", () => {
  const s = readSettings({});
  assert.deepEqual([s.host, s.port, s.db.host, s.db.user, s.db.database, s.moodle.url], ["127.0.0.1", 3001, "127.0.0.1", "root", "spgp", ""]);
  assert.throws(() => readSettings({ PORT: "abc" }), /PORT/);
  assert.throws(() => readSettings({ DB_NAME: "spgp; DROP" }), SettingsError);
});

test("the Moodle token is only ever sent over https, except to a test site on this computer", () => {
  assert.equal(checkMoodleUrl("https://lms.example.edu/"), "https://lms.example.edu");
  assert.equal(checkMoodleUrl("https://example.edu/moodle/"), "https://example.edu/moodle");
  assert.equal(checkMoodleUrl("http://localhost:8085"), "http://localhost:8085");
  assert.throws(() => checkMoodleUrl("http://lms.example.edu"), /https/);
  assert.throws(() => checkMoodleUrl("http://localhost.evil.example"), /https/);
  assert.throws(() => checkMoodleUrl("lms.example.edu"), SettingsError);
});

test("the database: this computer directly, another computer only with encryption", () => {
  const o = (host) => connectionOptions({ host, port: 3306, user: "u", password: "p", database: "d" });
  assert.equal(o("127.0.0.1").allowPublicKeyRetrieval, true);
  assert.equal(o("127.0.0.1").ssl, undefined);
  assert.ok(o("db.example.edu").ssl);
  assert.equal(o("db.example.edu").allowPublicKeyRetrieval, undefined);
  assert.match(explainDbError({ code: "ECONNREFUSED" }, { host: "h", port: 1 }), /Is it running/);
  assert.match(explainDbError({ code: "ER_ACCESS_DENIED_ERROR" }, { user: "root" }), /DB_PASSWORD/);
});

test("the schema is split into one statement per table", () => {
  const s = schemaStatements();
  assert.equal(s.length, 16);
  assert.ok(s.every((x) => x.startsWith("CREATE TABLE IF NOT EXISTS")));
});

test("passwords are stored as salted hashes", async () => {
  const [a, b] = await Promise.all([hashPassword("student123"), hashPassword("student123")]);
  assert.notEqual(a, b);
  assert.ok(!a.includes("student123"));
  assert.equal(await verifyPassword("student123", a), true);
  assert.equal(await verifyPassword("Student123", a), false);
  assert.equal(await verifyPassword("student123", "student123"), false);
  assert.equal(await verifyPassword("x", null), false);
});

test("sessions end after eight hours, at sign-out, and for a deactivated account", () => {
  let now = 0;
  const s = createSessions(() => now);
  const a = s.start("1"), b = s.start("1"), c = s.start("2");
  assert.equal(s.find(a), "1");
  s.end(a);
  assert.equal(s.find(a), null);
  s.endAll("1");
  assert.deepEqual([s.find(b), s.find(c)], [null, "2"]);
  now = 9 * 3600e3;
  assert.equal(s.find(c), null);
  assert.equal(s.find("made-up"), null);
  assert.match(sessionCookie("x"), /HttpOnly; SameSite=Strict/);
  assert.equal(readCookie("a=1; spgp_session=abc; b=2"), "abc");
  assert.equal(readCookie(undefined), null);
});

test("a preview can be confirmed by the same person within 15 minutes, until it is saved", () => {
  let now = 0;
  const p = createPending(() => now);
  const id = p.add("1", { kind: "portal" });
  assert.equal(p.find(id, "2"), null);
  assert.equal(p.find(id, "1").kind, "portal");
  p.drop(id, "2");
  assert.ok(p.find(id, "1"), "nobody else can remove it, and a save that failed can be repeated");
  p.drop(id, "1");
  assert.equal(p.find(id, "1"), null);
  const old = p.add("1", {});
  now = 16 * 60e3;
  assert.equal(p.find(old, "1"), null);
  const first = p.add("1", {}), second = p.add("1", {});
  assert.equal(p.find(first, "1"), null, "a new preview replaces the old one");
  assert.ok(p.find(second, "1"));
});

test("the page explains a score that lies in another band than the category", () => {
  const config = defaultCourseConfig("COMP 341");
  const t = DEFAULT_THRESHOLDS;
  assert.deepEqual([54.9, 55, 70, 85].map((v) => scoreBand(v, t)), ["Fail", "Low", "Moderate", "High"]);
  const all = (v) => Object.fromEntries(config.items.map((i) => [i.id, i.kind === "final" ? null : v]));
  let explained = 0, agreed = 0;
  for (let v = 40; v <= 100; v += 0.5) {
    for (const attendance of [100, 86, 84, 76, 74]) {
      const p = predict({ attendance, marks: all(v) }, config);
      const note = scoreNote(p, t);
      assert.equal(note === null, scoreBand(p.score, t) === p.category);
      if (note) { explained++; assert.ok(note.includes(String(p.score)) && note.includes(p.category)); } else agreed++;
    }
  }
  assert.ok(explained > 0 && agreed > explained);
  const lowered = { ...predict({ attendance: 95, marks: all(72) }, config), category: "Low", score: 72 };
  assert.match(scoreNote(lowered, t), /Rule R8 lowered the category from Moderate/);
});
