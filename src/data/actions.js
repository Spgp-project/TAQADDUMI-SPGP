// ---------------------------------------------------------------------------
// What happens when somebody changes marks, attendance, a grading scheme, thresholds or an
// enrollment. Pure functions: they take the present data and return the new data and the entries
// for the change history, and touch nothing else.
//
// The same functions run in two places, so the rules cannot drift apart:
//   - on the server (server/store.js), which then writes the result to MySQL;
//   - in the page (src/data/localStore.js) when it runs without the server, on the demo accounts.
// ---------------------------------------------------------------------------
import { auditEntry } from "./audit.js";
import { diffItems, describeSchemeChange, describeThresholdChange } from "./grades.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const inRange = (v) => isNum(v) && v >= 0 && v <= 100;

/**
 * Marks and attendance of one course.
 * changes: [{ studentId, kind: "mark" | "attendance", itemId?, to, type?, note? }]
 *   to: percentage of the item (0-100) or null = not assessed; attendance 0-100
 * Returns { accounts, entries, rejected } - rejected lists the changes that could not be applied and why.
 */
export function gradeChanges({ accounts, courseConfigs }, { actor, course, changes, reason = "" }) {
  const items = courseConfigs[course]?.items || [];
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const entries = [];
  const rejected = [];
  const wanted = new Map();
  for (const c of changes) {
    const student = accounts.find((a) => a.id === c.studentId);
    const problem = !student?.enrollments?.[course] ? "student not enrolled in the course"
      : c.kind === "attendance" ? (inRange(c.to) ? null : "attendance must be between 0 and 100")
      : c.kind !== "mark" ? "unknown kind of change"
      : !byId[c.itemId] ? "the course has no such grade item"
      : c.to === null || inRange(c.to) ? null : "the mark must be between 0 and the maximum";
    if (problem) { rejected.push({ ...c, problem }); continue; }
    if (!wanted.has(c.studentId)) wanted.set(c.studentId, []);
    wanted.get(c.studentId).push(c);
  }
  const next = accounts.map((a) => {
    const mine = wanted.get(a.id);
    if (!mine) return a;
    const e = a.enrollments[course];
    let attendance = e.attendance;
    const marks = { ...(e.marks || {}) };
    for (const c of mine) {
      if (c.kind === "attendance") {
        if (attendance === c.to) continue;
        entries.push(auditEntry({ actor, course, type: "attendance", studentId: a.id, studentName: a.name, from: attendance, to: c.to, reason, note: c.note }));
        attendance = c.to;
      } else {
        const from = marks[c.itemId] ?? null;
        if (from === c.to) continue;
        const it = byId[c.itemId];
        entries.push(auditEntry({ actor, course, type: c.type === "bulk" ? "bulk" : "mark", studentId: a.id, studentName: a.name, itemId: c.itemId, itemName: it.name, max: it.max, from, to: c.to, reason, note: c.note }));
        marks[c.itemId] = c.to;
      }
    }
    return { ...a, enrollments: { ...a.enrollments, [course]: { ...e, attendance, marks } } };
  });
  return { accounts: next, entries, rejected };
}

/** Replace a course's grade items. Marks of removed items are deleted, each one with an entry. */
export function schemeChange({ accounts, courseConfigs }, { actor, course, items, reason = "" }) {
  const before = courseConfigs[course];
  const diff = diffItems(before.items, items);
  if (!diff.changed) return { accounts, courseConfigs, entries: [], diff };
  const entries = [];
  let nextAccounts = accounts;
  if (diff.removed.length) {
    nextAccounts = accounts.map((a) => {
      const e = a.enrollments?.[course];
      if (!e) return a;
      const marks = { ...(e.marks || {}) };
      for (const it of diff.removed) {
        const from = marks[it.id];
        if (from !== null && from !== undefined) entries.push(auditEntry({ actor, course, type: "mark", studentId: a.id, studentName: a.name, itemId: it.id, itemName: it.name, max: it.max, from, to: null, reason, note: "item removed from the grading scheme" }));
        delete marks[it.id];
      }
      return { ...a, enrollments: { ...a.enrollments, [course]: { ...e, marks } } };
    });
  }
  entries.unshift(auditEntry({ actor, course, type: "scheme", reason, note: describeSchemeChange(diff, items, entries.length) }));
  return { accounts: nextAccounts, courseConfigs: { ...courseConfigs, [course]: { ...before, items } }, entries, diff };
}

export function thresholdChange({ courseConfigs }, { actor, course, thresholds }) {
  const before = courseConfigs[course];
  return {
    courseConfigs: { ...courseConfigs, [course]: { ...before, thresholds } },
    entries: [auditEntry({ actor, course, type: "thresholds", note: describeThresholdChange(before.thresholds, thresholds) })],
  };
}

/** A new enrollment starts with full attendance and no marks. */
export const emptyEnrollment = (items) => ({ attendance: 100, marks: Object.fromEntries(items.map((i) => [i.id, null])) });

export function enrollStudent({ accounts, courseConfigs }, { actor, studentId, course }) {
  const items = courseConfigs[course]?.items || [];
  const s = accounts.find((a) => a.id === studentId);
  return {
    accounts: accounts.map((a) => (a.id === studentId ? { ...a, enrollments: { ...(a.enrollments || {}), [course]: emptyEnrollment(items) } } : a)),
    entries: [auditEntry({ actor, course, type: "enrollment-add", studentId, studentName: s?.name, note: `Enrolled in ${course}` })],
  };
}

export function unenrollStudent({ accounts, courseConfigs }, { actor, studentId, course }) {
  const s = accounts.find((a) => a.id === studentId);
  const e = s?.enrollments?.[course];
  const items = courseConfigs[course]?.items || [];
  const kept = e ? items.filter((i) => e.marks?.[i.id] !== null && e.marks?.[i.id] !== undefined).map((i) => `${i.name} ${Math.round(e.marks[i.id] * i.max) / 100}/${i.max}`) : [];
  return {
    accounts: accounts.map((a) => {
      if (a.id !== studentId) return a;
      const en = { ...(a.enrollments || {}) };
      delete en[course];
      return { ...a, enrollments: en };
    }),
    entries: [auditEntry({ actor, course, type: "enrollment-remove", studentId, studentName: s?.name, note: `Removed from ${course}${e ? ` (attendance ${e.attendance}%${kept.length ? `; marks deleted: ${kept.join(", ")}` : ""})` : ""}` })],
  };
}

/** Fields of an account that the registrar may change; anything else in a request is ignored. */
export const ACCOUNT_FIELDS = ["name", "username", "email", "program", "active", "password", "teaching"];
export const pickAccountFields = (patch) => Object.fromEntries(ACCOUNT_FIELDS.filter((k) => patch?.[k] !== undefined).map((k) => [k, patch[k]]));
