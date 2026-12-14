// Grading model: default schemes, validation, raw <-> percentage, bulk adjust, staging edits.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultItems, defaultCourseConfig, defaultSchemeKind, validateItems, validateThresholds, totalMarks, toRaw, toPct, parseRawInput, parseAttendanceInput,
  bulkAdjust, diffItems, describeSchemeChange, describeThresholdChange, stageEdits, formatRaw, repairConfigs, initialCourseConfigs, countMarks,
  DEFAULT_THRESHOLDS, MIDTERM_MAX, KINDS,
} from "../src/data/grades.js";
import { FINAL_30, FINAL_PROJECT_40, ASSESSED_COURSES, COURSE_BY_CODE } from "../src/data/courses.js";

const shape = (items) => items.map((i) => `${i.id}:${i.max}`).join(" ");

test("default scheme: midterm 20, final 40 -> coursework 10 / 15 / 15", () => {
  assert.equal(MIDTERM_MAX, 20);
  assert.equal(shape(defaultItems(40)), "quiz:10 assignment:15 activity:15 midterm:20 final:40");
  assert.equal(totalMarks(defaultItems(40)), 100);
});

test("final out of 30 -> coursework 10 / 20 / 20", () => {
  assert.equal(shape(defaultItems(30)), "quiz:10 assignment:20 activity:20 midterm:20 final:30");
  assert.deepEqual(validateItems(defaultItems(30)), []);
});

test("department list: PHYS 102, COMP 470 and COMP 444 have a final exam out of 30; other exam courses 40", () => {
  assert.deepEqual([...FINAL_30].sort(), ["COMP 444", "COMP 470", "PHYS 102"]);
  for (const code of FINAL_30) {
    assert.ok(COURSE_BY_CODE[code]?.assessed, `${code} is a graded course in the catalogue`);
    assert.equal(shape(defaultCourseConfig(code).items), "quiz:10 assignment:20 activity:20 midterm:20 final:30", code);
  }
  const forty = ASSESSED_COURSES.filter((c) => !FINAL_30.has(c.code) && !FINAL_PROJECT_40.has(c.code));
  assert.equal(forty.length, 41);
  for (const c of forty) assert.equal(shape(defaultCourseConfig(c.code).items), "quiz:10 assignment:15 activity:15 midterm:20 final:40", c.code);
});

test("ENTR 101: midterm 20 and a final project out of 40, no final exam", () => {
  assert.deepEqual([...FINAL_PROJECT_40], ["ENTR 101"]);
  assert.ok(COURSE_BY_CODE["ENTR 101"]?.assessed);
  const items = defaultCourseConfig("ENTR 101").items;
  assert.equal(shape(items), "quiz:10 assignment:15 activity:15 midterm:20 finalProject:40");
  assert.deepEqual(validateItems(items), []);
  assert.ok(!items.some((i) => i.kind === "final"), "no final exam");
  assert.equal(items.at(-1).kind, "project");
  assert.equal(KINDS.project.rule, "R5"); // the project counts as coursework, flagged below 60 %
  assert.equal(defaultSchemeKind("ENTR 101"), "final-project-40");
  assert.equal(defaultSchemeKind("COMP 470"), "final-exam-30");
  assert.equal(defaultSchemeKind("COMP 341"), "final-exam-40");
});

test("every graded course gets a valid default scheme", () => {
  const all = initialCourseConfigs();
  assert.equal(Object.keys(all).length, ASSESSED_COURSES.length);
  for (const [code, c] of Object.entries(all)) assert.deepEqual(validateItems(c.items), [], code);
});

test("validation: total must be 100, names unique and non-empty, maximum in (0, 100], known kind", () => {
  assert.match(validateItems([{ id: "a", name: "A", kind: "quiz", max: 90 }]).join(), /add up to 90/);
  assert.match(validateItems([{ id: "a", name: "Quiz", kind: "quiz", max: 50 }, { id: "b", name: "quiz", kind: "quiz", max: 50 }]).join(), /Two items/);
  assert.match(validateItems([{ id: "a", name: "", kind: "quiz", max: 100 }]).join(), /needs a name/);
  assert.match(validateItems([{ id: "a", name: "A", kind: "quiz", max: 0 }, { id: "b", name: "B", kind: "final", max: 100 }]).join(), /more than 0/);
  assert.match(validateItems([{ id: "a", name: "A", kind: "essay", max: 100 }]).join(), /unknown type/);
  assert.deepEqual(validateItems([{ id: "a", name: "Quiz 1", kind: "quiz", max: 15 }, { id: "b", name: "Project", kind: "project", max: 25 }, { id: "c", name: "Midterm", kind: "midterm", max: 20 }, { id: "d", name: "Final", kind: "final", max: 40 }]), []);
  assert.ok(Object.keys(KINDS).includes("lab"));
});

test("threshold validation keeps the anchors ordered", () => {
  assert.deepEqual(validateThresholds(DEFAULT_THRESHOLDS), []);
  assert.ok(validateThresholds({ ...DEFAULT_THRESHOLDS, high: 60 }).length > 0);
  assert.ok(validateThresholds({ ...DEFAULT_THRESHOLDS, absenceWarning: 30 }).length > 0);
  assert.ok(validateThresholds({ ...DEFAULT_THRESHOLDS, examRisk: NaN }).length > 0);
});

test("marks are stored as percentages, shown as raw marks", () => {
  assert.equal(toRaw(48, 20), 9.6);
  assert.equal(toPct(9.6, 20), 48);
  assert.equal(toRaw(null, 20), null);
  assert.equal(formatRaw(80, 10), "8");
  assert.equal(formatRaw(80, 15), "12", "8/10 becomes 12/15 when the maximum changes");
  assert.equal(formatRaw(null, 15), "");
});

test("parsing what the instructor types", () => {
  assert.deepEqual(parseRawInput("", 20), { ok: true, pct: null });
  assert.deepEqual(parseRawInput("14", 20), { ok: true, pct: 70 });
  assert.deepEqual(parseRawInput("7,5", 10), { ok: true, pct: 75 });
  assert.equal(parseRawInput("21", 20).ok, false);
  assert.equal(parseRawInput("-1", 20).ok, false);
  assert.equal(parseRawInput("abc", 20).ok, false);
  assert.deepEqual(parseAttendanceInput("82.5"), { ok: true, value: 82.5 });
  assert.equal(parseAttendanceInput("").ok, false);
  assert.equal(parseAttendanceInput("101").ok, false);
});

test("bulk adjust: add or scale, capped at 0 and the maximum, unmarked students skipped", () => {
  const rows = [{ id: "a", marks: { mid: 50 } }, { id: "b", marks: { mid: 95 } }, { id: "c", marks: { mid: null } }, { id: "d", marks: {} }];
  assert.deepEqual(bulkAdjust(rows, "mid", 20, "add", 2), [{ studentId: "a", oldPct: 50, newPct: 60 }, { studentId: "b", oldPct: 95, newPct: 100 }]);
  assert.deepEqual(bulkAdjust(rows, "mid", 20, "scale", 1.1), [{ studentId: "a", oldPct: 50, newPct: 55 }, { studentId: "b", oldPct: 95, newPct: 100 }]);
  assert.deepEqual(bulkAdjust(rows, "mid", 20, "add", -15), [{ studentId: "a", oldPct: 50, newPct: 0 }, { studentId: "b", oldPct: 95, newPct: 20 }]);
  assert.deepEqual(bulkAdjust(rows, "mid", 20, "add", "x"), []);
});

test("diffItems and the change-history wording", () => {
  const before = defaultItems(40);
  const after = [{ ...before[0], max: 15 }, { ...before[1], name: "Homework" }, { id: "p", name: "Project", kind: "project", max: 10 }, before[3], before[4]];
  const d = diffItems(before, after);
  assert.deepEqual(d.added.map((i) => i.id), ["p"]);
  assert.deepEqual(d.removed.map((i) => i.id), ["activity"]);
  assert.deepEqual(d.renamed, [{ id: "assignment", from: "Assignments", to: "Homework" }]);
  assert.deepEqual(d.remaxed, [{ id: "quiz", name: "Quizzes", from: 10, to: 15 }]);
  assert.equal(d.changed, true);
  assert.equal(diffItems(before, before).changed, false);
  const text = describeSchemeChange(d, after, 17);
  assert.match(text, /added Project \(10\); removed Activity \(15\); renamed Assignments to Homework; Quizzes 10 → 15 marks; 17 marks deleted/);
  assert.match(describeThresholdChange(DEFAULT_THRESHOLDS, { ...DEFAULT_THRESHOLDS, absenceDenial: 20 }), /Absence denial limit 25 → 20/);
});

test("stageEdits: only real changes are staged, invalid cells are reported, the preview enrollment is updated", () => {
  const items = defaultItems(40);
  const e = { attendance: 78, marks: { quiz: 52, assignment: 66, activity: 70, midterm: 48, final: null } };
  const none = stageEdits(e, items, { quiz: "5.2", attendance: "78" });
  assert.equal(none.changes.length, 0, "retyping the same value is not a change");
  const s = stageEdits(e, items, { quiz: "7", midterm: "25", final: "30", attendance: "80", assignment: "" });
  assert.deepEqual(s.errors, { midterm: "Must be between 0 and 20" });
  assert.deepEqual(s.changes, [{ kind: "mark", itemId: "quiz", to: 70 }, { kind: "mark", itemId: "final", to: 75 }, { kind: "attendance", to: 80 }, { kind: "mark", itemId: "assignment", to: null }]);
  assert.equal(s.enrollment.marks.quiz, 70);
  assert.equal(s.enrollment.marks.midterm, 48, "an invalid cell leaves the saved value in the preview");
  assert.equal(e.marks.quiz, 52, "the saved enrollment is not modified");
});

test("repairConfigs keeps valid stored schemes and resets invalid ones", () => {
  const custom = { items: [{ id: "q", name: "Quiz", kind: "quiz", max: 20 }, { id: "m", name: "Mid", kind: "midterm", max: 20 }, { id: "f", name: "Final", kind: "final", max: 60 }], thresholds: { ...DEFAULT_THRESHOLDS, absenceDenial: 20 } };
  const out = repairConfigs({ "COMP 341": custom, "COMP 342": { items: [{ id: "x", name: "X", kind: "quiz", max: 50 }] }, "NOPE 999": custom });
  assert.equal(out["COMP 341"].items.length, 3);
  assert.equal(out["COMP 341"].thresholds.absenceDenial, 20);
  assert.equal(shape(out["COMP 342"].items), shape(defaultItems(40)));
  assert.equal(out["NOPE 999"], undefined);
  assert.equal(Object.keys(repairConfigs(null)).length, ASSESSED_COURSES.length);
});

test("countMarks counts only marked items", () => {
  assert.equal(countMarks([{ marks: { a: 0 } }, { marks: { a: null } }, { marks: {} }, { marks: { a: 50 } }], "a"), 2);
});
