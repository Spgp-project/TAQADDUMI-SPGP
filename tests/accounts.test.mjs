// Dummy account directory: seed, sign-in, validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { seedAccounts, seedInstructors, authenticate, validateNewAccount, DEMO_ACCOUNTS, semesterCourses, GENERATED_PER_LEVEL } from "../src/data/accounts.js";
import { COURSE_BY_CODE, prerequisiteGrades } from "../src/data/courses.js";
import { defaultCourseConfig } from "../src/data/grades.js";

const accounts = seedAccounts();
const students = accounts.filter((a) => a.role === "student");

test("seed: 1 registrar, 4 instructors, 49 students (4 named + 15 per level for levels 5-7)", () => {
  assert.equal(accounts.filter((a) => a.role === "admin").length, 1);
  assert.equal(accounts.filter((a) => a.role === "instructor").length, 4);
  assert.equal(students.length, 4 + 3 * GENERATED_PER_LEVEL);
  assert.equal(new Set(accounts.map((a) => a.id)).size, accounts.length, "IDs are unique");
  assert.equal(new Set(accounts.map((a) => a.username)).size, accounts.length, "usernames are unique");
});

test("the seed is deterministic (same data on every device)", () => {
  assert.equal(JSON.stringify(seedAccounts()), JSON.stringify(accounts));
});

test("every enrollment uses its course's default grade items, week 9: midterm marked, final not yet", () => {
  let n = 0;
  for (const s of students) {
    for (const [code, e] of Object.entries(s.enrollments)) {
      n++;
      assert.ok(COURSE_BY_CODE[code]?.assessed, `${s.username} ${code}`);
      assert.deepEqual(Object.keys(e.marks), defaultCourseConfig(code).items.map((i) => i.id));
      assert.equal(e.marks.final, null);
      assert.ok(typeof e.marks.midterm === "number");
      assert.ok(e.attendance >= 0 && e.attendance <= 100);
    }
  }
  assert.equal(n, 276);
});

test("seed marks are quarter marks, as an instructor would enter them", () => {
  for (const s of students) for (const [code, e] of Object.entries(s.enrollments)) for (const it of defaultCourseConfig(code).items) {
    const pct = e.marks[it.id];
    if (pct === null) continue;
    const raw = (pct * it.max) / 100;
    assert.ok(Math.abs(raw * 4 - Math.round(raw * 4)) < 0.01, `${s.username} ${code}: ${raw} / ${it.max}`);
  }
});

test("transcripts hold a passing grade for every prerequisite of the current courses", () => {
  for (const s of students) for (const code of Object.keys(s.enrollments)) for (const p of prerequisiteGrades(code, s.transcript)) {
    assert.ok(p.grade >= 60 && p.grade <= 100, `${s.username} ${code} needs ${p.code}`);
  }
  assert.equal(students.find((s) => s.username === "abdulaziz").transcript["COMP 211"], 63);
});

test("unassessed courses (training, graduation project) are listed but not enrolled", () => {
  const l7 = students.find((s) => s.username === "sara");
  assert.deepEqual(l7.unassessed, ["COMP 492", "COMP 496"]);
  assert.ok(!("COMP 492" in l7.enrollments));
  assert.ok(semesterCourses(1).includes("ARAB 101"));
});

test("every course an instructor teaches has a class", () => {
  for (const i of seedInstructors) for (const code of i.teaching) {
    const n = students.filter((s) => s.enrollments[code]).length;
    assert.ok(n >= 16, `${code} has ${n}`);
  }
});

test("sign-in by university ID, username or email (case-insensitive); the password never leaves", () => {
  for (const id of ["4410123", "abdulaziz", "ABDULAZIZ@um.edu.sa"]) {
    const r = authenticate(accounts, id, "student123");
    assert.equal(r.user?.username, "abdulaziz");
    assert.equal(r.user.password, undefined);
  }
  assert.equal(authenticate(accounts, "abdulaziz", "nope").reason, "wrong-password");
  assert.equal(authenticate(accounts, "ghost", "student123").reason, "unknown-user");
  const off = accounts.map((a) => (a.username === "omar" ? { ...a, active: false } : a));
  assert.equal(authenticate(off, "omar", "student123").reason, "deactivated");
  for (const d of DEMO_ACCOUNTS) assert.equal(authenticate(accounts, d.email, d.password).user?.id, d.id, d.username);
});

test("new accounts are validated", () => {
  const ok = { role: "student", id: "4410999", username: "newbie", email: "newbie@um.edu.sa", name: "New Student", password: "password1" };
  assert.equal(validateNewAccount(accounts, ok), null);
  assert.match(validateNewAccount(accounts, { ...ok, id: "4410123" }), /ID already exists/);
  assert.match(validateNewAccount(accounts, { ...ok, username: "Sara" }), /username already exists/);
  assert.match(validateNewAccount(accounts, { ...ok, email: "bad" }), /Email/);
  assert.match(validateNewAccount(accounts, { ...ok, password: "short" }), /8 characters/);
  assert.match(validateNewAccount(accounts, { ...ok, role: "dean" }), /Role/);
});
