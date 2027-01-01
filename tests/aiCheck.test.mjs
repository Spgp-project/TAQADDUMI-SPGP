// The check of the numbers in the AI model's study plans (scripts/numbers.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPlan, numbersIn, sentencesOf, spreadOver } from "../scripts/numbers.mjs";
import { predict } from "../src/rules/ruleEngine.js";
import { defaultCourseConfig } from "../src/data/grades.js";
import { buildPlanContext } from "../src/llm/client.js";

// The worked example of Chapter 4: attendance 78, quizzes 5.25/10 (52.5%), assignments 10/15, activity 10.5/15, midterm 9.5/20 (47.5%)
const config = defaultCourseConfig("COMP 341");
const prediction = predict({ attendance: 78, marks: { quiz: 52.5, assignment: 66.67, activity: 70, midterm: 47.5, final: null }, prerequisites: [{ code: "COMP 211", name: "Data Structures", grade: 63 }] }, config);
const context = buildPlanContext({ code: "COMP 341", name: "Software Engineering" }, prediction, 78);
const results = (summary, action = "") => checkPlan({ summary, priorities: action ? [{ area: "Quizzes", action }] : [] }, context).numbers.map((n) => `${n.text} ${n.result}`);

test("correct numbers pass, in the ways a model writes them", () => {
  assert.deepEqual(results("Your attendance is 78% and your midterm was 9.5/20."), ["78% ok", "9.5 ok", "20 ok"]);
  assert.deepEqual(results("You scored 47.5% on the midterm exam and 5.25 out of 10 on the quizzes."), ["47.5% ok", "5.25 ok", "10 ok"]);
  assert.deepEqual(results("With 52.5% in quizzes and 47.5% in the midterm, you are below the 60% and 50% targets."), ["52.5% ok", "47.5% ok", "60% ok", "50% ok"]);
  assert.deepEqual(results("Your absence of 22% is only 3 points below the 25% denial limit."), ["22% ok", "3 ok", "25% ok"]);
  assert.deepEqual(results(`Your performance score is ${prediction.score} and your weighted standing is ${prediction.standing}%.`), [`${prediction.score} ok`, `${prediction.standing}% ok`]);
  assert.deepEqual(results("You passed Data Structures with a grade of 63."), ["63 ok"]);
  assert.deepEqual(results("The final exam is worth 40 marks."), ["40 ok"]);
});

test("rounded numbers count as correct at the precision that is written", () => {
  assert.deepEqual(results("Your midterm score was 48%."), ["48% ok"]); // the prompt gives 48, rounded from 47.5
  assert.deepEqual(results(`Your score is about ${Math.round(prediction.score)}.`), [`${Math.round(prediction.score)} ok`]);
});

test("a number that is not in the prompt is found", () => {
  assert.deepEqual(results("Your midterm score was 43%."), ["43% unknown"]);
  assert.deepEqual(results("You need 82 in the final exam to pass."), ["82 unknown"]);
});

test("a number attached to the wrong thing is found", () => {
  assert.deepEqual(results("Your midterm score was 52.5%."), ["52.5% check"]);
  assert.deepEqual(results("Your attendance is 63%."), ["63% check"]);
  assert.deepEqual(results("You scored 9.5/20 on the quizzes."), ["9.5 check", "20 check"]);
});

test("a limit is right as a limit, but not as the student's own mark", () => {
  assert.deepEqual(results("Your midterm is below the 50% pass line."), ["50% ok"]);
  assert.deepEqual(results("Your midterm score is 50%."), ["50% check"]);
  assert.deepEqual(results("Keep your attendance at 75% or more to avoid denial."), ["75% ok"]);
  assert.deepEqual(results("Your attendance is 75%."), ["75% check"]);
});

test("swapped numbers in one sentence are found", () => {
  assert.deepEqual(results("Your quiz average is 47.5% and your midterm is 52.5%."), ["47.5% check", "52.5% check"]);
});

test("amounts of study are counted but not judged", () => {
  assert.deepEqual(results("Keep going.", "Spend 30 minutes each day on 3 practice questions, and visit office hours 2 times this week."), ["30 amount", "3 amount", "2 amount"]);
  assert.deepEqual(results("Keep going.", "Study 2-3 hours per week."), ["2 amount", "3 amount"]);
});

test("numbers inside names are not numbers", () => {
  assert.deepEqual(numbersIn("COMP 341 and rule R4 in 2D Animation (MCT212), see 0211-212, for the 2nd time"), []);
  assert.deepEqual(results("In COMP 341 Software Engineering you are doing fine."), []);
});

test("sentences are split without breaking decimals", () => {
  assert.deepEqual(sentencesOf({ summary: "You have 9.5 of 20. Keep it up!", priorities: [{ area: "Quizzes", action: "Redo quiz 1." }] }).map((s) => s.text), ["You have 9.5 of 20.", "Keep it up!", "Redo quiz 1."]);
});

test("the engine's own plan holds no number that is wrong", () => {
  const r = checkPlan(prediction.advice, context);
  assert.equal(r.check + r.unknown, 0);
});

test("the chosen records cover all four categories evenly and never change", () => {
  const rows = ["High", "Moderate", "Low", "Fail"].flatMap((category, c) => Array.from({ length: 40 }, (_, i) => ({ category, score: 90 - c * 15 + i / 10, key: `D${c}${i}` })));
  const a = spreadOver(rows, 30);
  assert.equal(a.length, 30);
  assert.deepEqual(["High", "Moderate", "Low", "Fail"].map((c) => a.filter((r) => r.category === c).length), [8, 8, 7, 7]);
  assert.equal(new Set(a.map((r) => r.key)).size, 30);
  assert.deepEqual(spreadOver([...rows].reverse(), 30).map((r) => r.key), a.map((r) => r.key));
});
