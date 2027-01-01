// ---------------------------------------------------------------------------
// Attendance from the university portal: a CSV file with one line per student and course.
//
//     University ID,Course code,Absence percentage
//     4410123,COMP 341,22
//     4410087,COMP 470,3.5%
//
// The first line names the columns, in any order; other columns are ignored. Every line is checked on
// its own: a line with an unknown student or course, or a value outside 0 to 100, is listed with the
// reason, and the good lines can still be saved. Nothing is saved here. Pure functions, used by the
// server and, without a server, by the page.
// ---------------------------------------------------------------------------
import { COURSE_BY_CODE } from "./courses.js";

export const MAX_LINES = 20000;

const clean = (s) => String(s ?? "").replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim(); // Arabic exports can hold invisible direction marks
const key = (s) => clean(s).toLowerCase().replace(/[%().:_/-]/g, " ").replace(/\s+/g, " ").trim();

const HEADERS = {
  id: ["university id", "student id", "student number", "student no", "id", "id number", "الرقم الجامعي", "رقم الطالب"],
  course: ["course code", "course", "course no", "course number", "رمز المقرر", "رقم المقرر", "المقرر"],
  absence: ["absence percentage", "absence", "absence percent", "absent", "absence rate", "نسبة الغياب", "الغياب"],
};
export const EXAMPLE = "University ID,Course code,Absence percentage\n4410123,COMP 341,22\n4410087,COMP 470,3.5\n";

/** Split CSV text into rows of cells; quotes, doubled quotes and line breaks inside quotes are allowed. */
export function splitCsv(text, separator) {
  const rows = [];
  let row = [], cell = "", quoted = false, line = 1, rowLine = 1;
  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (row.some((c) => clean(c) !== "")) rows.push({ line: rowLine, cells: row.map(clean) }); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else { if (ch === "\n") line++; cell += ch; }
    } else if (ch === '"' && cell.trim() === "") { quoted = true; cell = ""; }
    else if (ch === separator) endCell();
    else if (ch === "\n") { endRow(); line++; rowLine = line; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell !== "" || row.length) endRow();
  return rows;
}

const digits = (s) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/٫/g, ".").replace(/٪/g, "%");

/** "22", "22%", "22.5", "22,5" -> number, or null. */
export function parsePercent(s) {
  const t = digits(clean(s)).replace(/\s*%$/, "").replace(",", ".");
  return /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** "comp341", "COMP-341", "COMP 341" -> "COMP 341" when the catalogue has it, else null. */
export function findCourse(s) {
  const m = /^([a-z]+)[\s_-]*(\d+)$/i.exec(digits(clean(s)));
  const code = m ? `${m[1].toUpperCase()} ${m[2]}` : "";
  return COURSE_BY_CODE[code] ? code : null;
}

/**
 * Check a whole file.
 *   accounts         SPGP accounts (students with their enrollments)
 *   allowedCourses   null = all; otherwise only these (an instructor's own courses)
 * Returns { error } when the file as a whole cannot be read, else
 *   { lines, changes: [{ line, studentId, studentName, course, kind: "attendance", from, to, absence }], unchanged, rejected: [{ line, text, reason }] }
 */
export function checkAttendanceFile(text, { accounts, allowedCourses = null }) {
  const body = String(text ?? "").replace(/^\ufeff/, "");
  if (!clean(body)) return { error: "The file is empty." };
  const first = body.slice(0, body.search(/\r?\n|$/));
  const separator = [",", ";", "\t"].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = splitCsv(body, separator);
  if (rows.length - 1 > MAX_LINES) return { error: `The file has ${rows.length - 1} lines; at most ${MAX_LINES} can be read at once.` };
  const head = rows[0].cells.map(key);
  const col = Object.fromEntries(Object.entries(HEADERS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
  const names = { id: "University ID", course: "Course code", absence: "Absence percentage" };
  const missing = Object.keys(names).filter((k) => col[k] < 0).map((k) => `"${names[k]}"`);
  if (missing.length) return { error: `The first line must name the columns "University ID", "Course code" and "Absence percentage". Not found: ${missing.join(", ")}. The first line of this file is: ${clean(first).slice(0, 120)}` };
  if (rows.length === 1) return { error: "The file has a first line but no students." };

  const students = new Map(accounts.filter((a) => a.role === "student").map((a) => [a.id.toLowerCase(), a]));
  const rejected = [];
  const good = [];
  const seen = new Map(); // "id|course" -> first line with this pair
  for (const { line, cells } of rows.slice(1)) {
    const shown = cells.join(separator === "\t" ? " " : separator).slice(0, 120);
    const reject = (reason) => rejected.push({ line, text: shown, reason });
    const id = digits(cells[col.id] || "");
    const student = students.get(id.toLowerCase());
    const course = findCourse(cells[col.course]);
    const absence = parsePercent(cells[col.absence]);
    if (!id) { reject("the university ID is missing"); continue; }
    if (!course) { reject(cells[col.course] ? `the course "${cells[col.course]}" is not in the catalogue` : "the course code is missing"); continue; }
    if (allowedCourses && !allowedCourses.includes(course)) { reject(`${course} is not one of your courses`); continue; }
    if (!student) { reject(`no student${allowedCourses ? " of your courses" : ""} has the ID ${id}`); continue; }
    if (!student.enrollments?.[course]) { reject(`${student.name} is not enrolled in ${course}`); continue; }
    if (absence === null) { reject(cells[col.absence] ? `"${cells[col.absence]}" is not a number` : "the absence percentage is missing"); continue; }
    if (absence < 0 || absence > 100) { reject(`${absence} is outside 0 to 100%`); continue; }
    const pair = `${student.id}|${course}`;
    const before = seen.get(pair);
    if (before) {
      if (before.absence === absence) { reject(`repeats line ${before.line}`); continue; }
      // Two different values: nobody can tell which one is right, so neither is used.
      reject(`gives another value than line ${before.line} for the same student and course`);
      if (!before.conflict) {
        before.conflict = true;
        rejected.push({ line: before.line, text: before.shown, reason: `gives another value than line ${line} for the same student and course` });
      }
      continue;
    }
    const entry = { line, shown, absence, student, course, conflict: false };
    seen.set(pair, entry);
    good.push(entry);
  }
  const changes = [];
  let unchanged = 0;
  for (const g of good) {
    if (g.conflict) continue;
    const from = g.student.enrollments[g.course].attendance;
    const to = Math.round((100 - g.absence) * 100) / 100;
    if (Math.abs(from - to) < 0.005) { unchanged++; continue; }
    changes.push({ line: g.line, studentId: g.student.id, studentName: g.student.name, course: g.course, kind: "attendance", from, to, absence: g.absence });
  }
  rejected.sort((a, b) => a.line - b.line);
  return { lines: rows.length - 1, changes, unchanged, rejected };
}

/** Group the changes of a file by course, in the form that the store and the page's own data need. */
export function batchesByCourse(changes, note) {
  const by = new Map();
  for (const { studentId, kind, itemId, to, course } of changes) {
    if (!by.has(course)) by.set(course, []);
    by.get(course).push({ studentId, kind, itemId, to, note });
  }
  return [...by].map(([course, list]) => ({ course, changes: list }));
}
