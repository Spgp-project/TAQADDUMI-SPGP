// ---------------------------------------------------------------------------
// Browser tests of the page WITH the server and a real MySQL database.
//
//   npm run test:system                         (builds first; needs MySQL, .env and Playwright)
//   node tests/system/server.mjs [folder] [file printed by moodle-site/seed.php]
//
// Uses databases called spgp_test_page and spgp_test_none. Moodle is played by the recorded answers of a real
// Moodle 4.5 site, or is a real test site if its file is given as the second argument.
// Writes screenshots and results.json to the folder (default tests/system/output-server).
// ---------------------------------------------------------------------------
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { startServer, fakeMoodle } from "../server/helpers.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const pageFile = path.join(root, "dist/index.html");
const out = path.resolve(process.argv[2] || path.join(root, "tests/system/output-server"));
fs.mkdirSync(out, { recursive: true });

const results = [];
let current = "setup";
const check = (name, ok, detail = "") => {
  results.push({ group: current, name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  [${current}] ${name}${detail ? ` — ${detail}` : ""}`);
};
const t0 = Date.now();

// ---- Moodle: a real site, or the recorded one ----
const recorded = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/moodle-4.5-course.json"), "utf8"));
const real = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], "utf8")) : null;
const stand = real ? null : await fakeMoodle((fn) => ({
  core_webservice_get_site_info: recorded.siteInfo,
  core_enrol_get_users_courses: [{ id: 2, shortname: "COMP341-F26", fullname: "COMP 341 Software Engineering", idnumber: "COMP341" }],
  core_enrol_get_enrolled_users: recorded.users,
  gradereport_user_get_grade_items: { usergrades: recorded.usergrades, warnings: [] },
})[fn]);
const moodle = real ? { url: real.url, token: real.token, timeoutMs: 30000 } : { url: stand.url, token: "secret-token-of-the-test" };

let S = await startServer({ database: "spgp_test_page", pageFile, moodle });
const port = Number(new URL(S.url).port);
const browser = await chromium.launch(process.env.SPGP_BROWSER ? { executablePath: process.env.SPGP_BROWSER } : {});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const consoleErrors = [];
const sent = []; // everything that the page received from the server, to look for secrets
let faults = false;
page.on("console", (m) => { if (m.type() === "error" && !faults) consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on("dialog", (d) => d.accept());
page.on("response", async (r) => { if (r.url().includes("/api/")) sent.push(await r.text().catch(() => "")); });
const shot = (name, target = page, opts = {}) => target.screenshot({ path: path.join(out, name), ...opts });
const text = async (loc) => ((await loc.textContent()) || "").replace(/\s+/g, " ").trim();
const signIn = async (id, pw) => {
  await page.getByLabel("University ID, username, or email").fill(id);
  await page.locator('input[autocomplete="current-password"]').fill(pw);
  await page.getByRole("button", { name: "Sign in" }).click();
};
const signOut = async () => { await page.getByRole("button", { name: "Sign out" }).click(); await page.getByRole("button", { name: "Sign in" }).waitFor(); };

try {
  current = "sign-in";
  await page.goto(S.url);
  await page.locator(".dbstatus.ok").waitFor();
  check("the badge shows that the database is connected", (await text(page.locator(".dbstatus"))) === "MySQL connected");
  check("a notice keeps real records and fictional people apart", /Everybody you can sign in as is fictional.*871 real, anonymous course records/.test(await text(page.locator(".real-notice"))));
  await shot("30_login_database.png");
  await signIn("maha", "wrong-password");
  check("a wrong password is refused by the server", (await text(page.getByRole("alert"))).includes("Incorrect"));

  current = "real records";
  await page.getByRole("button", { name: "Open the real records" }).click();
  await page.getByRole("heading", { name: "Real student records" }).waitFor();
  const firstMeasure = () => text(page.locator(".measures tbody tr").first());
  check("the records come from MySQL, with author, DOI and licence", /Kayser, S\. M\. M\. \(2025\).*10\.5281\/zenodo\.17467667.*CC BY 4\.0.*Read from the MySQL database/.test(await text(page.locator(".source"))));
  check("Daffodil: 435 of 679 with marks only, 304 of 679 with the absence rule", /64\.1%435 of 679.*44\.8%304 of 679/.test(await firstMeasure()), await firstMeasure());
  check("every record is shown by its number, never by a name", /^D\d+$/.test(await text(page.locator("tbody tr.clickable td").first())));
  await shot("31_real_records_daffodil.png");
  await page.getByLabel("Predict with").selectOption("rule");
  check("the list follows the chosen way to predict", (await text(page.locator(".filters"))).includes("Right (304)"));
  await page.getByRole("button", { name: /^Wrong/ }).click();
  check("wrong predictions can be listed", (await page.locator("tbody tr.clickable").count()) === 50 && !(await text(page.locator("table.roster tbody"))).includes("right"));
  await page.getByLabel("Predict with").selectOption("marks");
  await page.getByRole("button", { name: /^All/ }).click();
  await page.getByLabel("Find a record").fill("D14");
  await page.locator("tbody tr.clickable").click();
  const record = page.getByRole("dialog");
  check("a record shows its real result beside the prediction", /Real result: 67 of 100, Low\. The prediction was wrong/.test(await text(record)), (await text(record.locator(".verdict"))).slice(0, 90));
  await record.getByText("How the fuzzy engine decided").click();
  await shot("32_real_record_detail.png", record);
  await record.getByRole("button", { name: "Write a study plan for this record" }).click();
  await record.locator(".badge.fallback").waitFor({ timeout: 20000 });
  check("a study plan can be asked for; without Ollama the engine's plan is shown", (await record.locator(".prio").count()) >= 1);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /Nebraska/ }).click();
  check("Nebraska: 156 of 192 and 139 of 192", /81\.3%156 of 192.*72\.4%139 of 192/.test(await firstMeasure()), await firstMeasure());
  await shot("33_real_records_nebraska.png");
  await page.getByRole("button", { name: "Back to sign-in" }).click();

  current = "instructor";
  await signIn("maha", "instructor123");
  await page.getByRole("heading", { name: "COMP 341 Software Engineering" }).waitFor();
  const row = () => page.locator("tbody tr.clickable", { hasText: "Abdulaziz" });
  check("the predictions are the same as without the server (Abdulaziz: Low, 59.1)", /Low59\.1/.test(await text(row())), (await text(row())).slice(0, 60));
  await page.getByRole("tab", { name: "Gradebook" }).click();
  await page.getByLabel("Abdulaziz Al-Shehri Quizzes out of 10").fill("9");
  await page.getByPlaceholder("Reason (optional), e.g. re-marked question 3").fill("re-marked");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Saved 1 change.").waitFor();
  const [stored] = await S.db.query("SELECT percent FROM marks WHERE student_id = '4410123' AND course = 'COMP 341' AND item_id = 'quiz'");
  check("a saved mark is in MySQL", stored.percent === 90, `${stored.percent}%`);
  await page.reload();
  await page.getByRole("heading", { name: "COMP 341 Software Engineering" }).waitFor();
  await page.getByRole("tab", { name: "Gradebook" }).click();
  check("the session and the mark survive a reload", (await page.getByLabel("Abdulaziz Al-Shehri Quizzes out of 10").inputValue()) === "9");

  current = "moodle";
  await page.getByRole("tab", { name: "Moodle & portal" }).click();
  await page.getByRole("button", { name: "Match this course to Moodle" }).click();
  check("the connected site is named", /connected to/.test(await text(page.locator(".moodle"))), await text(page.locator(".moodle .badge.live")));
  await page.getByLabel("Moodle course").selectOption({ label: "COMP341-F26 · COMP 341 Software Engineering" });
  await page.getByText("Say once which Moodle item").waitFor();
  check("the items are matched by name at first, and can be changed", (await page.getByLabel("Quiz 2 in SPGP").inputValue()) === "quiz" && (await page.getByLabel("Midterm exam in SPGP").inputValue()) === "midterm");
  check("items that cannot be used say why", /uses words instead of marks: cannot be used/.test(await text(page.locator(".moodle"))));
  await shot("34_moodle_matching.png", page.locator(".moodle"));
  await page.getByRole("button", { name: "Save the matching" }).click();
  await page.getByText("The matching is saved.").waitFor();
  await page.getByRole("button", { name: "Update from Moodle" }).click();
  await page.getByRole("heading", { name: /marks? would change/ }).waitFor({ timeout: 30000 });
  const moodleText = await text(page.locator(".moodle"));
  check("the preview shows the old and the new mark of each student", /Abdulaziz Al-Shehri 4410123Quizzes9 \/ 105\.25 \/ 10/.test(moodleText), (await text(page.locator(".moodle .preview h4").first())));
  check("hidden marks and students who do not match are named", /1 mark hidden from the student in Moodle, not used/.test(moodleText) && /Visiting Student/.test(moodleText));
  await shot("35_moodle_preview.png", page.locator(".moodle"));
  const [still] = await S.db.query("SELECT percent FROM marks WHERE student_id = '4410123' AND course = 'COMP 341' AND item_id = 'quiz'");
  check("nothing is saved before the confirmation", still.percent === 90);
  await page.getByRole("button", { name: /^Save \d+ changes?$/ }).click();
  await page.getByText(/Saved: \d+ marks? changed/).waitFor();
  const [now] = await S.db.query("SELECT percent FROM marks WHERE student_id = '4410123' AND course = 'COMP 341' AND item_id = 'quiz'");
  check("confirmed marks are saved", now.percent === 52.5);
  await page.getByRole("button", { name: "Update from Moodle" }).click();
  await page.getByText("SPGP already has the same marks as Moodle").waitFor({ timeout: 30000 });
  check("a second update finds nothing to change", true);

  current = "portal file";
  const file = (name, body) => ({ name, mimeType: "text/csv", buffer: Buffer.from(body) });
  const choose = (f) => page.getByLabel("Attendance file from the portal").setInputFiles(f);
  await choose(file("notes.csv", "hello,world\n1,2\n"));
  await page.locator(".portal-import .form-error").waitFor();
  check("a file without the needed columns is refused with the reason", /first line must name the columns/.test(await text(page.locator(".portal-import .form-error"))));
  await choose(file("absence-week-10.csv", "University ID,Course code,Absence percentage\n4410123,COMP 341,26\n4410123,COMP 342,7\n4410087,COMP 470,3.5\n4410123,COMP 999,4\n4410123,COMP 470,4\n5555555,COMP 341,4\n4410315,COMP 341,120\n"));
  await page.getByRole("heading", { name: "absence-week-10.csv: 7 lines checked" }).waitFor();
  const portalText = await text(page.locator(".portal-import"));
  check("good lines, equal lines and unusable lines are counted", /2 would change · 1 already the same · 4 cannot be used/.test(portalText));
  check("every unusable line has its reason", ["is not in the catalogue", "is not enrolled in COMP 470", "no student of your courses has the ID 5555555", "outside 0 to 100%"].every((t) => portalText.includes(t)));
  await shot("36_portal_preview.png", page.locator(".portal-import"));
  await page.locator(".portal-import").getByRole("button", { name: "Save 2 changes" }).click();
  await page.getByText("the attendance of 2 enrollments changed").waitFor();
  await page.getByRole("tab", { name: "Overview" }).click();
  check("the prediction follows at once: 26% absence is above the limit, so Abdulaziz is now at Fail", /Fail/.test(await text(row())), (await text(row())).slice(0, 60));
  await page.getByRole("tab", { name: /Change history/ }).click();
  const history = await text(page.locator("section.card").last());
  check("the change history says where each value came from", history.includes("from Moodle: Quiz 1 + Quiz 2") && history.includes("Attendance: 78% → 74% (from the portal’s file)") && history.includes("absence-week-10.csv"));
  await shot("37_change_history.png");

  current = "secrets";
  const everything = sent.join("\n");
  check("neither the Moodle token nor its address, nor any password or hash, reached the page", !everything.includes(moodle.token) && !everything.includes(moodle.url) && !/scrypt\$|instructor123|password_hash/.test(everything), `${sent.length} answers searched`);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  check("no account or mark is left in the browser", !kept.includes("spgp.v7.accounts") && !/Shehri|instructor123/.test(kept.replace(/"spgp\.v7\.log":"(?:[^"\\]|\\.)*"/, "")));
  check("scripts on the page cannot read the session", !(await page.evaluate(() => document.cookie)).includes("spgp_session"));

  current = "server stops";
  faults = true;
  await page.getByRole("tab", { name: "Gradebook" }).click();
  await page.getByLabel("Abdulaziz Al-Shehri Quizzes out of 10").fill("7");
  await S.stop();
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.locator(".banner").waitFor();
  check("a save without the server is reported, not lost silently", /Connection lost.*nothing was saved/.test(await text(page.locator(".banner"))) && /Not saved/.test(await text(page.locator(".form-error"))));
  check("what was typed is still there", (await page.getByLabel("Abdulaziz Al-Shehri Quizzes out of 10").inputValue()) === "7");
  await shot("38_connection_lost.png");
  S = await startServer({ database: "spgp_test_page", pageFile, moodle, port, fresh: false });
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("You have been signed out").waitFor();
  check("after a restart of the server the page asks to sign in again", true);
  faults = false;
  await signIn("admin", "admin123");

  current = "registrar";
  await page.getByRole("heading", { name: "Accounts" }).waitFor();
  check("the registrar reads the directory from the database", (await text(page.locator(".main .section-title p").first())).includes("stored in the MySQL database"));
  await page.getByRole("button", { name: "+ New account" }).click();
  for (const [label, value] of [["University ID", "4419000"], ["Full name", "Test Student"], ["Username", "test.student"], ["Email", "test.student@um.edu.sa"], ["Initial password (8+ characters)", "longenough1"]]) await page.locator(".settings .field", { hasText: label }).locator("input").fill(value);
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByText("Created Test Student.").waitFor();
  await page.locator(".settings-block select").selectOption("COMP 341");
  await page.getByRole("button", { name: "Enroll" }).click();
  await page.getByText("Enrolled in COMP 341.").waitFor();
  const [made] = await S.db.query("SELECT a.password_hash, e.attendance FROM accounts a JOIN enrollments e ON e.student_id = a.id WHERE a.id = '4419000'");
  check("a new account and its enrollment are in MySQL, the password only as a hash", made.attendance === 100 && made.password_hash.startsWith("scrypt$"));
  await page.getByRole("tab", { name: "Portal attendance" }).click();
  await choose(file("all.csv", "University ID;Course code;Absence percentage\n4410201;COMP 321;12\n4419000;COMP 341;5\n"));
  await page.getByRole("button", { name: "Save 2 changes" }).click();
  await page.getByText("the attendance of 2 enrollments changed").waitFor();
  check("the registrar can import attendance for every course", true);
  await signOut();

  current = "student";
  await signIn("4419000", "longenough1");
  await page.getByText("Your semester at week 9").waitFor();
  check("the new student can sign in and sees the own course", (await page.locator("button.course").count()) === 1);
  check("students do not see the button for the real records", !(await page.getByRole("button", { name: "Real records" }).isVisible()));
  await signOut();

  current = "score and category";
  await signIn("maha", "instructor123");
  await page.getByLabel("Course").selectOption("COMP 342");
  const differs = await page.evaluate(() => [...document.querySelectorAll("table.roster tbody tr")].findIndex((tr) => { const s = Number(tr.children[3].textContent), c = tr.children[2].textContent; const b = s >= 85 ? "High" : s >= 70 ? "Moderate" : s >= 55 ? "Low" : "Fail"; return b !== c; }));
  if (differs >= 0) {
    await page.locator("table.roster tbody tr").nth(differs).click();
    const legend = await text(page.getByRole("dialog").locator(".fz-legend").nth(1)), rules = await page.getByRole("dialog").locator(".fz-rule em").allTextContents();
    check("the degrees under the plot are the ones in the fired rules", [...legend.matchAll(/(0\.\d\d|1\.00)/g)].filter((m) => Number(m[1]) >= 0.05).every((m) => rules.includes(m[1])), `${legend} | rules ${rules.join(", ")}`);
    check("a score in another band than the category is explained beside it", /The score .* lies in the .* band, but the category is/.test(await text(page.locator(".score-note"))), (await text(page.locator(".score-note"))).slice(0, 110));
    await shot("39_score_note.png", page.getByRole("dialog"));
    await page.keyboard.press("Escape");
  } else check("a score in another band than the category is explained beside it", false, "no such student in COMP 342");

  current = "small screen";
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.getByRole("tab", { name: "Moodle & portal" }).click();
  await page.waitForTimeout(300);
  check("Moodle and portal: no sideways scrolling at phone width", (await overflow()) <= 1, `overflow ${await overflow()}px`);
  await page.getByRole("button", { name: "Real records" }).click();
  await page.locator(".measures").waitFor();
  check("real records: no sideways scrolling at phone width", (await overflow()) <= 1, `overflow ${await overflow()}px`);
  await shot("40_phone_real_records.png");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Back to my view" }).click();
  await signOut();

  current = "no database";
  const N = await startServer({ database: "spgp_test_none", pageFile, moodle });
  await N.db.query("DROP DATABASE spgp_test_none");
  faults = true;
  await page.goto(N.url);
  await page.locator(".dbstatus.bad").waitFor();
  check("without the database the page says so and how to fix it", /The database is not connected.*db:setup/.test(await text(page.locator(".banner"))));
  await signIn("abdulaziz", "student123");
  await page.getByText("Your semester at week 9").waitFor();
  check("the built-in demo accounts still work", (await page.locator("button.course").count()) === 7);
  await signOut();
  await page.getByRole("button", { name: "Open the real records" }).click();
  check("the built-in copy of the real records is used, and the page says so", /Read from the copy built into this page/.test(await text(page.locator(".source"))) && /64\.1%435 of 679/.test(await firstMeasure()));
  await shot("41_no_database.png");
  await N.stop();
} catch (e) {
  check("run finished without an unexpected exception", false, e.message.split("\n")[0]);
  await shot("zz_failure.png").catch(() => {});
} finally {
  current = "console";
  const known = /ERR_CONNECTION_REFUSED|Failed to load resource/; // Ollama is not running here, and the wrong password above
  const unexpected = consoleErrors.filter((e) => !known.test(e));
  check("no unexpected console errors", unexpected.length === 0, unexpected.slice(0, 3).join(" | "));
  await browser.close();
  await S.db.query("DROP DATABASE IF EXISTS spgp_test_page").catch(() => {});
  await S.stop().catch(() => {});
  stand?.stop();
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ when: new Date().toISOString(), moodle: real ? `real site, ${real.release}` : "recorded answers", seconds: (Date.now() - t0) / 1000, passed, failed: results.length - passed, results, consoleErrors }, null, 2));
  console.log(`\n${passed}/${results.length} checks passed in ${((Date.now() - t0) / 1000).toFixed(1)} s (Moodle: ${real ? "real site" : "recorded answers"})`);
  process.exitCode = passed === results.length ? 0 : 1;
  setTimeout(() => process.exit(), 500).unref();
}
