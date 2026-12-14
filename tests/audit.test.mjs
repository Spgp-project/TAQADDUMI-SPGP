// Change history entries.
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditEntry, describeAudit, appendAudit, MAX_AUDIT } from "../src/data/audit.js";
import { log } from "../src/log.js";

log.setConsoleLevel("error"); // appendAudit logs every entry; keep the test output readable

const actor = { id: "1003", name: "Dr. Maha Al-Dossari", role: "instructor" };

test("an entry records who, what, from, to and why", () => {
  const e = auditEntry({ actor, course: "COMP 341", type: "mark", studentId: "4410123", studentName: "Abdulaziz Al-Shehri", itemId: "quiz", itemName: "Quizzes", max: 10, from: 52, to: 70, reason: "re-marked" });
  assert.equal(e.actorName, "Dr. Maha Al-Dossari");
  assert.equal(e.reason, "re-marked");
  assert.match(e.t, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(describeAudit(e), "Quizzes: 5.2/10 → 7/10");
});

test("descriptions for attendance, bulk, scheme and unmarked values", () => {
  assert.equal(describeAudit(auditEntry({ actor, course: "C", type: "attendance", from: 78, to: 80 })), "Attendance: 78% → 80%");
  assert.equal(describeAudit(auditEntry({ actor, course: "C", type: "bulk", itemName: "Midterm exam", max: 20, from: 48, to: 58, note: "+2 marks" })), "Midterm exam: 9.6/20 → 11.6/20 (bulk +2 marks)");
  assert.equal(describeAudit(auditEntry({ actor, course: "C", type: "mark", itemName: "Final exam", max: 40, from: null, to: 75 })), "Final exam: — → 30/40");
  assert.equal(describeAudit(auditEntry({ actor, course: "C", type: "scheme", note: "Grading scheme: x" })), "Grading scheme: x");
});

test("the history is capped and long reasons are cut", () => {
  const many = Array.from({ length: MAX_AUDIT + 5 }, () => auditEntry({ actor, course: "C", type: "attendance", from: 1, to: 2 }));
  assert.equal(appendAudit([], many).length, MAX_AUDIT);
  assert.equal(auditEntry({ actor, course: "C", type: "mark", reason: "r".repeat(400) }).reason.length, 300);
});
