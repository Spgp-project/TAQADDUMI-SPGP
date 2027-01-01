// ---------------------------------------------------------------------------
// Reading and writing SPGP's data in MySQL.
//
// The rules for a change (what is valid, what goes into the change history) are in
// src/data/actions.js, which the page uses too. This file loads the rows that a change touches, lets
// those functions decide, and writes the result in one transaction: everything or nothing.
// ---------------------------------------------------------------------------
import { COURSES, COURSE_BY_CODE } from "../src/data/courses.js";
import { DEFAULT_THRESHOLDS, initialCourseConfigs } from "../src/data/grades.js";
import { seedAccounts } from "../src/data/accounts.js";
import { MAX_AUDIT } from "../src/data/audit.js";
import { gradeChanges, schemeChange, thresholdChange, enrollStudent, unenrollStudent } from "../src/data/actions.js";
import { hashPassword } from "./auth.js";

const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) m.has(r[key]) ? m.get(r[key]).push(r) : m.set(r[key], [r]);
  return m;
};

// ---------- reading ----------

/** Grading schemes and thresholds: { code: { items, thresholds } }. */
export async function readConfigs(q, courses = null) {
  if (courses && !courses.length) return {};
  const where = courses ? " WHERE course IN (?)" : "";
  const args = courses ? [courses] : [];
  const items = groupBy(await q.query(`SELECT course, item_id AS id, name, kind, max FROM grade_items${where} ORDER BY course, position`, args), "course");
  const limits = groupBy(await q.query(`SELECT course, name, value FROM thresholds${where}`, args), "course");
  const out = {};
  for (const [course, list] of items) {
    out[course] = {
      items: list.map(({ id, name, kind, max }) => ({ id, name, kind, max })),
      thresholds: { ...DEFAULT_THRESHOLDS, ...Object.fromEntries((limits.get(course) || []).map((r) => [r.name, r.value])) },
    };
  }
  return out;
}

/**
 * Accounts in the shape the page uses (see src/data/accounts.js), without password hashes.
 * scope: {}                     everything (registrar)
 *        { ids: [...] }         these accounts with all their courses (a student)
 *        { courses: [...] }     the students of these courses, with only these courses (an instructor)
 */
export async function readAccounts(q, configs, scope = {}) {
  let ids = scope.ids || null;
  if (scope.courses) ids = scope.courses.length ? (await q.query("SELECT DISTINCT student_id FROM enrollments WHERE course IN (?)", [scope.courses])).map((r) => r.student_id) : [];
  if (ids && !ids.length) return [];
  const byId = ids ? " WHERE id IN (?)" : "";
  const byStudent = [ids ? "student_id IN (?)" : null, scope.courses ? "course IN (?)" : null].filter(Boolean);
  const where = byStudent.length ? ` WHERE ${byStudent.join(" AND ")}` : "";
  const args = [...(ids ? [ids] : []), ...(scope.courses ? [scope.courses] : [])];
  const people = await q.query(`SELECT id, username, email, name, role, active, program, level FROM accounts${byId} ORDER BY position, id`, ids ? [ids] : []);
  const enrollments = groupBy(await q.query(`SELECT student_id, course, attendance FROM enrollments${where} ORDER BY position`, args), "student_id");
  const marks = groupBy(await q.query(`SELECT student_id, course, item_id, percent FROM marks${where}`, args), "student_id");
  // An instructor needs only the prerequisites of the courses taught, not the whole transcript.
  const prereqs = scope.courses ? [...new Set(scope.courses.flatMap((c) => COURSE_BY_CODE[c]?.prereqs || []))] : null;
  const transcript = prereqs && !prereqs.length ? new Map()
    : groupBy(await q.query(`SELECT student_id, course, mark FROM transcript${ids || prereqs ? ` WHERE ${[ids ? "student_id IN (?)" : null, prereqs ? "course IN (?)" : null].filter(Boolean).join(" AND ")}` : ""} ORDER BY course`, [...(ids ? [ids] : []), ...(prereqs ? [prereqs] : [])]), "student_id");
  const other = groupBy(await q.query(`SELECT student_id, course FROM other_courses${ids ? " WHERE student_id IN (?)" : ""} ORDER BY course`, ids ? [ids] : []), "student_id");
  const teaching = groupBy(await q.query(`SELECT instructor_id, course FROM teaching${ids ? " WHERE instructor_id IN (?)" : ""} ORDER BY position`, ids ? [ids] : []), "instructor_id");

  return people.map(({ active, program, level, ...p }) => {
    const a = { ...p, active: Boolean(active) };
    if (p.role === "instructor") return { ...a, teaching: (teaching.get(p.id) || []).map((r) => r.course) };
    if (p.role !== "student") return a;
    const given = groupBy(marks.get(p.id) || [], "course");
    return {
      ...a,
      level,
      program: program || "",
      enrollments: Object.fromEntries((enrollments.get(p.id) || []).map((e) => {
        const values = Object.fromEntries((given.get(e.course) || []).map((m) => [m.item_id, m.percent]));
        return [e.course, { attendance: e.attendance, marks: Object.fromEntries((configs[e.course]?.items || []).map((i) => [i.id, values[i.id] ?? null])) }];
      })),
      transcript: Object.fromEntries((transcript.get(p.id) || []).map((r) => [r.course, r.mark])),
      unassessed: scope.courses ? [] : (other.get(p.id) || []).map((r) => r.course),
    };
  });
}

export async function readAccount(q, id) {
  const [a] = await q.query("SELECT id, username, email, name, role, active, program, level FROM accounts WHERE id = ?", [id]);
  if (!a) return null;
  const user = { ...a, active: Boolean(a.active), program: a.program || undefined };
  if (a.role === "instructor") user.teaching = (await q.query("SELECT course FROM teaching WHERE instructor_id = ? ORDER BY position", [id])).map((r) => r.course);
  return user;
}

const toEntry = (r) => ({
  t: r.t.toISOString(), actorId: r.actor_id, actorName: r.actor_name, actorRole: r.actor_role, course: r.course, type: r.type,
  studentId: r.student_id, studentName: r.student_name, itemId: r.item_id, itemName: r.item_name, max: r.max, from: r.from_value, to: r.to_value, reason: r.reason, note: r.note,
});

/** Change history, oldest first, as in the page. */
export async function readHistory(q, courses = null) {
  if (courses && !courses.length) return [];
  const rows = await q.query(`SELECT * FROM changes${courses ? " WHERE course IN (?)" : ""} ORDER BY id DESC LIMIT ${MAX_AUDIT}`, courses ? [courses] : []);
  return rows.reverse().map(toEntry);
}

/** Everything the signed-in person may see, and nothing else. */
export async function readState(db, user) {
  if (user.role === "student") {
    const courses = (await db.query("SELECT course FROM enrollments WHERE student_id = ?", [user.id])).map((r) => r.course);
    const courseConfigs = await readConfigs(db, courses);
    return { user, accounts: await readAccounts(db, courseConfigs, { ids: [user.id] }), courseConfigs, audit: [] };
  }
  if (user.role === "instructor") {
    const courseConfigs = await readConfigs(db, user.teaching);
    return { user, accounts: [user, ...(await readAccounts(db, courseConfigs, { courses: user.teaching }))], courseConfigs, audit: await readHistory(db, user.teaching) };
  }
  const courseConfigs = await readConfigs(db);
  return { user, accounts: await readAccounts(db, courseConfigs), courseConfigs, audit: await readHistory(db) };
}

// ---------- writing ----------

async function saveHistory(q, entries) {
  if (!entries.length) return;
  await q.query("INSERT INTO changes (t, actor_id, actor_name, actor_role, course, type, student_id, student_name, item_id, item_name, max, from_value, to_value, reason, note) VALUES ?", [
    entries.map((e) => [new Date(e.t), e.actorId, e.actorName, e.actorRole, e.course, e.type, e.studentId, e.studentName, e.itemId, e.itemName, e.max, e.from, e.to, e.reason, e.note]),
  ]);
}

/** One course with its students, locked until the transaction ends, so that two people cannot overwrite each other unseen. */
async function lockCourse(q, course) {
  await q.query("SELECT item_id FROM grade_items WHERE course = ? FOR UPDATE", [course]);
  await q.query("SELECT student_id FROM enrollments WHERE course = ? FOR UPDATE", [course]);
  const courseConfigs = await readConfigs(q, [course]);
  return { courseConfigs, accounts: await readAccounts(q, courseConfigs, { courses: [course] }) };
}

const saveMark = (q, studentId, course, itemId, percent) =>
  percent === null
    ? q.query("DELETE FROM marks WHERE student_id = ? AND course = ? AND item_id = ?", [studentId, course, itemId])
    : q.query("REPLACE INTO marks (student_id, course, item_id, percent) VALUES (?, ?, ?, ?)", [studentId, course, itemId, percent]);

/** Marks and attendance of one or more courses, saved together. batches: [{ course, changes }] */
export async function saveGradeChanges(db, { actor, batches, reason }) {
  return db.tx(async (q) => {
    const entries = [];
    const rejected = [];
    for (const { course, changes } of batches.slice().sort((a, b) => a.course.localeCompare(b.course))) {
      const r = gradeChanges(await lockCourse(q, course), { actor, course, changes, reason });
      rejected.push(...r.rejected.map((x) => ({ ...x, course })));
      for (const e of r.entries) {
        if (e.type === "attendance") await q.query("UPDATE enrollments SET attendance = ? WHERE student_id = ? AND course = ?", [e.to, e.studentId, course]);
        else await saveMark(q, e.studentId, course, e.itemId, e.to);
      }
      entries.push(...r.entries);
    }
    await saveHistory(q, entries);
    return { entries, rejected };
  });
}

async function writeItems(q, course, items) {
  await q.query("DELETE FROM grade_items WHERE course = ?", [course]);
  await q.query("INSERT INTO grade_items (course, item_id, name, kind, max, position) VALUES ?", [items.map((i, n) => [course, i.id, i.name, i.kind, i.max, n])]);
}
async function writeThresholds(q, course, thresholds) {
  await q.query("DELETE FROM thresholds WHERE course = ?", [course]);
  await q.query("INSERT INTO thresholds (course, name, value) VALUES ?", [Object.keys(DEFAULT_THRESHOLDS).map((k) => [course, k, thresholds[k]])]);
}

export async function saveScheme(db, { actor, course, items, reason }) {
  return db.tx(async (q) => {
    const r = schemeChange(await lockCourse(q, course), { actor, course, items, reason });
    if (!r.entries.length) return r;
    await writeItems(q, course, items);
    for (const it of r.diff.removed) {
      await q.query("DELETE FROM marks WHERE course = ? AND item_id = ?", [course, it.id]);
      await q.query("DELETE FROM moodle_items WHERE course = ? AND item_id = ?", [course, it.id]); // its Moodle items have nowhere to go now
    }
    await saveHistory(q, r.entries);
    return r;
  });
}

export async function saveThresholds(db, { actor, course, thresholds }) {
  return db.tx(async (q) => {
    const r = thresholdChange(await lockCourse(q, course), { actor, course, thresholds });
    await writeThresholds(q, course, thresholds);
    await saveHistory(q, r.entries);
    return r;
  });
}

const nextPosition = async (q, table, column, id) => (await q.query(`SELECT COALESCE(MAX(position), -1) + 1 AS n FROM ${table} WHERE ${column} = ?`, [id]))[0].n;

export async function enroll(db, { actor, studentId, course }) {
  return db.tx(async (q) => {
    const courseConfigs = await readConfigs(q, [course]);
    const accounts = await readAccounts(q, courseConfigs, { ids: [studentId] });
    if (!accounts.length || accounts[0].role !== "student") return { error: "There is no student with this ID." };
    if (accounts[0].enrollments[course]) return { error: `${accounts[0].name} is already enrolled in ${course}.` };
    const r = enrollStudent({ accounts, courseConfigs }, { actor, studentId, course });
    await q.query("INSERT INTO enrollments (student_id, course, attendance, position) VALUES (?, ?, ?, ?)", [studentId, course, r.accounts[0].enrollments[course].attendance, await nextPosition(q, "enrollments", "student_id", studentId)]);
    await saveHistory(q, r.entries);
    return r;
  });
}

export async function unenroll(db, { actor, studentId, course }) {
  return db.tx(async (q) => {
    const courseConfigs = await readConfigs(q, [course]);
    const accounts = await readAccounts(q, courseConfigs, { ids: [studentId] });
    if (!accounts[0]?.enrollments?.[course]) return { error: "This student is not enrolled in the course." };
    const r = unenrollStudent({ accounts, courseConfigs }, { actor, studentId, course });
    await q.query("DELETE FROM enrollments WHERE student_id = ? AND course = ?", [studentId, course]); // the marks go with it
    await saveHistory(q, r.entries);
    return r;
  });
}

/** Names, usernames and emails of everybody: what is needed to check that a new one is free. */
export const readDirectory = (q) => q.query("SELECT id, username, email, name, role FROM accounts");

async function writeTeaching(q, id, courses) {
  await q.query("DELETE FROM teaching WHERE instructor_id = ?", [id]);
  if (courses.length) await q.query("INSERT INTO teaching (instructor_id, course, position) VALUES ?", [courses.map((c, n) => [id, c, n])]);
}

export async function createAccount(db, u) {
  const hash = await hashPassword(u.password);
  await db.tx(async (q) => {
    const [{ n }] = await q.query("SELECT COALESCE(MAX(position), -1) + 1 AS n FROM accounts");
    await q.query("INSERT INTO accounts (id, username, email, name, role, password_hash, active, program, level, position) VALUES (?, ?, ?, ?, ?, ?, TRUE, ?, ?, ?)", [u.id, u.username, u.email, u.name, u.role, hash, u.role === "student" ? u.program || "" : null, Number(/level (\d)/.exec(u.program || "")?.[1]) || null, n]);
  });
}

export async function updateAccount(db, id, patch) {
  const columns = { name: patch.name, username: patch.username, email: patch.email, program: patch.program, active: patch.active };
  if (patch.password !== undefined) columns.password_hash = await hashPassword(patch.password);
  const set = Object.entries(columns).filter(([, v]) => v !== undefined);
  await db.tx(async (q) => {
    if (set.length) await q.query(`UPDATE accounts SET ${set.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`, [...set.map(([, v]) => v), id]);
    if (patch.teaching) await writeTeaching(q, id, patch.teaching);
  });
}

// ---------- the demonstration data ----------

export async function writeCourses(q) {
  const known = new Set((await q.query("SELECT code FROM courses")).map((r) => r.code));
  for (const c of COURSES) {
    const values = [c.name, c.level, c.credits, c.elective, c.assessed, c.prereqs.join(",")];
    if (known.has(c.code)) await q.query("UPDATE courses SET name = ?, level = ?, credits = ?, elective = ?, assessed = ?, prereqs = ? WHERE code = ?", [...values, c.code]);
    else await q.query("INSERT INTO courses (name, level, credits, elective, assessed, prereqs, code) VALUES (?, ?, ?, ?, ?, ?, ?)", [...values, c.code]);
  }
  return COURSES.length;
}

export async function writeDefaultConfigs(q) {
  for (const [course, cfg] of Object.entries(initialCourseConfigs())) {
    await writeItems(q, course, cfg.items);
    await writeThresholds(q, course, cfg.thresholds);
  }
}

/** Put the demonstration accounts of src/data/accounts.js into the database (replaces all accounts). */
export async function writeDemoAccounts(q) {
  const accounts = seedAccounts();
  const hashes = await Promise.all(accounts.map((a) => hashPassword(a.password)));
  await q.query("DELETE FROM accounts"); // teaching, enrollments, marks and transcripts go with them
  await q.query("INSERT INTO accounts (id, username, email, name, role, password_hash, active, program, level, position) VALUES ?", [
    accounts.map((a, n) => [a.id, a.username, a.email, a.name, a.role, hashes[n], a.active, a.program ?? null, a.level ?? null, n]),
  ]);
  for (const a of accounts) if (a.teaching?.length) await writeTeaching(q, a.id, a.teaching);
  const students = accounts.filter((a) => a.role === "student");
  const enrollments = students.flatMap((s) => Object.entries(s.enrollments).map(([course, e], n) => [s.id, course, e.attendance, n]));
  const marks = students.flatMap((s) => Object.entries(s.enrollments).flatMap(([course, e]) => Object.entries(e.marks).filter(([, v]) => v !== null).map(([item, v]) => [s.id, course, item, v])));
  const transcript = students.flatMap((s) => Object.entries(s.transcript).map(([course, mark]) => [s.id, course, mark]));
  const other = students.flatMap((s) => s.unassessed.map((course) => [s.id, course]));
  await q.query("INSERT INTO enrollments (student_id, course, attendance, position) VALUES ?", [enrollments]);
  await q.query("INSERT INTO marks (student_id, course, item_id, percent) VALUES ?", [marks]);
  await q.query("INSERT INTO transcript (student_id, course, mark) VALUES ?", [transcript]);
  await q.query("INSERT INTO other_courses (student_id, course) VALUES ?", [other]);
  return { accounts: accounts.length, students: students.length, enrollments: enrollments.length, marks: marks.length };
}

/** what: "accounts" = accounts and marks back to the start; "all" = also the grading schemes, the change history and the Moodle links. */
export async function resetDemo(db, what) {
  return db.tx(async (q) => {
    if (what === "all") {
      await q.query("DELETE FROM moodle_links");
      await q.query("DELETE FROM changes");
      await writeDefaultConfigs(q);
    }
    const counts = await writeDemoAccounts(q);
    if (what !== "all") {
      // Marks whose grade item no longer exists in the course's present scheme would be invisible leftovers.
      await q.query("DELETE m FROM marks m LEFT JOIN grade_items g ON g.course = m.course AND g.item_id = m.item_id WHERE g.item_id IS NULL");
    }
    return counts;
  });
}
