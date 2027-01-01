// The rules for changes that the page and the server share (src/data/actions.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeChanges, schemeChange, thresholdChange, enrollStudent, unenrollStudent, pickAccountFields } from "../src/data/actions.js";
import { seedAccounts } from "../src/data/accounts.js";
import { initialCourseConfigs, DEFAULT_THRESHOLDS } from "../src/data/grades.js";

const accounts = seedAccounts();
const courseConfigs = initialCourseConfigs();
const data = { accounts, courseConfigs };
const actor = { id: "1003", name: "Dr. Maha Al-Dossari", role: "instructor" };
const course = "COMP 341";
const id = "4410123"; // Abdulaziz: quizzes 52.5 %, attendance 78
const of = (list) => list.find((a) => a.id === id).enrollments[course];

test("marks and attendance change, each with an entry, and the old data stays untouched", () => {
  const before = JSON.stringify(accounts);
  const r = gradeChanges(data, { actor, course, reason: "re-marked", changes: [{ studentId: id, kind: "mark", itemId: "quiz", to: 90 }, { studentId: id, kind: "attendance", to: 80, note: "from the portal’s file" }] });
  assert.equal(of(r.accounts).marks.quiz, 90);
  assert.equal(of(r.accounts).attendance, 80);
  assert.equal(r.rejected.length, 0);
  assert.deepEqual(r.entries.map((e) => [e.type, e.from, e.to, e.reason, e.actorName]), [["mark", 52.5, 90, "re-marked", actor.name], ["attendance", 78, 80, "re-marked", actor.name]]);
  assert.equal(r.entries[1].note, "from the portal’s file");
  assert.equal(JSON.stringify(accounts), before);
});

test("a change to the same value leaves no entry", () => {
  const r = gradeChanges(data, { actor, course, changes: [{ studentId: id, kind: "mark", itemId: "quiz", to: 52.5 }, { studentId: id, kind: "attendance", to: 78 }] });
  assert.equal(r.entries.length, 0);
});

test("impossible changes are refused with a reason, and the good ones still go through", () => {
  const r = gradeChanges(data, { actor, course, changes: [
    { studentId: "nobody", kind: "mark", itemId: "quiz", to: 50 },
    { studentId: "4410201", kind: "mark", itemId: "quiz", to: 50 }, // Omar does not take COMP 341
    { studentId: id, kind: "mark", itemId: "nothing", to: 50 },
    { studentId: id, kind: "mark", itemId: "quiz", to: 101 },
    { studentId: id, kind: "mark", itemId: "quiz", to: "90" },
    { studentId: id, kind: "attendance", to: null },
    { studentId: id, kind: "delete", to: 1 },
    { studentId: id, kind: "mark", itemId: "midterm", to: null },
  ] });
  assert.equal(r.rejected.length, 7);
  assert.ok(r.rejected.every((x) => x.problem));
  assert.deepEqual(r.entries.map((e) => [e.itemId, e.to]), [["midterm", null]]);
});

test("removing a grade item deletes its marks and records every one", () => {
  const items = courseConfigs[course].items.filter((i) => i.id !== "activity").map((i) => (i.id === "assignment" ? { ...i, max: 30 } : i));
  const r = schemeChange(data, { actor, course, items });
  assert.equal(r.entries.length, 1 + 16);
  assert.equal(r.entries[0].type, "scheme");
  assert.ok(r.entries.slice(1).every((e) => e.itemId === "activity" && e.to === null));
  assert.ok(!("activity" in of(r.accounts).marks));
  assert.equal(schemeChange(data, { actor, course, items: courseConfigs[course].items }).entries.length, 0);
});

test("thresholds, enrolling and removing a student are recorded", () => {
  const t = thresholdChange(data, { actor, course, thresholds: { ...DEFAULT_THRESHOLDS, absenceDenial: 20 } });
  assert.equal(t.courseConfigs[course].thresholds.absenceDenial, 20);
  assert.match(t.entries[0].note, /25 → 20/);
  const e = enrollStudent(data, { actor, studentId: "4410201", course });
  assert.deepEqual(e.accounts.find((a) => a.id === "4410201").enrollments[course], { attendance: 100, marks: { quiz: null, assignment: null, activity: null, midterm: null, final: null } });
  const u = unenrollStudent(data, { actor, studentId: id, course });
  assert.ok(!(course in u.accounts.find((a) => a.id === id).enrollments));
  assert.match(u.entries[0].note, /marks deleted: Quizzes 5\.25\/10/);
});

test("only known fields of an account can be changed", () => {
  assert.deepEqual(pickAccountFields({ name: "A", role: "admin", id: "1", password_hash: "x", active: false }), { name: "A", active: false });
});
