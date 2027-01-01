// ---------------------------------------------------------------------------
// Taqaddumi browser system tests (end to end, on the built single file).
//
//   npm run build
//   node tests/system/browser.mjs [screenshot-folder]
//
// Needs Playwright with Chromium (not installed by `npm install`, to keep the
// project light):  npm i -D playwright  &&  npx playwright install chromium
// Another Chrome can be used with the variable SPGP_BROWSER (path of its program).
//
// Drives dist/index.html like a person would: signs in as each role, edits
// marks, changes a grading scheme, injects faults, and checks the results.
// Ollama is NOT needed: the "offline" path is tested as it is, and the live
// path is tested against a STUBBED endpoint (canned replies, not a real model).
// Writes screenshots and results.json to the given folder.
// ---------------------------------------------------------------------------
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const page_url = pathToFileURL(path.join(root, "dist/index.html")).href;
const out = path.resolve(process.argv[2] || path.join(root, "tests/system/output"));
fs.mkdirSync(out, { recursive: true });

const results = [];
let current = "setup";
function check(name, ok, detail = "") {
  results.push({ group: current, name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  [${current}] ${name}${detail ? ` — ${detail}` : ""}`);
}
const t0 = Date.now();

const browser = await chromium.launch(process.env.SPGP_BROWSER ? { executablePath: process.env.SPGP_BROWSER } : {});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const consoleErrors = [];
let faultPhase = false;
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push({ text: m.text(), fault: faultPhase }); });
page.on("pageerror", (e) => consoleErrors.push({ text: `pageerror: ${e.message}`, fault: faultPhase }));
page.on("dialog", (d) => d.accept());
const shot = (name, target = page, opts = {}) => target.screenshot({ path: path.join(out, name), ...opts });
const text = async (loc) => ((await loc.textContent()) || "").replace(/\s+/g, " ").trim();

async function signIn(id, pw) {
  await page.getByLabel("University ID, username, or email").fill(id);
  await page.locator('input[autocomplete="current-password"]').fill(pw);
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function signOut() {
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in" }).waitFor();
}

try {
  // ---------------- load & sign-in ----------------
  current = "load";
  const loadStart = Date.now();
  await page.goto(page_url);
  await page.getByRole("heading", { name: "Student Performance & Grade Prediction" }).waitFor();
  const nav = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd }; });
  check("single file opens from disk and shows the sign-in screen", true, `DOMContentLoaded ${nav.dcl.toFixed(0)} ms, load ${nav.load.toFixed(0)} ms (wall ${Date.now() - loadStart} ms)`);
  await page.locator(".status.bad").waitFor({ timeout: 15000 });
  check("status badge reports Ollama offline when no model is running", (await text(page.locator(".status"))).includes("offline"));
  check("window.taqaddumiLog is installed", await page.evaluate(() => typeof window.taqaddumiLog?.download === "function"));
  await shot("01_login.png");

  current = "sign-in";
  await signIn("abdulaziz", "wrong-password");
  check("a wrong password is refused with a message", (await text(page.getByRole("alert"))).includes("Incorrect"));
  await signIn("ABDULAZIZ@um.edu.sa", "student123");
  await page.getByText("Your semester at week 9").waitFor();
  check("sign-in by email (any case) opens the student dashboard", true);

  // ---------------- student ----------------
  current = "student";
  const courses = await page.locator("button.course").count();
  check("Abdulaziz sees his 7 graded courses", courses === 7, `${courses} courses`);
  check("training/graduation courses are not listed for a level-6 student", !(await page.getByText("Not predicted").isVisible().catch(() => false)));
  await page.locator("button.course", { hasText: "COMP 341" }).click();
  const card = page.locator("section.card").first();
  check("COMP 341 is predicted Low with score 59.1 (Chapter 4 worked example)", (await text(card.locator(".score-pill"))) === "score 59.1" && (await text(card.locator(".tag").first())) === "Low");
  check("grade items are shown as raw marks out of their maximum", (await text(card)).includes("9.5 / 20") && (await text(card)).includes("5.25 / 10"));
  check("the weak prerequisite is shown with its grade", (await text(card.locator(".prereqs"))).includes("COMP 211 Data Structures · 63"));
  const risks = await card.locator(".risk strong").allTextContents();
  check("risk factors F-W, R4, R6 and R7 are explained", ["F-W", "R4", "R6", "R7"].every((id) => risks.some((r) => r.startsWith(id))), risks.join(" | "));
  await page.locator(".rec .badge.fallback").waitFor({ timeout: 20000 });
  check("with Ollama offline the study plan falls back to the fuzzy engine's plan", (await page.locator(".rec .prio").count()) >= 1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("02_student_dashboard.png");
  await page.locator("details.fz > summary").click();
  check("the fuzzy panel shows the output sets and the centroid", await page.locator(".fz svg[aria-label='Output sets and centroid']").isVisible());
  await shot("03_fuzzy_panel.png", page.locator("details.fz"));
  await shot("04_study_plan_fallback.png", page.locator("section.rec"));
  await page.getByRole("button", { name: "Why am I in this category?" }).click();
  await page.locator(".msg.ai").first().waitFor({ timeout: 20000 });
  check("the chat answers from the engine when the model is offline", (await text(page.locator(".msg.ai").first())).includes("not reachable"));
  await page.locator(".chat .toggle input").check();
  await page.locator(".chat .debug details").nth(0).locator("summary").click();
  const prompt = await text(page.locator(".chat .debug").first());
  check("the prompt sent to the model contains no name, only numbers", !/Abdulaziz|Shehri|abdulaziz@/i.test(prompt) && prompt.includes("COMP 341"), `${prompt.length} characters inspected`);
  await shot("05_chat_prompt_inspector.png", page.locator("section.chat"));
  await signOut();

  // ---------------- instructor ----------------
  current = "instructor";
  await signIn("maha", "instructor123");
  await page.getByRole("heading", { name: "COMP 341 Software Engineering" }).waitFor();
  const rows = await page.locator("tbody tr.clickable").count();
  check("COMP 341 roster has 16 students ranked by risk", rows === 16, `${rows} rows`);
  const firstTag = await text(page.locator("tbody tr.clickable").first().locator(".tag"));
  check("the riskiest student is listed first", firstTag === "Fail", `first row: ${firstTag}`);
  await shot("06_instructor_overview.png");
  await page.locator("tbody tr.clickable", { hasText: "Abdulaziz" }).click();
  await page.getByRole("dialog").waitFor();
  check("clicking a student opens the full breakdown with the fuzzy plots", await page.getByRole("dialog").locator("details.fz[open]").isVisible());
  await shot("15_student_detail.png", page.getByRole("dialog"));
  await page.getByRole("dialog").getByRole("button", { name: "Edit marks" }).click();

  current = "gradebook";
  const quiz = page.getByLabel("Abdulaziz Al-Shehri Quizzes out of 10");
  await quiz.waitFor();
  check("'Edit marks' opens the gradebook filtered to that student", (await page.locator(".gradebook tbody tr").count()) === 1);
  await quiz.fill("9");
  check("an edited cell is highlighted as unsaved", (await quiz.getAttribute("class")).includes("dirty"));
  const mid = page.getByLabel("Abdulaziz Al-Shehri Midterm exam out of 20");
  await mid.fill("25");
  check("a mark above the maximum is rejected", (await mid.getAttribute("class")).includes("bad") && (await page.getByRole("button", { name: "Save changes" }).isDisabled()));
  await page.getByPlaceholder("Find student or ID…").fill("");
  await page.waitForTimeout(150);
  await shot("10_gradebook_editing.png", page.locator(".gradebook"));
  await mid.fill("12");
  const predicted = await text(page.locator(".gradebook tbody tr", { hasText: "Abdulaziz" }).locator("td").last());
  check("the prediction updates before saving", /\(was 59\.1\)/.test(predicted) || predicted.includes("→"), predicted);
  await page.getByPlaceholder("Reason (optional), e.g. re-marked question 3").fill("re-marked after review");
  await page.getByRole("button", { name: "Save changes" }).click();
  check("saving reports the number of changes", (await text(page.locator(".ok").first())).includes("Saved 2 changes"));
  check("the saved value is kept", (await page.getByLabel("Abdulaziz Al-Shehri Quizzes out of 10").inputValue()) === "9");

  await page.getByRole("button", { name: "Bulk adjust" }).click();
  await page.locator(".bulk input[type=number]").fill("2");
  await page.locator(".bulk input[placeholder='e.g. question 4 was ambiguous']").fill("question 4 was ambiguous");
  const bulkInfo = await text(page.locator(".bulk p.small"));
  check("bulk adjust previews the effect and the capping", /16 students change/.test(bulkInfo) && bulkInfo.includes("reach the limit"), bulkInfo);
  await shot("11_bulk_adjust.png", page.locator(".bulk"));
  await page.getByRole("button", { name: /Apply to 16 students/ }).click();
  check("bulk adjustment applied", (await text(page.locator(".ok").first())).includes("Bulk adjustment applied"));

  current = "grading scheme";
  await page.getByRole("tab", { name: "Grading & rules" }).click();
  const rowsS = page.locator(".scheme-row");
  await rowsS.nth(0).getByRole("button", { name: "15", exact: true }).click(); // Quizzes 10 -> 15
  check("total over 100 is flagged and blocks saving", (await text(page.locator(".settings").first())).includes("5 marks too many") && (await page.getByRole("button", { name: "Save grading scheme" }).isDisabled()));
  await page.getByLabel("Activity out of").fill("10");
  check("total back to 100; impact preview shown", (await text(page.locator(".impact"))).includes("With this scheme"));
  await shot("12_grading_scheme.png", page.locator("section.settings").first());
  await page.getByRole("button", { name: "Save grading scheme" }).click();
  check("the course header shows the new scheme", (await text(page.locator(".main .section-title p").first())).includes("Quizzes 15 · Assignments 15 · Activity 10 · Midterm exam 20 · Final exam 40"));
  await page.getByRole("button", { name: "+ Project" }).click();
  check("adding an item when the total is full asks for marks to be moved", (await page.getByRole("button", { name: "Save grading scheme" }).isDisabled()));
  await rowsS.last().getByRole("button", { name: /Remove/ }).click();
  check("removing the new item restores a valid scheme", (await text(page.locator("p.ok").first())).includes("Total 100 / 100"));

  const denial = page.locator(".field", { hasText: "Absence denial limit (%)" }).locator("input");
  await denial.fill("10");
  check("thresholds out of order are rejected", (await text(page.locator("section.settings").nth(1))).includes("must be above the absence warning") && (await page.getByRole("button", { name: "Save thresholds" }).isDisabled()));
  await denial.fill("20");
  check("a valid threshold change is accepted and the Gaussian plots redraw", (await page.getByRole("button", { name: "Save thresholds" }).isEnabled()) && (await page.locator("section.settings").nth(1).locator("svg").count()) === 2);
  await shot("13_thresholds.png", page.locator("section.settings").nth(1));
  await page.getByRole("button", { name: "Save thresholds" }).click();

  // remove an item with marks (on COMP 342, to keep COMP 341 as in the report)
  await page.getByLabel("Course").selectOption("COMP 342");
  await page.getByRole("tab", { name: "Grading & rules" }).click();
  await page.locator(".scheme-row").nth(2).getByRole("button", { name: /Remove/ }).click(); // Activity (15)
  await page.getByLabel("Assignments out of").fill("30");
  check("removing an item with marks warns how many marks are deleted", (await text(page.locator(".impact"))).includes("deletes 16 marks"));
  await page.getByRole("button", { name: "Save grading scheme" }).click();
  await page.getByRole("tab", { name: /Change history/ }).click();
  const hist342 = await text(page.locator("section.card").last());
  check("every deleted mark is kept in the change history", hist342.includes("removed Activity (15)") && hist342.includes("item removed from the grading scheme"));

  current = "change history";
  await page.getByLabel("Course").selectOption("COMP 341");
  await page.getByRole("tab", { name: /Change history/ }).click();
  const hist = await text(page.locator("section.card").last());
  check("history records mark edits with the reason", hist.includes("Quizzes: 5.25/10 → 9/10") && hist.includes("re-marked after review"));
  check("history records the bulk adjustment and the scheme and threshold changes", hist.includes("bulk +2 marks") && hist.includes("Quizzes 10 → 15 marks") && hist.includes("Absence denial limit 25 → 20"));
  await shot("14_change_history.png");

  current = "persistence";
  await page.reload();
  await page.getByRole("heading", { name: "COMP 341 Software Engineering" }).waitFor();
  check("the session survives a reload", true);
  await page.getByRole("tab", { name: "Gradebook" }).click();
  const kept = await page.getByLabel("Abdulaziz Al-Shehri Quizzes out of 15").inputValue();
  check("saved marks survive a reload and keep their percentage when the maximum changes", kept === "13.5", `9/10 is now ${kept}/15`);
  await signOut();

  // ---------------- registrar ----------------
  current = "registrar";
  await signIn("admin", "admin123");
  await page.getByRole("heading", { name: "Accounts" }).waitFor();
  await page.getByPlaceholder("Search name, ID, username, email…").fill("omar");
  await page.locator("tbody tr.clickable", { hasText: "Omar" }).click();
  await page.locator(".enrol", { hasText: "COMP 321" }).getByRole("button", { name: "Edit marks" }).click();
  await page.locator(".enrol-edit .field", { hasText: "Attendance %" }).locator("input").fill("80");
  await page.locator(".enrol-edit").getByRole("button", { name: /Save 1 change/ }).click();
  check("the registrar can correct attendance", (await text(page.locator(".ok").first())).includes("Saved 1 change in COMP 321"));
  await page.locator(".settings-block select").selectOption("COMP 341");
  await page.getByRole("button", { name: "Enroll" }).click();
  check("the registrar can enroll a student", await page.locator(".enrol", { hasText: "COMP 341" }).isVisible());
  await shot("09_admin.png");
  await page.getByRole("tab", { name: /Change history/ }).click();
  const allHist = await text(page.locator("section.card").last());
  check("the registrar's history covers all courses", allHist.includes("COMP 321") && allHist.includes("Enrolled in COMP 341") && allHist.includes("COMP 342"));
  await page.getByRole("tab", { name: "Diagnostics" }).click();
  const logText = await text(page.locator(".logtable"));
  check("the system log shows sign-ins and grade changes", logText.includes("Signed in as") && logText.includes("Quizzes"));
  const leaked = await page.evaluate(() => JSON.stringify(window.taqaddumiLog.entries()).match(/student123|instructor123|admin123/g));
  check("no password appears anywhere in the log", !leaked, leaked ? leaked.join(",") : "");
  const bench = page.locator("section", { hasText: "Model benchmark" });
  await bench.locator("select").selectOption("3");
  await bench.getByRole("button", { name: "Run benchmark" }).click();
  await bench.locator("table").waitFor({ timeout: 30000 });
  check("the benchmark reports unreachable runs when Ollama is offline", (await text(bench)).includes("unreachable") && (await text(bench)).includes("0/3"));
  await shot("16_benchmark.png", bench);
  await shot("16_system_log.png", page.locator("section", { hasText: "System log" }).last());
  await shot("07_model_settings.png", page.locator("section", { hasText: "AI model (Ollama, on this computer)" }).last());
  await signOut();

  current = "instructor after registrar";
  await signIn("maha", "instructor123");
  await page.getByRole("heading", { name: "COMP 341 Software Engineering" }).waitFor();
  check("a newly enrolled student shows 'no marks yet', not a false Fail", (await text(page.locator("tbody tr.clickable", { hasText: "Omar" }))).includes("no marks yet"));

  // ---------------- stubbed model (live path) ----------------
  current = "stubbed model";
  let mode = "valid";
  await context.route("http://localhost:11434/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/api/tags")) return route.fulfill({ json: { models: [{ name: "llama3.1:8b", details: { parameter_size: "8.0B" } }] } });
    const body = JSON.parse(route.request().postData() || "{}");
    if (mode === "404") return route.fulfill({ status: 404, json: { error: 'model "llama3.1:8b" not found, try pulling it first' } });
    const content = body.format === "json"
      ? mode === "valid" ? JSON.stringify({ summary: "STUB summary", priorities: [{ area: "Attendance", action: "STUB action", priority: "high" }] }) : "this is not json"
      : "STUB chat answer";
    return route.fulfill({ json: { model: "llama3.1:8b", message: { role: "assistant", content }, total_duration: 2.5e9, load_duration: 1e9, prompt_eval_count: 900, prompt_eval_duration: 5e8, eval_count: 120, eval_duration: 1e9 } });
  });
  await signOut();
  await page.getByRole("button", { name: /Ollama/ }).click();
  await page.locator(".status.ok").waitFor();
  check("status badge shows the connected model and its parameter count", (await text(page.locator(".status"))).includes("llama3.1:8b (8.0B)"));
  await signIn("sara", "student123");
  await page.locator(".rec .badge.live").waitFor({ timeout: 15000 });
  check("a valid JSON reply is shown as a live study plan", (await text(page.locator(".rec"))).includes("STUB summary"));
  mode = "malformed";
  await page.locator("button.course").nth(1).click();
  await page.locator(".rec .badge.fallback").waitFor({ timeout: 15000 });
  check("a malformed reply falls back to the engine's plan and says why", (await text(page.locator(".rec"))).includes("malformed JSON"));
  mode = "404";
  await page.locator("button.course").nth(2).click();
  await page.locator(".rec .badge.fallback").waitFor({ timeout: 15000 });
  check("a missing model (HTTP 404) falls back and shows Ollama's message", (await text(page.locator(".rec"))).includes("not found"));
  await context.unroute("http://localhost:11434/**");
  await signOut();

  // ---------------- faults ----------------
  current = "fault injection";
  faultPhase = true;
  await signIn("maha", "instructor123");
  await page.evaluate(() => setTimeout(() => { throw new Error("injected async error"); }, 0));
  await page.waitForTimeout(200);
  check("an uncaught error is captured in the log", await page.evaluate(() => window.taqaddumiLog.entries({ minLevel: "error", cat: "runtime" }).some((e) => e.msg.includes("injected async error"))));
  await page.evaluate(() => { const a = JSON.parse(localStorage.getItem("spgp.v7.accounts")); a.find((x) => x.username === "maha").name = null; localStorage.setItem("spgp.v7.accounts", JSON.stringify(a)); });
  await page.reload();
  await page.getByRole("heading", { name: "Something went wrong" }).waitFor();
  check("a corrupted record shows the crash screen instead of a blank page", true);
  check("the crash is in the log with the component stack", await page.evaluate(() => window.taqaddumiLog.entries({ minLevel: "error", cat: "ui" }).some((e) => e.data?.componentStack)));
  await shot("17_crash_screen.png");
  await page.getByRole("button", { name: "Reset demo data" }).click();
  await page.getByRole("button", { name: "Sign in" }).waitFor();
  check("'Reset demo data' recovers the app", true);
  faultPhase = false;

  // ---------------- small screens ----------------
  current = "small screen";
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn("omar", "student123");
  await page.getByText("Your semester at week 9").waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("no sideways scrolling at phone width (390 px)", overflow <= 1, `overflow ${overflow}px`);
} catch (e) {
  check("run finished without an unexpected exception", false, e.message.split("\n")[0]);
  await shot("zz_failure.png").catch(() => {});
} finally {
  current = "console";
  const known = /ERR_CONNECTION_REFUSED|Failed to load resource|\[Taqaddumi\]\[llm\]|\[Taqaddumi\]\[runtime\]|\[Taqaddumi\]\[ui\]|injected async error|The above error occurred|Cannot read properties of null/;
  const unexpected = consoleErrors.filter((e) => !known.test(e.text));
  check("no unexpected console errors", unexpected.length === 0, unexpected.map((e) => e.text).slice(0, 3).join(" | "));
  await browser.close();
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ when: new Date().toISOString(), seconds: (Date.now() - t0) / 1000, passed, failed: results.length - passed, results, consoleErrors }, null, 2));
  console.log(`\n${passed}/${results.length} checks passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  process.exitCode = passed === results.length ? 0 : 1;
}
