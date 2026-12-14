// Fuzzy module: Gaussian membership functions, inference and defuzzification.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HALF_MAX, gaussmf, gauss2mf, absenceSets, standingSets, outputSets, outputParams, fuzzify, infer, fuzzyPredict, FUZZY_RULES } from "../src/rules/fuzzy.js";
import { DEFAULT_THRESHOLDS as T } from "../src/data/grades.js";

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const RANK = { Fail: 0, Low: 1, Moderate: 2, High: 3 };

test("HALF_MAX is sqrt(2 ln 2): a Gaussian is exactly 0.5 that many sigmas from its centre", () => {
  close(HALF_MAX, Math.sqrt(2 * Math.log(2)));
  close(gaussmf(50, 50, 4), 1);
  close(gaussmf(50 + HALF_MAX * 4, 50, 4), 0.5);
  close(gaussmf(50 - HALF_MAX * 4, 50, 4), 0.5);
});

test("gauss2mf (MATLAB definition) is 1 between the two centres and Gaussian outside", () => {
  close(gauss2mf(10, 2, 8, 3, 12), 1);
  close(gauss2mf(8 - 2 * HALF_MAX, 2, 8, 3, 12), 0.5);
  close(gauss2mf(12 + 3 * HALF_MAX, 2, 8, 3, 12), 0.5);
});

test("absence sets cross at exactly 0.5 at the warning (15 %) and denial (25 %) thresholds", () => {
  const a = absenceSets(T);
  close(a.Safe(15), 0.5); close(a.Warning(15), 0.5);
  close(a.Warning(25), 0.5); close(a.Critical(25), 0.5);
  close(a.Safe(0), 1); close(a.Safe(10), 1); close(a.Warning(20), 1); close(a.Critical(30), 1); close(a.Critical(100), 1);
});

test("standing sets cross at exactly 0.5 at 55, 70 and 85 and peak in the middle of each band", () => {
  const s = standingSets(T);
  close(s.VeryLow(55), 0.5); close(s.Low(55), 0.5);
  close(s.Low(70), 0.5); close(s.Medium(70), 0.5);
  close(s.Medium(85), 0.5); close(s.High(85), 0.5);
  close(s.VeryLow(0), 1); close(s.VeryLow(47.5), 1); close(s.Low(62.5), 1); close(s.Medium(77.5), 1); close(s.High(92.5), 1); close(s.High(100), 1);
});

test("output sets are Gaussians centred at 47.5, 62.5, 77.5 and 92.5 that cross at 55, 70 and 85", () => {
  const p = outputParams(T);
  assert.deepEqual(Object.values(p).map((x) => x.centre), [47.5, 62.5, 77.5, 92.5]);
  const o = outputSets(T);
  close(o.Fail.mf(55), 0.5); close(o.Low.mf(55), 0.5); close(o.Low.mf(70), 0.5); close(o.Moderate.mf(70), 0.5); close(o.Moderate.mf(85), 0.5); close(o.High.mf(85), 0.5);
});

test("membership functions follow the course thresholds", () => {
  const t = { ...T, absenceWarning: 10, absenceDenial: 20, low: 50, moderate: 65, high: 80 };
  close(absenceSets(t).Critical(20), 0.5);
  close(absenceSets(t).Safe(10), 0.5);
  close(standingSets(t).Medium(80), 0.5);
  close(standingSets(t).VeryLow(50), 0.5);
});

test("coverage: every input value belongs to some set with degree >= 0.5", () => {
  const a = absenceSets(T), s = standingSets(T);
  for (let x = 0; x <= 100; x += 0.25) {
    assert.ok(Math.max(...Object.values(a).map((f) => f(x))) >= 0.5 - 1e-12, `absence ${x}`);
    assert.ok(Math.max(...Object.values(s).map((f) => f(x))) >= 0.5 - 1e-12, `standing ${x}`);
  }
});

test("completeness: at least one rule fires for every input pair", () => {
  for (let a = 0; a <= 100; a += 2) for (let s = 0; s <= 100; s += 2) assert.ok(infer(fuzzify(a, s, T)).fired.length > 0, `${a}, ${s}`);
});

test("rule base: nine rules, attendance dominates (Critical absence -> Fail)", () => {
  assert.equal(FUZZY_RULES.length, 9);
  const critical = FUZZY_RULES.filter((r) => r.absence === "Critical");
  assert.equal(critical.length, 1);
  assert.equal(critical[0].standing, "*");
  assert.equal(critical[0].then, "Fail");
});

test("every category is reachable and the extremes behave", () => {
  const seen = new Set();
  for (let a = 0; a <= 100; a += 1) for (let s = 0; s <= 100; s += 1) seen.add(fuzzyPredict(a, s, T).category);
  assert.deepEqual([...seen].sort(), ["Fail", "High", "Low", "Moderate"]);
  assert.equal(fuzzyPredict(0, 100, T).category, "High");
  assert.equal(fuzzyPredict(0, 0, T).category, "Fail");
  assert.equal(fuzzyPredict(0, 0, T).score, 47.5);
  assert.equal(fuzzyPredict(100, 100, T).category, "Fail");
});

test("denial: perfect marks fail at 25 % absence (tie goes to the lower band), certainty rises after it", () => {
  assert.equal(fuzzyPredict(24, 100, T).category, "Moderate");
  const at = fuzzyPredict(25, 100, T);
  assert.equal(at.category, "Fail");
  assert.equal(at.certainty, 0.5);
  assert.equal(fuzzyPredict(26, 100, T).certainty, 0.64);
  assert.equal(fuzzyPredict(28, 100, T).certainty, 0.9);
  assert.equal(fuzzyPredict(30, 100, T).certainty, 1);
});

test("ties between two bands resolve to the lower, more cautious band", () => {
  const r = fuzzyPredict(0, 70, T); // Low and Medium are both 0.5
  assert.equal(r.strength.Low, r.strength.Moderate);
  assert.equal(r.category, "Low");
  assert.equal(r.runnerUp.category, "Moderate");
});

test("the category is monotonic: never rises with more absence, never falls with a higher standing", () => {
  for (let a = 0; a <= 100; a += 1) {
    let prev = -1;
    for (let s = 0; s <= 100; s += 0.5) { const c = RANK[fuzzyPredict(a, s, T).category]; assert.ok(c >= prev, `absence ${a}, standing ${s}`); prev = c; }
  }
  for (let s = 0; s <= 100; s += 1) {
    let prev = 9;
    for (let a = 0; a <= 100; a += 0.5) { const c = RANK[fuzzyPredict(a, s, T).category]; assert.ok(c <= prev, `standing ${s}, absence ${a}`); prev = c; }
  }
});

test("the score is smooth and nearly monotonic (no cliff edges, reversals under half a point)", () => {
  for (let a = 0; a <= 100; a += 2) {
    let prev = null;
    for (let s = 0; s <= 100; s += 0.5) {
      const v = fuzzyPredict(a, s, T).score;
      if (prev !== null) { assert.ok(Math.abs(v - prev) < 2, `jump at ${a}, ${s}`); assert.ok(v - prev > -0.5, `reversal at ${a}, ${s}`); }
      prev = v;
    }
  }
  for (let s = 0; s <= 100; s += 2) {
    let prev = null;
    for (let a = 0; a <= 100; a += 0.5) {
      const v = fuzzyPredict(a, s, T).score;
      if (prev !== null) { assert.ok(Math.abs(v - prev) < 2, `jump at ${a}, ${s}`); assert.ok(v - prev < 0.5, `reversal at ${a}, ${s}`); }
      prev = v;
    }
  }
});

test("the old crisp cliff is gone: 24.9 % and 25.1 % absence give nearly the same score", () => {
  assert.ok(Math.abs(fuzzyPredict(24.9, 90, T).score - fuzzyPredict(25.1, 90, T).score) < 1);
});

test("invalid inputs throw instead of producing a silent wrong answer", () => {
  assert.throws(() => fuzzyPredict(NaN, 50, T));
  assert.throws(() => fuzzyPredict(10, undefined, T));
});
