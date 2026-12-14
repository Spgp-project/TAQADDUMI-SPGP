// Prediction engine: standing, risk factors per kind of grade item, R7, R8, worked example.
import { test } from "node:test";
import assert from "node:assert/strict";
import { predict, safePredict, computeStanding, kindAverages, summarizeClass, buildAdvice } from "../src/rules/ruleEngine.js";
import { defaultItems, DEFAULT_THRESHOLDS } from "../src/data/grades.js";
import { log } from "../src/log.js";

log.setConsoleLevel("error");

const cfg = (items = defaultItems(40), thresholds = DEFAULT_THRESHOLDS) => ({ items, thresholds: { ...thresholds } });
const ids = (p) => p.riskFactors.map((r) => r.id).sort();

test("standing is marks obtained over marks assessed; coverage is the share of 100 assessed", () => {
  const st = computeStanding({ quiz: 50, assignment: 60, activity: 70, midterm: 40, final: null }, defaultItems(40));
  assert.equal(st.obtained, 5 + 9 + 10.5 + 8);
  assert.equal(st.assessedMax, 60);
  assert.ok(Math.abs(st.standing - (32.5 / 60) * 100) < 1e-9);
  assert.equal(st.coverage, 0.6);
});

test("re-weighting items does not change the standing of a student who scored the same everywhere", () => {
  const marks = { quiz: 80, assignment: 80, activity: 80, midterm: 80, final: null };
  const a = computeStanding(marks, defaultItems(40)).standing;
  const b = computeStanding(marks, defaultItems(30)).standing;
  assert.ok(Math.abs(a - 80) < 1e-9 && Math.abs(b - 80) < 1e-9);
});

test("risk rules follow the item kind: R4 quizzes, R5 assignments, R6 exams; activity is never flagged", () => {
  const p = predict({ attendance: 100, marks: { quiz: 50, assignment: 55, activity: 10, midterm: 45, final: null }, prerequisites: [] }, cfg());
  assert.deepEqual(ids(p), ["R4", "R5", "R6"]);
  const ok = predict({ attendance: 100, marks: { quiz: 60, assignment: 60, activity: 10, midterm: 50, final: null }, prerequisites: [] }, cfg());
  assert.deepEqual(ids(ok), [], "a mark exactly on the limit is not a risk");
});

test("items of the same kind are averaged by their maximum before the risk check", () => {
  const items = [
    { id: "q1", name: "Quiz 1", kind: "quiz", max: 5 },
    { id: "q2", name: "Quiz 2", kind: "quiz", max: 5 },
    { id: "pr", name: "Project", kind: "project", max: 30 },
    { id: "mid", name: "Midterm", kind: "midterm", max: 20 },
    { id: "fin", name: "Final", kind: "final", max: 40 },
  ];
  const avg = kindAverages({ q1: 40, q2: 70, pr: 90, mid: 80, fin: null }, items);
  assert.equal(avg.quiz.avg, 55);
  const p = predict({ attendance: 100, marks: { q1: 40, q2: 70, pr: 90, mid: 80, fin: null }, prerequisites: [] }, cfg(items));
  const r4 = p.riskFactors.find((r) => r.id === "R4");
  assert.ok(r4 && r4.detail.includes("Quiz 1, Quiz 2"));
  assert.equal(p.riskFactors.find((r) => r.id === "R5"), undefined, "project at 90 % is fine");
});

test("R7 flags a prerequisite passed below 70; missing grades are ignored", () => {
  const p = predict({ attendance: 100, marks: { quiz: 90, assignment: 90, activity: 90, midterm: 90 }, prerequisites: [{ code: "COMP 211", name: "Data Structures", grade: 63 }, { code: "X", name: "Y", grade: null }] }, cfg());
  assert.deepEqual(ids(p), ["R7"]);
  assert.match(p.riskFactors[0].detail, /COMP 211 Data Structures with 63/);
});

test("attendance explanations come from the Gaussian memberships", () => {
  const at = (attendance) => predict({ attendance, marks: { quiz: 90, assignment: 90, activity: 90, midterm: 90 }, prerequisites: [] }, cfg());
  assert.deepEqual(ids(at(100)), []);
  assert.equal(at(86).riskFactors[0].id, "F-W"); // 14 % absence: Warning 0.37
  assert.equal(at(86).riskFactors[0].severity, "medium");
  assert.equal(at(84).riskFactors[0].severity, "high"); // 16 %: Warning 0.64
  assert.equal(at(74).riskFactors[0].id, "F-A"); // 26 %: Critical 0.64
  assert.equal(at(74).category, "Fail");
});

test("R8 lowers a comfortable category when three or more risk factors are open", () => {
  // standing 45.75 / 60 = 76.25 % (Medium) with quiz, assignment and prerequisite risks
  const p = predict({ attendance: 100, marks: { quiz: 40, assignment: 45, activity: 100, midterm: 100 }, prerequisites: [{ code: "A", name: "B", grade: 65 }] }, cfg());
  assert.equal(p.fuzzy.fuzzyCategory, "Moderate");
  assert.equal(p.category, "Low");
  assert.ok(p.firedRules.some((f) => f.startsWith("R8")));
});

test("worked example (Chapter 4): Abdulaziz in COMP 341 is Low with score 59.1", () => {
  // 5.25/10, 10/15, 10.5/15, 9.5/20, final not marked; 22 % absence; COMP 211 passed with 63
  const p = predict(
    { attendance: 78, marks: { quiz: 52.5, assignment: 66.67, activity: 70, midterm: 47.5, final: null }, prerequisites: [{ code: "COMP 211", name: "Data Structures", grade: 63 }] },
    cfg()
  );
  assert.equal(p.standing, 58.8);
  assert.equal(p.coverage, 0.6);
  assert.equal(p.fuzzy.absence, 22);
  assert.equal(p.category, "Low");
  assert.equal(p.score, 59.1);
  assert.equal(p.fuzzy.certainty, 0.84);
  assert.deepEqual(p.fuzzy.runnerUp, { category: "Fail", degree: 0.21 });
  assert.deepEqual(ids(p), ["F-W", "R4", "R6", "R7"]);
  assert.deepEqual(p.items.find((i) => i.id === "midterm"), { id: "midterm", name: "Midterm exam", kind: "midterm", max: 20, pct: 47.5, raw: 9.5 });
});

test("missing attendance counts as no recorded absence and is logged", () => {
  const before = log.entries({ minLevel: "warn", cat: "engine" }).length;
  const p = predict({ attendance: undefined, marks: { quiz: 90 }, prerequisites: [] }, cfg());
  assert.equal(p.fuzzy.absence, 0);
  assert.equal(log.entries({ minLevel: "warn", cat: "engine" }).length, before + 1);
});

test("safePredict returns null and logs an error instead of throwing", () => {
  const before = log.entries({ minLevel: "error", cat: "engine" }).length;
  assert.equal(safePredict({ attendance: 90, marks: {} }, { items: undefined, thresholds: DEFAULT_THRESHOLDS }, { student: "x", course: "y" }), null);
  assert.equal(log.entries({ minLevel: "error", cat: "engine" }).length, before + 1);
});

test("advice and class summary", () => {
  assert.equal(buildAdvice("High", []).priorities[0].area, "Consistency");
  assert.equal(buildAdvice("Fail", [{ id: "F-A", kind: "attendance" }]).priorities[0].priority, "critical");
  assert.deepEqual(summarizeClass([{ prediction: { category: "Low" } }, { prediction: null }, { prediction: { category: "Low" } }]), { High: 0, Moderate: 0, Low: 2, Fail: 0 });
});
