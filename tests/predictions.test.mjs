// Glue between accounts and the engine; class-wide numbers used in Chapter 5.
import { test } from "node:test";
import assert from "node:assert/strict";
import { seedAccounts, seedInstructors } from "../src/data/accounts.js";
import { initialCourseConfigs } from "../src/data/grades.js";
import { allPredictions, courseRoster, benchmarkSamples, predictEnrollment, hasAnyMark } from "../src/data/predictions.js";
import { log } from "../src/log.js";

log.setConsoleLevel("error");

const accounts = seedAccounts();
const configs = initialCourseConfigs();

test("every seeded enrollment gets a prediction; distribution of the demo data", () => {
  const all = allPredictions(accounts, configs);
  assert.equal(all.length, 276);
  assert.ok(all.every((p) => p.prediction));
  const d = { High: 0, Moderate: 0, Low: 0, Fail: 0 };
  for (const p of all) d[p.prediction.category]++;
  assert.deepEqual(d, { High: 77, Moderate: 91, Low: 62, Fail: 46 });
});

test("rosters for every taught course", () => {
  for (const i of seedInstructors) for (const code of i.teaching) {
    const r = courseRoster(accounts, code, configs[code]);
    assert.ok(r.length >= 16 && r.every((x) => x.prediction && !x.noMarks), code);
  }
});

test("a new enrollment without marks has no prediction (and is not logged as an error)", () => {
  const s = accounts.find((a) => a.username === "omar");
  const e = { attendance: 100, marks: { quiz: null, assignment: null, activity: null, midterm: null, final: null } };
  const before = log.entries({ minLevel: "error" }).length;
  assert.equal(hasAnyMark(e, configs["COMP 341"].items), false);
  assert.equal(predictEnrollment(s, "COMP 341", configs["COMP 341"], e), null);
  assert.equal(log.entries({ minLevel: "error" }).length, before);
  assert.equal(predictEnrollment(s, "COMP 341", configs["COMP 341"], { ...e, marks: { ...e.marks, quiz: 0 } }).category, "Fail", "a mark of 0 counts as marked");
});

test("benchmark samples span the score range and several categories", () => {
  const s = benchmarkSamples(accounts, configs, 10);
  assert.equal(s.length, 10);
  const scores = s.map((x) => x.prediction.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => a - b));
  assert.ok(new Set(s.map((x) => x.prediction.category)).size >= 3);
});
