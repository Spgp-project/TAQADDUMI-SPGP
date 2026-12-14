// LLM layer: privacy of the prompts and the offline fallback. No model is needed:
// with Ollama not running, every request must fall back to the engine's text.
// The offline tests replace fetch with one that fails like a refused connection, so they give
// the same result whether or not Ollama is running on the computer that runs the tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlanContext, buildStudentChatContext, buildClassContext, getRecommendation, runBenchmark, splitThinking, PLAN_INSTRUCTION } from "../src/llm/client.js";
import { seedAccounts, seedInstructors } from "../src/data/accounts.js";
import { initialCourseConfigs } from "../src/data/grades.js";
import { COURSE_BY_CODE } from "../src/data/courses.js";
import { predictEnrollment, courseRoster, benchmarkSamples } from "../src/data/predictions.js";
import { log } from "../src/log.js";

log.setConsoleLevel("error");

// Simulates a computer where Ollama is not running: every request fails like a refused connection.
async function withoutOllama(fn) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    throw new TypeError(`fetch failed (simulated for the test: no Ollama at ${url})`);
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
  }
}
const accounts = seedAccounts();
const configs = initialCourseConfigs();
const students = accounts.filter((a) => a.role === "student");

test("study-plan and chat prompts never contain the student's name, username or email", () => {
  for (const s of students) {
    for (const code of Object.keys(s.enrollments)) {
      const p = predictEnrollment(s, code, configs[code]);
      const text = JSON.stringify([buildPlanContext(COURSE_BY_CODE[code], p, s.enrollments[code].attendance), buildStudentChatContext(COURSE_BY_CODE[code], p, s.enrollments[code].attendance, 9)]);
      for (const secret of [s.name, ...s.name.split(" "), s.username, s.email]) assert.ok(!text.includes(secret), `${secret} leaked in ${code}`);
    }
  }
});

test("class prompts identify students only by university ID", () => {
  for (const i of seedInstructors) for (const code of i.teaching) {
    const roster = courseRoster(accounts, code, configs[code]);
    const ctx = buildClassContext(COURSE_BY_CODE[code], configs[code], roster);
    const text = JSON.stringify(ctx);
    for (const r of roster) assert.ok(!text.includes(r.name), `${r.name} leaked in ${code}`);
    assert.equal(ctx.classSize, roster.length);
    assert.ok(ctx.atRiskStudents.every((x) => /^\d+$/.test(x.anonymousId)));
  }
});

test("the plan prompt carries the grade items with marks and maximums", () => {
  const s = students.find((x) => x.username === "abdulaziz");
  const ctx = buildPlanContext(COURSE_BY_CODE["COMP 341"], predictEnrollment(s, "COMP 341", configs["COMP 341"]), 78);
  assert.deepEqual(ctx.grades.find((g) => g.item === "Midterm exam"), { item: "Midterm exam", type: "midterm", obtained: 9.5, outOf: 20, percent: 48 });
  assert.equal(ctx.predictedCategory, "Low");
  assert.match(PLAN_INSTRUCTION, /Midterm exam\|Final exam/);
});

test("reasoning models: <think> blocks are separated from the answer", () => {
  assert.deepEqual(splitThinking("<think>plan</think> Answer"), { text: "Answer", thinking: "plan" });
});

test("with no model running, the study plan falls back to the fuzzy engine's advice", async () => {
  const s = students.find((x) => x.username === "abdulaziz");
  const p = predictEnrollment(s, "COMP 341", configs["COMP 341"]);
  const rec = await withoutOllama(() => getRecommendation(COURSE_BY_CODE["COMP 341"], p, 78));
  assert.equal(rec.source, "fallback");
  assert.equal(rec.summary, p.advice.summary);
  assert.ok(rec.priorities.length >= 1);
  assert.ok(rec.error);
});

test("the benchmark reports unreachable runs instead of failing", async () => {
  const r = await withoutOllama(() => runBenchmark(benchmarkSamples(accounts, configs, 3)));
  assert.equal(r.rows.length, 3);
  assert.equal(r.summary.validJson, 0);
  assert.equal(r.summary.unreachable, 3);
  assert.equal(r.summary.medianLatencyS, null);
});
