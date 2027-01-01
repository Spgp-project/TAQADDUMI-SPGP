// ---------------------------------------------------------------------------
// npm run check:ai                 30 study plans with the model in .env (on Windows: npm.cmd run check:ai)
// npm run check:ai -- --plans 4    a short trial
// npm run check:ai -- --model llama3.2:3b
//
// Asks the local AI model for study plans for real student records (Section 4.5.6 of the report),
// with the same prompt and the same code as the page, and compares every number in the replies with
// the numbers in the prompt. Needs Ollama; needs no server and no database.
// The results go to the folder ai-check: a text file to read, and a JSON file with every prompt and reply.
// ---------------------------------------------------------------------------
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, loadSettings } from "../server/settings.js";
import { LLM_DEFAULTS, APP_VERSION } from "../src/config.js";
import { decodeDatasets, predictRecord, recordLabel } from "../src/data/realRecords.js";
import { buildPlanContext, getRecommendation, pingModel } from "../src/llm/client.js";
import { log } from "../src/log.js";
import { checkPlan, spreadOver } from "./numbers.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
loadSettings();
if (process.env.VITE_LLM_BASE_URL) LLM_DEFAULTS.baseUrl = process.env.VITE_LLM_BASE_URL;
LLM_DEFAULTS.model = arg("model", process.env.VITE_LLM_MODEL || LLM_DEFAULTS.model);
const wanted = Math.max(1, Math.min(200, Number(arg("plans", 30)) || 30));
log.setConsoleLevel("warn"); // the progress below is enough

const ping = await pingModel();
if (!ping.ok) {
  console.error(`\nOllama does not answer at ${LLM_DEFAULTS.baseUrl}. Start Ollama and run this again.\n`);
  process.exit(1);
}
if (!ping.models.includes(LLM_DEFAULTS.model)) {
  console.error(`\nThe model ${LLM_DEFAULTS.model} is not installed. Run:  ollama pull ${LLM_DEFAULTS.model}\nInstalled: ${ping.models.join(", ") || "none"}\n`);
  process.exit(1);
}

const rows = decodeDatasets().flatMap((d) => d.records.map((r) => {
  const prediction = predictRecord(d, r); // with the absence rule, as SPGP runs
  return { key: recordLabel(d, r), course: { code: r.course, name: r.courseName }, attendance: Math.round(r.attendance * 10) / 10, prediction, category: prediction.category, score: prediction.score };
}));
const chosen = spreadOver(rows, wanted);
const started = new Date();
console.log(`\nAsking ${LLM_DEFAULTS.model}${ping.parameterSize ? ` (${ping.parameterSize})` : ""} for ${chosen.length} study plans. This can take some minutes.\n`);

const results = [];
for (const [i, r] of chosen.entries()) {
  const rec = await getRecommendation(r.course, r.prediction, r.attendance);
  const valid = rec.source === "live";
  const check = valid ? checkPlan(rec, buildPlanContext(r.course, r.prediction, r.attendance)) : null;
  results.push({ record: r.key, course: `${r.course.code} ${r.course.name}`, category: r.category, score: r.score, valid, error: rec.error || null, seconds: Math.round(rec.latencyMs / 100) / 10, check, plan: valid ? { summary: rec.summary, priorities: rec.priorities } : null, prompt: rec.debug.request, reply: rec.debug.raw });
  const word = !valid ? `no valid plan (${rec.error})` : check.check + check.unknown === 0 ? `${check.ok} numbers, all correct` : `${check.check + check.unknown} of ${check.ok + check.check + check.unknown} numbers to read`;
  console.log(`${String(i + 1).padStart(3)}/${chosen.length}  ${r.key.padEnd(5)} ${r.category.padEnd(9)} ${String(results.at(-1).seconds).padStart(5)} s  ${word}`);
}

const valid = results.filter((r) => r.valid);
const sum = (k) => valid.reduce((a, r) => a + r.check[k], 0);
const times = valid.map((r) => r.seconds).sort((a, b) => a - b);
const median = times.length ? (times[Math.floor((times.length - 1) / 2)] + times[Math.ceil((times.length - 1) / 2)]) / 2 : null;
const summary = {
  spgp: APP_VERSION, model: LLM_DEFAULTS.model, parameters: ping.parameterSize, temperature: LLM_DEFAULTS.temperature, when: started.toISOString(),
  computer: `${os.cpus()[0]?.model || "?"}, ${Math.round(os.totalmem() / 2 ** 30)} GB memory, ${os.platform()} ${os.release()}`,
  plans: results.length, validPlans: valid.length, medianSeconds: median,
  plansAllCorrect: valid.filter((r) => r.check.check + r.check.unknown === 0).length,
  plansWithNumberToCheck: valid.filter((r) => r.check.check > 0).length,
  plansWithUnknownNumber: valid.filter((r) => r.check.unknown > 0).length,
  numbers: { correct: sum("ok"), toCheck: sum("check"), notInPrompt: sum("unknown"), studyAmounts: sum("amount") },
};
const flagged = valid.flatMap((r) => r.check.numbers.filter((n) => ["check", "unknown"].includes(n.result)).map((n) => ({ record: r.record, category: r.category, ...n })));
const lines = [
  `SPGP ${APP_VERSION}: check of the AI model's study plans`,
  `${started.toString()}`,
  `Model ${summary.model}${summary.parameters ? ` (${summary.parameters})` : ""}, temperature ${summary.temperature}. Computer: ${summary.computer}.`,
  "",
  `Plans asked for:                                 ${summary.plans}`,
  `Valid plans:                                     ${summary.validPlans}${median === null ? "" : ` (median ${median.toFixed(1)} s)`}`,
  `Plans in which every number is correct:          ${summary.plansAllCorrect}`,
  `Plans with a number that may be in a wrong place: ${summary.plansWithNumberToCheck}`,
  `Plans with a number that is not in the prompt:   ${summary.plansWithUnknownNumber}`,
  `Numbers: ${summary.numbers.correct} correct, ${summary.numbers.toCheck} to check, ${summary.numbers.notInPrompt} not in the prompt; ${summary.numbers.studyAmounts} amounts of study ("30 minutes") were not checked.`,
  "",
  flagged.length ? "Read these sentences. The program only suspects them; a person decides whether the number is wrong." : "No sentence needs to be read.",
  ...flagged.map((f, i) => `\n${i + 1}. Record ${f.record} (${f.category}), ${f.where}: ${f.text} ${f.result === "unknown" ? "is not in the prompt" : `is in the prompt, but not for "${f.near}"`}\n   "${f.sentence}"`),
  ...results.filter((r) => !r.valid).map((r) => `\nNo valid plan for record ${r.record}: ${r.error}`),
];
const folder = path.join(ROOT, "ai-check");
mkdirSync(folder, { recursive: true });
const name = `${started.toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${summary.model.replace(/[^\w.-]+/g, "-")}`;
writeFileSync(path.join(folder, `${name}.txt`), `${lines.join("\n")}\n`);
writeFileSync(path.join(folder, `${name}.json`), JSON.stringify({ summary, flagged, results }, null, 1));
console.log(`\n${lines.slice(4).join("\n")}\n\nSaved in the folder ai-check: ${name}.txt and ${name}.json\n`);
