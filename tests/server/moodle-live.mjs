// ---------------------------------------------------------------------------
// SPGP against a REAL Moodle test site: everything that an instructor does, through SPGP's server,
// with MySQL. The site is filled by moodle-site/seed.php, so the test knows every mark in it.
//
//   node tests/server/moodle-live.mjs <file printed by seed.php>
//
// It only reads from Moodle, and uses a database called spgp_test_live.
// ---------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { startServer } from "./helpers.mjs";
import { buildPlan, COURSES } from "./moodle-site/plan.mjs";
import { seedAccounts } from "../../src/data/accounts.js";
import { initialCourseConfigs, toPct } from "../../src/data/grades.js";

const site = JSON.parse(readFileSync(process.argv[2], "utf8"));
const plan = buildPlan();
const seed = seedAccounts();
const configs = initialCourseConfigs();
let passed = 0;
const step = async (name, fn) => {
  try {
    const detail = await fn();
    passed++;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (e) {
    console.log(`FAIL  ${name}\n      ${e.message}`);
    process.exitCode = 1;
  }
};
const TARGET = { "Quiz 1": "quiz", "Quiz 2": "quiz", Assignments: "assignment", "Class activity": "activity", "Midterm exam": "midterm", "Final exam": "final" };

/** What an update must change, worked out from the plan and not from SPGP's code. */
function expected(code) {
  const c = plan.courses[COURSES.indexOf(code)];
  const out = new Map();
  for (const s of seed.filter((a) => a.enrollments?.[code] && a.id !== plan.special.missingFromMoodle)) {
    for (const item of configs[code].items) {
      const given = c.items.filter((i) => TARGET[i.name] === item.id).map((i) => ({ max: i.max, mark: i.marks.find((m) => m.key === s.id) })).filter((x) => x.mark && !x.mark.hidden);
      if (!given.length) continue;
      const to = toPct(given.reduce((a, x) => a + x.mark.value, 0), given.reduce((a, x) => a + x.max, 0));
      const from = s.enrollments[code].marks[item.id];
      if (Math.abs(from - to) >= 0.015) out.set(`${s.id} ${item.id}`, to);
    }
  }
  return out;
}

const S = await startServer({ database: "spgp_test_live", moodle: { url: site.url, token: site.token, timeoutMs: 30000 } });
const maha = S.client();
await maha.signIn("maha", "instructor123");
const path = (code) => `/api/courses/${encodeURIComponent(code)}`;
let status, total = 0;

await step("the connection works, and the token may use exactly the four functions", async () => {
  status = (await maha.call("GET", `${path("COMP 341")}/moodle`)).body;
  assert.equal(status.configured, true);
  assert.equal(status.site.extra, 0);
  return `Moodle ${status.site.release}`;
});
await step("the three courses of the instructor are listed", () => {
  assert.deepEqual(status.courses.map((c) => c.shortName), plan.courses.map((c) => c.shortname));
  return status.courses.map((c) => c.shortName).join(", ");
});
for (const code of COURSES) {
  const inMoodle = status.courses.find((c) => c.shortName === plan.courses[COURSES.indexOf(code)].shortname);
  await step(`${code}: the grade items are read and matched`, async () => {
    const r = (await maha.call("GET", `${path(code)}/moodle/items/${inMoodle.id}`)).body;
    assert.deepEqual(Object.fromEntries(r.items.filter((i) => i.suggested).map((i) => [i.name, i.suggested])), TARGET);
    assert.ok(r.items.find((i) => i.name === "Participation impression").unusable);
    const saved = await maha.call("PUT", `${path(code)}/moodle`, { moodleCourseId: inMoodle.id, moodleCourseName: inMoodle.shortName, items: r.items.filter((i) => i.suggested).map((i) => ({ moodleItemId: i.id, name: i.name, itemId: i.suggested })) });
    assert.equal(saved.status, 200);
    return `${r.items.length} items, ${r.students} students`;
  });
  let p;
  await step(`${code}: the preview shows exactly the marks that differ, and saves nothing`, async () => {
    const before = (await maha.call("GET", "/api/state")).body.state.accounts;
    p = (await maha.call("POST", `${path(code)}/moodle/preview`)).body;
    assert.deepEqual(new Map(p.changes.map((c) => [`${c.studentId} ${c.itemId}`, c.to]).sort()), new Map([...expected(code)].sort()));
    assert.deepEqual((await maha.call("GET", "/api/state")).body.state.accounts, before);
    return `${p.changes.length} would change, ${p.unchanged} are equal`;
  });
  await step(`${code}: confirmed changes are saved and recorded as coming from Moodle`, async () => {
    const r = (await maha.call("POST", `/api/pending/${p.id}/confirm`)).body;
    assert.equal(r.changed, p.changes.length);
    total += r.changed;
    for (const c of p.changes) assert.equal(r.state.accounts.find((a) => a.id === c.studentId).enrollments[code].marks[c.itemId], c.to);
    assert.ok(r.state.audit.slice(-r.changed).every((e) => e.note.startsWith("from Moodle: ") && e.course === code));
  });
  await step(`${code}: a second update finds nothing to change`, async () => {
    const again = (await maha.call("POST", `${path(code)}/moodle/preview`)).body;
    assert.deepEqual([again.changes.length, again.id], [0, null]);
  });
  if (code === "COMP 341") {
    await step("a hidden mark is not imported; a stranger, a missing student and a missing ID number are named", () => {
      assert.equal(p.hidden, 1);
      assert.ok(p.notes.some((n) => n.person === "Visiting Student"));
      assert.ok(p.notes.some((n) => /by email/.test(n.text)));
      assert.deepEqual(p.absent.map((a) => a.id), [plan.special.missingFromMoodle]);
    });
  }
}
await step("Moodle's own message is shown when the account may not see the marks", async () => {
  const T = await startServer({ database: "spgp_test_live2", moodle: { url: site.url, token: site.weakToken, timeoutMs: 30000 } });
  const c = T.client();
  await c.signIn("maha", "instructor123");
  const r = await c.call("GET", `${path("COMP 341")}/moodle/items/${site.courses[plan.courses[0].shortname]}`);
  await T.db.query("DROP DATABASE spgp_test_live2");
  await T.stop();
  assert.deepEqual([r.status, r.body.moodle], [502, "permission"]);
});
await step("a wrong token is refused by the real site and explained", async () => {
  const T = await startServer({ database: "spgp_test_live2", moodle: { url: site.url, token: "0".repeat(32), timeoutMs: 30000 } });
  const c = T.client();
  await c.signIn("maha", "instructor123");
  const r = await c.call("GET", `${path("COMP 341")}/moodle`);
  await T.db.query("DROP DATABASE spgp_test_live2");
  await T.stop();
  assert.deepEqual([r.status, r.body.moodle], [502, "token"]);
});
await S.db.query("DROP DATABASE spgp_test_live");
await S.stop();
const students = new Set(plan.courses.flatMap((c) => c.students)).size;
console.log(`\n${passed} checks passed against Moodle ${site.release}: ${plan.courses.length} courses, ${students} students, ${total} marks updated`);
