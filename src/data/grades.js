// ---------------------------------------------------------------------------
// Grading model: what a course is marked out of, and how instructors change it.
//
// A course's grading scheme is a list of grade items that add up to 100 marks:
//   { id, name, kind, max }
// Defaults (project director and department, Dec 2026): midterm out of 20 for
// every course; final exam out of 40 for most courses and 30 for PHYS 102,
// COMP 470 and COMP 444 (FINAL_30); ENTR 101 has a final project out of 40 and
// no final exam (FINAL_PROJECT_40). See courses.js.
// The rest is coursework: quizzes / assignments / activity. Instructors can
// change every item: rename it, change its maximum (e.g. quizzes 10, 15 or 20),
// add new items (Quiz 2, Project, Lab ...) or remove items, as long as the
// total stays 100.
//
// Storage: a student's mark for an item is kept as a PERCENTAGE of that item
// (0-100, null = not assessed yet). The gradebook shows and edits RAW marks
// (e.g. 14 / 20). Keeping percentages means that when an instructor changes an
// item's maximum, marks already entered keep their meaning (8/10 -> 12/15).
//
// `kind` tells the engine which risk rule an item belongs to (see KINDS).
// ---------------------------------------------------------------------------
import { FINAL_30, FINAL_PROJECT_40, ASSESSED_COURSES } from "./courses.js";
import { log } from "../log.js";

export const MIDTERM_MAX = 20;
export const DEFAULT_FINAL_MAX = 40;

// risk: "coursework" -> flagged when below thresholds.courseworkRisk (R4/R5)
//       "exam"       -> flagged when below thresholds.examRisk (R6)
//       null         -> counts towards the standing only
export const KINDS = {
  quiz: { label: "Quiz", plural: "Quizzes", risk: "coursework", rule: "R4" },
  assignment: { label: "Assignment", plural: "Assignments", risk: "coursework", rule: "R5" },
  project: { label: "Project", plural: "Project work", risk: "coursework", rule: "R5" },
  lab: { label: "Lab", plural: "Lab work", risk: "coursework", rule: "R5" },
  midterm: { label: "Midterm exam", plural: "Midterm exam", risk: "exam", rule: "R6" },
  final: { label: "Final exam", plural: "Final exam", risk: "exam", rule: "R6" },
  activity: { label: "Activity", plural: "Activity / participation", risk: null, rule: null },
  other: { label: "Other", plural: "Other", risk: null, rule: null },
};

export const DEFAULT_THRESHOLDS = {
  absenceDenial: 25, // % absence at which a student is denied the final (Warning/Critical cross here)
  absenceWarning: 15, // % absence where Safe and Warning cross
  high: 85, // standing anchors: Medium/High cross at `high`,
  moderate: 70, //   Low/Medium cross at `moderate`,
  low: 55, //   VeryLow/Low cross at `low`
  courseworkRisk: 60, // quiz / assignment / project / lab average below this % is a risk factor
  examRisk: 50, // midterm or final below this % is a risk factor
  prerequisiteRisk: 70, // a prerequisite passed with less than this is a risk factor
};

/** Default items for a course whose final is out of `finalMax` (40 or 30). */
export function defaultItems(finalMax = DEFAULT_FINAL_MAX) {
  const coursework = 100 - MIDTERM_MAX - finalMax; // 40 when the final is 40, 50 when it is 30
  const quiz = 10;
  const assignment = Math.ceil((coursework - quiz) / 2);
  const activity = coursework - quiz - assignment; // 40 -> 10/15/15, 50 -> 10/20/20
  return [
    { id: "quiz", name: "Quizzes", kind: "quiz", max: quiz },
    { id: "assignment", name: "Assignments", kind: "assignment", max: assignment },
    { id: "activity", name: "Activity", kind: "activity", max: activity },
    { id: "midterm", name: "Midterm exam", kind: "midterm", max: MIDTERM_MAX },
    { id: "final", name: "Final exam", kind: "final", max: finalMax },
  ];
}

/**
 * Default items for a course with a final PROJECT out of 40 instead of a final exam
 * (ENTR 101): Quizzes 10, Assignments 15, Activity 15, Midterm 20, Final project 40.
 * The project is of type "project", so it feeds the coursework rule R5 (below 60 %).
 */
export function finalProjectItems() {
  return defaultItems(DEFAULT_FINAL_MAX).map((it) => (it.id === "final" ? { id: "finalProject", name: "Final project", kind: "project", max: DEFAULT_FINAL_MAX } : it));
}

/** Which default scheme a course uses: "final-exam-40" | "final-exam-30" | "final-project-40". */
export function defaultSchemeKind(code) {
  if (FINAL_PROJECT_40.has(code)) return "final-project-40";
  return FINAL_30.has(code) ? "final-exam-30" : "final-exam-40";
}

export const SCHEME_LABELS = { "final-exam-40": "Final exam out of 40", "final-exam-30": "Final exam out of 30", "final-project-40": "Final project out of 40 (no final exam)" };

export function defaultCourseConfig(code) {
  const kind = defaultSchemeKind(code);
  const items = kind === "final-project-40" ? finalProjectItems() : defaultItems(kind === "final-exam-30" ? 30 : DEFAULT_FINAL_MAX);
  return { items, thresholds: { ...DEFAULT_THRESHOLDS } };
}

export const totalMarks = (items) => Math.round(items.reduce((a, it) => a + (Number(it.max) || 0), 0) * 100) / 100;

/** Returns a list of problems; an empty list means the scheme can be saved. */
export function validateItems(items) {
  const errors = [];
  if (!Array.isArray(items) || items.length === 0) return ["Add at least one grade item."];
  const names = new Set();
  const ids = new Set();
  for (const it of items) {
    const name = String(it.name || "").trim();
    if (!name) errors.push("Every grade item needs a name.");
    else if (names.has(name.toLowerCase())) errors.push(`Two items are called "${name}".`);
    names.add(name.toLowerCase());
    if (ids.has(it.id)) errors.push(`Duplicate item id ${it.id}.`);
    ids.add(it.id);
    if (!KINDS[it.kind]) errors.push(`"${name}" has an unknown type.`);
    const max = Number(it.max);
    if (!Number.isFinite(max) || max <= 0) errors.push(`"${name || "?"}" must be worth more than 0 marks.`);
    else if (max > 100) errors.push(`"${name}" cannot be worth more than 100 marks.`);
  }
  const total = totalMarks(items);
  if (Math.abs(total - 100) > 1e-9) errors.push(`The items add up to ${total} marks; they must add up to 100.`);
  return errors;
}

export function validateThresholds(t) {
  const errors = [];
  const inRange = (k) => Number.isFinite(t[k]) && t[k] >= 0 && t[k] <= 100;
  for (const k of Object.keys(DEFAULT_THRESHOLDS)) if (!inRange(k)) errors.push(`${k} must be a number between 0 and 100.`);
  if (!(t.high > t.moderate && t.moderate > t.low)) errors.push("Standing anchors must be ordered High > Moderate > Low.");
  if (!(t.absenceDenial > t.absenceWarning)) errors.push("The absence denial limit must be above the absence warning.");
  return errors;
}

// ---------- marks: percentage <-> raw ----------
const r2 = (v) => Math.round(v * 100) / 100;
export const toRaw = (pct, max) => (pct === null || pct === undefined ? null : r2((pct * max) / 100));
export const toPct = (raw, max) => (raw === null || raw === undefined ? null : r2((raw / max) * 100));

/**
 * Parse what an instructor typed into a gradebook cell.
 * "" -> not assessed (null). Otherwise a number between 0 and max.
 */
export function parseRawInput(text, max) {
  const s = String(text ?? "").trim();
  if (s === "") return { ok: true, pct: null };
  const v = Number(s.replace(",", "."));
  if (!Number.isFinite(v)) return { ok: false, error: "Not a number" };
  if (v < 0 || v > max) return { ok: false, error: `Must be between 0 and ${max}` };
  return { ok: true, pct: toPct(v, max) };
}

export function parseAttendanceInput(text) {
  const s = String(text ?? "").trim();
  const v = Number(s.replace(",", "."));
  if (s === "" || !Number.isFinite(v)) return { ok: false, error: "Attendance is required (0-100)" };
  if (v < 0 || v > 100) return { ok: false, error: "Must be between 0 and 100" };
  return { ok: true, value: r2(v) };
}

/**
 * Bulk adjustment of one item for a list of students.
 * op "add": add `amount` raw marks (negative to subtract); op "scale": multiply raw marks.
 * Only students who already have a mark are changed; results are clamped to [0, max].
 * Returns [{ studentId, oldPct, newPct }] for the marks that actually change.
 */
export function bulkAdjust(rows, itemId, max, op, amount) {
  const out = [];
  const a = Number(amount);
  if (!Number.isFinite(a)) return out;
  for (const row of rows) {
    const oldPct = row.marks?.[itemId];
    if (oldPct === null || oldPct === undefined) continue;
    const raw = toRaw(oldPct, max);
    let next = op === "scale" ? raw * a : raw + a;
    next = Math.min(max, Math.max(0, next));
    const newPct = toPct(r2(next), max);
    if (newPct !== oldPct) out.push({ studentId: row.id, oldPct, newPct });
  }
  return out;
}

/** What changes when a scheme is replaced: used for the confirmation and the change log. */
export function diffItems(before, after) {
  const b = Object.fromEntries(before.map((i) => [i.id, i]));
  const a = Object.fromEntries(after.map((i) => [i.id, i]));
  const added = after.filter((i) => !b[i.id]);
  const removed = before.filter((i) => !a[i.id]);
  const renamed = after.filter((i) => b[i.id] && b[i.id].name !== i.name).map((i) => ({ id: i.id, from: b[i.id].name, to: i.name }));
  const remaxed = after.filter((i) => b[i.id] && Number(b[i.id].max) !== Number(i.max)).map((i) => ({ id: i.id, name: i.name, from: b[i.id].max, to: i.max }));
  const rekinded = after.filter((i) => b[i.id] && b[i.id].kind !== i.kind).map((i) => ({ id: i.id, name: i.name, from: b[i.id].kind, to: i.kind }));
  return { added, removed, renamed, remaxed, rekinded, changed: added.length + removed.length + renamed.length + remaxed.length + rekinded.length > 0 };
}

let idCounter = 0;
export function newItemId() {
  idCounter += 1;
  return `i${Date.now().toString(36)}${idCounter}`;
}

/** Plain-language summary of a scheme, e.g. "Quizzes 10 · Assignments 15 · ... = 100". */
export const describeItems = (items) => `${items.map((i) => `${i.name} ${i.max}`).join(" · ")} = ${totalMarks(items)}`;

/** Default scheme for every course that is graded with a midterm and a final. */
export function initialCourseConfigs() {
  return Object.fromEntries(ASSESSED_COURSES.map((c) => [c.code, defaultCourseConfig(c.code)]));
}

/**
 * Check stored schemes when the app starts. A course whose stored scheme is
 * missing or invalid falls back to its default, and the repair is logged.
 */
export function repairConfigs(stored) {
  const out = initialCourseConfigs();
  if (!stored || typeof stored !== "object") return out;
  for (const code of Object.keys(out)) {
    const cfg = stored[code];
    if (!cfg) continue;
    const itemErrors = validateItems(cfg.items);
    const thresholds = { ...DEFAULT_THRESHOLDS, ...(cfg.thresholds || {}) };
    const thresholdErrors = validateThresholds(thresholds);
    if (itemErrors.length || thresholdErrors.length) {
      log.warn("config", `Stored grading scheme for ${code} was invalid and has been reset to the default`, { itemErrors, thresholdErrors });
      continue;
    }
    out[code] = { items: cfg.items, thresholds };
  }
  return out;
}

/** Labels and help text for the course thresholds (Grading & rules tab). */
export const THRESHOLD_INFO = {
  absenceWarning: { label: "Absence warning (%)", help: "Safe and Warning absence cross here (membership 0.5)." },
  absenceDenial: { label: "Absence denial limit (%)", help: "Warning and Critical cross here; at or beyond it the student is denied the final (rule F1)." },
  low: { label: "Low anchor (%)", help: "Very low and Low standing cross here." },
  moderate: { label: "Moderate anchor (%)", help: "Low and Medium standing cross here." },
  high: { label: "High anchor (%)", help: "Medium and High standing cross here." },
  courseworkRisk: { label: "Coursework risk below (%)", help: "Quizzes (R4) or assignments, projects and labs (R5) averaging below this are flagged." },
  examRisk: { label: "Exam risk below (%)", help: "A midterm or final below this is flagged (R6)." },
  prerequisiteRisk: { label: "Prerequisite risk below (mark)", help: "A prerequisite passed with a lower final mark is flagged (R7)." },
};

/** How many students already have a mark for an item (enrollments: list of { marks }). */
export const countMarks = (enrollments, itemId) => enrollments.filter((e) => e?.marks?.[itemId] !== null && e?.marks?.[itemId] !== undefined).length;

/** One line for the change history when a scheme is saved. */
export function describeSchemeChange(diff, after, deletedMarks = 0) {
  const parts = [];
  for (const i of diff.added) parts.push(`added ${i.name} (${i.max})`);
  for (const i of diff.removed) parts.push(`removed ${i.name} (${i.max})`);
  for (const r of diff.renamed) parts.push(`renamed ${r.from} to ${r.to}`);
  for (const r of diff.remaxed) parts.push(`${r.name} ${r.from} → ${r.to} marks`);
  for (const r of diff.rekinded) parts.push(`${r.name} type ${r.from} → ${r.to}`);
  if (deletedMarks) parts.push(`${deletedMarks} mark${deletedMarks === 1 ? "" : "s"} deleted`);
  return `Grading scheme: ${parts.join("; ") || "no change"}. Now ${describeItems(after)}.`;
}

export function describeThresholdChange(before, after) {
  const parts = Object.keys(DEFAULT_THRESHOLDS)
    .filter((k) => before[k] !== after[k])
    .map((k) => `${THRESHOLD_INFO[k].label.replace(/ \((%|mark)\)$/, "")} ${before[k]} → ${after[k]}`);
  return `Thresholds: ${parts.join("; ") || "no change"}.`;
}

// ---------- staging edits (gradebook and registrar editor) ----------
export const sameValue = (a, b) => (a === null || a === undefined ? b === null || b === undefined : b !== null && b !== undefined && Math.abs(a - b) < 0.005);
/** Text shown in a mark cell: the raw mark, "" when not assessed. */
export const formatRaw = (pct, max) => {
  const r = toRaw(pct ?? null, max);
  return r === null ? "" : String(r);
};
export const formatAttendance = (v) => (v === null || v === undefined ? "" : String(Math.round(v * 100) / 100));

/**
 * Compare what was typed in a student's cells with the saved enrollment.
 * cells: { attendance?: "text", [itemId]?: "text" }
 * Returns the changes to save, the cells that are invalid (with the reason),
 * the cells that really changed, and the enrollment as it would be after saving
 * (used to re-predict before anything is saved).
 */
export function stageEdits(enrollment, items, cells = {}) {
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  let attendance = enrollment.attendance;
  const marks = { ...(enrollment.marks || {}) };
  const changes = [];
  const errors = {};
  const dirty = {};
  for (const [key, text] of Object.entries(cells)) {
    if (key === "attendance") {
      if (text === formatAttendance(enrollment.attendance)) continue;
      const p = parseAttendanceInput(text);
      if (!p.ok) { errors[key] = p.error; continue; }
      if (sameValue(p.value, enrollment.attendance)) continue;
      attendance = p.value;
      dirty[key] = true;
      changes.push({ kind: "attendance", to: p.value });
    } else {
      const it = byId[key];
      if (!it) continue;
      const from = enrollment.marks?.[key] ?? null;
      if (text === formatRaw(from, it.max)) continue;
      const p = parseRawInput(text, it.max);
      if (!p.ok) { errors[key] = p.error; continue; }
      if (sameValue(p.pct, from)) continue;
      marks[key] = p.pct;
      dirty[key] = true;
      changes.push({ kind: "mark", itemId: key, to: p.pct });
    }
  }
  return { changes, errors, dirty, enrollment: { ...enrollment, attendance, marks } };
}
