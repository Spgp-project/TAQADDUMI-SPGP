// ---------------------------------------------------------------------------
// Taqaddumi Fuzzy Logic Prediction Engine
//
// Pure, dependency-free module (runs in the browser and in Node tests).
//
// Input (one student in one course):
//   { attendance: 0-100,
//     marks: { [itemId]: percentage 0-100 | null },       // null = not assessed yet
//     prerequisites: [{ code, name, grade }] }             // from the student's transcript
// Config (the course's grading scheme):
//   { items: [{ id, name, kind, max }], thresholds: {...} }   (see data/grades.js)
//
// Output:
//   category      "High" | "Moderate" | "Low" | "Fail"   (fuzzy inference, then R8)
//   score         defuzzified performance score 0-100
//   standing      marks obtained / marks assessed so far, as a percentage
//   coverage      share of the course's 100 marks already assessed (0-1)
//   confidence    0-1 = fuzzy certainty x coverage factor
//   items         per grade item: name, kind, max, percentage, raw mark
//   fuzzy         memberships, fired fuzzy rules, output strengths (for the UI)
//   riskFactors   [{ id, kind, area, severity, detail }]
//   firedRules    human-readable trace of every step
//   advice        rule-generated recommendation (used when the LLM is offline)
//
// Stage 1 - weighted standing (arithmetic, not a rule)
// Stage 2 - FUZZY INFERENCE on (absence, standing) -> category + score
//           (replaces the old crisp "absence >= 25 -> Fail" and the
//            "standing >= 85/70/55" if-else ladder)
// Stage 3 - crisp risk factors per kind of grade item (R4 quizzes, R5
//           assignments/projects/labs, R6 midterm/final) and R7 prerequisites
// Stage 4 - R8 downgrade when three or more risk factors are open
// ---------------------------------------------------------------------------
import { fuzzyPredict } from "./fuzzy.js";
import { KINDS } from "../data/grades.js";
import { log } from "../log.js";

export const CATEGORIES = ["High", "Moderate", "Low", "Fail"];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;

/** Standing over the assessed items, plus coverage of the 100 marks. */
export function computeStanding(marks, items) {
  let obtained = 0, assessedMax = 0, totalMax = 0;
  for (const it of items) {
    const max = Number(it.max) || 0;
    totalMax += max;
    const pct = marks?.[it.id];
    if (max > 0 && isNum(pct)) {
      obtained += (clamp(pct, 0, 100) * max) / 100;
      assessedMax += max;
    }
  }
  return {
    standing: assessedMax > 0 ? (obtained / assessedMax) * 100 : 0,
    coverage: totalMax > 0 ? assessedMax / totalMax : 0,
    obtained,
    assessedMax,
    totalMax,
  };
}

/** Average percentage per kind of item (weighted by each item's maximum), assessed items only. */
export function kindAverages(marks, items) {
  const acc = {};
  for (const it of items) {
    const pct = marks?.[it.id];
    if (!isNum(pct)) continue;
    const a = (acc[it.kind] ||= { sum: 0, max: 0, names: [] });
    a.sum += clamp(pct, 0, 100) * it.max;
    a.max += it.max;
    a.names.push(it.name);
  }
  return Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, { avg: a.sum / a.max, names: a.names }]));
}

function stepDown(category) {
  const i = CATEGORIES.indexOf(category);
  return CATEGORIES[Math.min(i + 1, CATEGORIES.length - 1)];
}

export function predict(input, courseConfig) {
  const { items, thresholds: t } = courseConfig;
  const fired = [];
  const riskFactors = [];
  const attendance = clamp(Number(input?.attendance), 0, 100);
  if (!isNum(attendance)) log.warn("engine", "Attendance missing or not a number; treated as no recorded absence", { attendance: input?.attendance });
  const absence = isNum(attendance) ? 100 - attendance : 0;
  const marks = input?.marks || {};

  // Stage 1
  const st = computeStanding(marks, items);
  const standing = st.standing;
  const itemRows = items.map((it) => ({ id: it.id, name: it.name, kind: it.kind, max: it.max, pct: isNum(marks[it.id]) ? marks[it.id] : null, raw: isNum(marks[it.id]) ? Math.round(marks[it.id] * it.max) / 100 : null }));
  fired.push(`Standing: ${r1(st.obtained)} of ${r1(st.assessedMax)} assessed marks = ${r1(standing)}% (${Math.round(st.coverage * 100)}% of the course assessed)`);

  // Stage 2 - fuzzy inference
  const fz = fuzzyPredict(absence, standing, t);
  const mA = fz.memberships.absence, mS = fz.memberships.standing;
  fired.push(`Fuzzify absence ${r1(absence)}%: Safe ${mA.Safe}, Warning ${mA.Warning}, Critical ${mA.Critical}`);
  fired.push(`Fuzzify standing ${r1(standing)}%: VeryLow ${mS.VeryLow}, Low ${mS.Low}, Medium ${mS.Medium}, High ${mS.High}`);
  for (const r of fz.fired) fired.push(`${r.id} IF absence is ${r.absence} AND standing is ${r.standing === "*" ? "any" : r.standing} THEN ${r.then}  (strength ${r.strength})`);
  fired.push(`Defuzzify -> score ${fz.score}, category ${fz.category} (certainty ${fz.certainty})${fz.runnerUp ? `, leaning ${fz.runnerUp.category} (${fz.runnerUp.degree})` : ""}`);
  let category = fz.category;

  // Attendance explanations come from the fuzzy memberships (no second threshold check)
  if (mA.Critical >= 0.5) {
    riskFactors.push({ id: "F-A", kind: "attendance", area: "Attendance", severity: "critical", detail: `Absence is ${r1(absence)}%: Critical membership ${mA.Critical} (the denial limit is ${t.absenceDenial}%).` });
  } else if (mA.Warning >= 0.25) {
    // Warning reaches 0.25 at about 13 % absence and 0.5 at the warning threshold (15 %)
    const sev = mA.Warning >= 0.5 ? "high" : "medium";
    riskFactors.push({ id: "F-W", kind: "attendance", area: "Attendance", severity: sev, detail: `Absence is ${r1(absence)}%: Warning membership ${mA.Warning}, ${r1(Math.max(0, t.absenceDenial - absence))} points below the ${t.absenceDenial}% denial limit.` });
  }

  // Stage 3 - crisp risk factors per kind of grade item
  const avgs = kindAverages(marks, items);
  for (const [kind, { avg, names }] of Object.entries(avgs)) {
    const k = KINDS[kind];
    if (!k || !k.risk) continue;
    const limit = k.risk === "exam" ? t.examRisk : t.courseworkRisk;
    if (avg < limit) {
      const label = names.length > 1 ? `${k.plural} (${names.join(", ")})` : names[0];
      riskFactors.push({ id: k.rule, kind, area: k.plural, severity: k.risk === "exam" ? "high" : "medium", detail: `${label}: ${r1(avg)}%, below the ${limit}% ${k.risk === "exam" ? "pass line" : "target"}.` });
      fired.push(`${k.rule} ${kind} risk: ${r1(avg)} < ${limit}`);
    }
  }
  const graded = (input?.prerequisites || []).filter((p) => isNum(p.grade));
  const weak = graded.filter((p) => p.grade < t.prerequisiteRisk).sort((a, b) => a.grade - b.grade);
  if (weak.length) {
    riskFactors.push({ id: "R7", kind: "prerequisite", area: "Prerequisite knowledge", severity: "medium", detail: `Passed ${weak.map((p) => `${p.code} ${p.name} with ${p.grade}`).join("; ")} (below ${t.prerequisiteRisk}).` });
    fired.push(`R7 prerequisite risk: ${weak.map((p) => `${p.code}=${p.grade}`).join(", ")} < ${t.prerequisiteRisk}`);
  }

  // Stage 4 - downgrade when risks accumulate (only for comfortable categories)
  if (riskFactors.length >= 3 && (category === "High" || category === "Moderate")) {
    const before = category;
    category = stepDown(category);
    fired.push(`R8 downgrade: ${riskFactors.length} risk factors -> ${before} becomes ${category}`);
  }

  const confidence = clamp(fz.certainty, 0.3, 0.98) * clamp(0.4 + st.coverage, 0.5, 1);

  return {
    category,
    score: fz.score,
    standing: r1(standing),
    coverage: Math.round(st.coverage * 100) / 100,
    confidence: Math.round(confidence * 100) / 100,
    items: itemRows,
    prerequisites: input?.prerequisites || [],
    fuzzy: { absence: r1(absence), memberships: fz.memberships, fired: fz.fired, strength: fz.strength, certainty: fz.certainty, runnerUp: fz.runnerUp, fuzzyCategory: fz.category },
    riskFactors,
    firedRules: fired,
    advice: buildAdvice(category, riskFactors),
  };
}

/** The band that a score of 0-100 lies in, with the course's cut-offs. */
export const scoreBand = (score, t) => (score >= t.high ? "High" : score >= t.moderate ? "Moderate" : score >= t.low ? "Low" : "Fail");

/**
 * The score and the category answer two questions, so near a border they can fall in different bands.
 * Returns a sentence that explains it, or null when they agree.
 */
export function scoreNote(prediction, t) {
  const band = scoreBand(prediction.score, t);
  if (band === prediction.category) return null;
  const fz = prediction.fuzzy;
  const start = `The score ${prediction.score} lies in the ${band} band, but the category is ${prediction.category}.`;
  if (fz.fuzzyCategory !== prediction.category) return `${start} Rule R8 lowered the category from ${fz.fuzzyCategory} because three or more risk factors are open; it does not change the score.`;
  const pull = fz.runnerUp ? ` and ${fz.runnerUp.category} (${fz.runnerUp.degree}) pulls it towards its own band` : "";
  return `${start} The category is the strongest set (${fz.fuzzyCategory}, ${fz.certainty}); the score is the centre of all sets together${pull}. Near a border the two can differ. The category counts.`;
}

/** Never throws: a broken record is logged and shown as "no prediction" instead of crashing a view. */
export function safePredict(input, courseConfig, context = {}) {
  try {
    return predict(input, courseConfig);
  } catch (e) {
    log.error("engine", "Prediction failed", { ...context, error: e });
    return null;
  }
}

const ADVICE = {
  "attendance-critical": { area: "Attendance", priority: "critical", action: "Contact your instructor and the academic advisor immediately about the denial limit and any documented excuse." },
  "attendance-warning": { area: "Attendance", priority: "high", action: "Attend every remaining lecture; each absence now moves you closer to denial." },
  quiz: { area: "Quizzes", priority: "medium", action: "Review the last two quizzes, list the topics you missed, and redo the lecture examples for those topics before the next quiz." },
  assignment: { area: "Assignments", priority: "medium", action: "Start assignments the day they are released and use office hours to check your approach before submitting." },
  project: { area: "Project work", priority: "medium", action: "Agree a weekly milestone for the project with your instructor and show progress at each one." },
  lab: { area: "Lab work", priority: "medium", action: "Redo the lab exercises you lost marks on and ask the lab instructor to check them." },
  midterm: { area: "Midterm exam", priority: "high", action: "Get your midterm paper back, mark each lost point by topic, and build a revision plan around the weakest topics for the final." },
  final: { area: "Final exam", priority: "high", action: "Discuss your final exam with the instructor and plan how to strengthen the weak topics before the next course that builds on it." },
  prerequisite: { area: "Prerequisite knowledge", priority: "medium", action: "Spend one session a week revising the prerequisite topics this course builds on." },
};

// Rule-generated advice, used as the offline fallback and as grounding for the LLM.
export function buildAdvice(category, riskFactors) {
  const priorities = [];
  for (const r of riskFactors) {
    const key = r.kind === "attendance" ? (r.id === "F-A" ? "attendance-critical" : "attendance-warning") : r.kind;
    if (ADVICE[key]) priorities.push(ADVICE[key]);
  }
  let summary;
  if (category === "High") summary = "You are on track for a high grade. Keep your current routine and use the final weeks to consolidate.";
  else if (category === "Moderate") summary = "You are passing comfortably but have room to move up. Focus on the areas listed below.";
  else if (category === "Low") summary = "You are at risk of a low grade. Acting on the priorities below in the next two weeks makes a real difference.";
  else summary = "You are currently at risk of failing this course. Talk to your instructor this week and work through the priorities below.";
  if (priorities.length === 0) priorities.push({ area: "Consistency", priority: "low", action: "Keep attending, keep submitting on time, and start final revision early." });
  return { summary, priorities };
}

export function summarizeClass(students) {
  const counts = { High: 0, Moderate: 0, Low: 0, Fail: 0 };
  for (const s of students) if (s.prediction) counts[s.prediction.category]++;
  return counts;
}
