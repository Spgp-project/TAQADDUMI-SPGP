// Course catalogue (AlMaarefa BSc Computer Science study plan).
import { test } from "node:test";
import assert from "node:assert/strict";
import { COURSES, COURSE_BY_CODE, ASSESSED_COURSES, catalogueProblems, prerequisiteGrades, coursesAtLevel } from "../src/data/courses.js";

test("48 courses over 8 levels with unique codes", () => {
  assert.equal(COURSES.length, 48);
  assert.equal(new Set(COURSES.map((c) => c.code)).size, 48);
  assert.deepEqual([...new Set(COURSES.map((c) => c.level))].sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("credit hours match the official plan: 130 required + 10 elective offered (8 needed)", () => {
  assert.equal(COURSES.filter((c) => !c.elective).reduce((a, c) => a + c.credits, 0), 130);
  assert.equal(COURSES.filter((c) => c.elective).reduce((a, c) => a + c.credits, 0), 10);
});

test("every requisite exists and every prerequisite sits in an earlier level", () => {
  assert.deepEqual(catalogueProblems(), []);
});

test("training and graduation projects are not predicted", () => {
  assert.deepEqual(COURSES.filter((c) => !c.assessed).map((c) => c.code), ["COMP 492", "COMP 496", "COMP 498"]);
  assert.equal(ASSESSED_COURSES.length, 45);
  assert.ok(!coursesAtLevel(7).some((c) => c.code === "COMP 492"));
});

test("official prerequisites used by rule R7", () => {
  assert.deepEqual(COURSE_BY_CODE["COMP 341"].prereqs, ["COMP 211"]);
  assert.deepEqual(COURSE_BY_CODE["COMP 423"].prereqs, ["COMP 225", "COMP 321"]);
  assert.deepEqual(COURSE_BY_CODE["COMP 491"].prereqs, ["COMP 225", "COMP 321", "COMP 341", "COMP 353"]);
  assert.deepEqual(prerequisiteGrades("COMP 341", { "COMP 211": 63 }), [{ code: "COMP 211", name: "Data Structures", grade: 63 }]);
  assert.deepEqual(prerequisiteGrades("COMP 341", {}), [{ code: "COMP 211", name: "Data Structures", grade: null }]);
  assert.deepEqual(prerequisiteGrades("NOPE 1"), []);
});
