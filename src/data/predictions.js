// ---------------------------------------------------------------------------
// Glue between the account data and the prediction engine: every view asks
// for predictions through these helpers, so a broken record is logged once
// (safePredict) and shown as "no prediction" instead of crashing the page.
// ---------------------------------------------------------------------------
import { prerequisiteGrades, COURSE_BY_CODE } from "./courses.js";
import { safePredict } from "../rules/ruleEngine.js";

/** True when at least one grade item has a mark. Before that there is no basis for a prediction. */
export const hasAnyMark = (enrollment, items = []) => items.some((i) => Number.isFinite(enrollment?.marks?.[i.id]));

/**
 * Prediction for one student in one course. `enrollment` can be a draft (gradebook preview).
 * Returns null when nothing is marked yet (a new enrollment: not an error, nothing is logged)
 * or when the engine fails (logged by safePredict).
 */
export function predictEnrollment(student, code, config, enrollment = student?.enrollments?.[code]) {
  if (!student || !enrollment || !config) return null;
  if (!hasAnyMark(enrollment, config.items)) return null;
  const input = { attendance: enrollment.attendance, marks: enrollment.marks || {}, prerequisites: prerequisiteGrades(code, student.transcript || {}) };
  return safePredict(input, config, { student: student.id, course: code });
}

/** Active students enrolled in a course, each with their prediction. */
export function courseRoster(accounts, code, config) {
  return accounts
    .filter((a) => a.role === "student" && a.active && a.enrollments?.[code])
    .map((a) => ({ id: a.id, name: a.name, student: a, enrollment: a.enrollments[code], noMarks: !hasAnyMark(a.enrollments[code], config?.items), prediction: predictEnrollment(a, code, config) }));
}

/** Every (student, course) prediction in the directory. */
export function allPredictions(accounts, courseConfigs) {
  const out = [];
  for (const a of accounts) {
    if (a.role !== "student" || !a.active) continue;
    for (const code of Object.keys(a.enrollments || {})) {
      if (!COURSE_BY_CODE[code] || !courseConfigs[code]) continue;
      out.push({ studentId: a.id, code, attendance: a.enrollments[code].attendance, prediction: predictEnrollment(a, code, courseConfigs[code]) });
    }
  }
  return out;
}

/**
 * Inputs for the model benchmark: `n` predictions spread evenly over the score
 * range (lowest to highest), so the runs cover every category. Deterministic.
 */
export function benchmarkSamples(accounts, courseConfigs, n = 5) {
  const all = allPredictions(accounts, courseConfigs)
    .filter((p) => p.prediction)
    .sort((x, y) => x.prediction.score - y.prediction.score || `${x.studentId}${x.code}`.localeCompare(`${y.studentId}${y.code}`));
  if (!all.length) return [];
  const picks = [];
  for (let i = 0; i < n; i++) {
    const p = all[Math.round((i * (all.length - 1)) / Math.max(1, n - 1))];
    picks.push({ course: COURSE_BY_CODE[p.code], prediction: p.prediction, attendance: p.attendance, label: `${p.code} · ${p.prediction.category} ${p.prediction.score}` });
  }
  return picks;
}
