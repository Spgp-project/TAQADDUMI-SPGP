// ---------------------------------------------------------------------------
// Does a study plan repeat the engine's numbers correctly? Pure functions, used by check-ai.mjs.
//
// Every number in the reply gets one of four results:
//   "ok"      it is in the prompt, and belongs to what the sentence talks about
//   "check"   it is in the prompt, but the sentence seems to attach it to something else
//             ("midterm 52%" when 52% was the quizzes)
//   "unknown" it is not in the prompt
//   "amount"  an amount of study ("30 minutes", "3 practice questions"): advice, not a claim about the
//             student, so it is counted but not checked
// "check" and "unknown" are listed with their sentence for a person to read: a program cannot be sure
// what a sentence means.
// ---------------------------------------------------------------------------

const NUMBER = /\d+(?:\.\d+)?/g;
const UNITS = "minutes?|mins?|hours?|hrs?|days?|weeks?|months?|semesters?|times?|sessions?|problems?|questions?|exercises?|examples?|pages?|chapters?|topics?|concepts?|steps?|sentences?|quizzes|assignments|papers?|sets?|tasks?|goals?|classmates?|students?|people|lectures?|classes|office hours?|meetings?|notes?|areas?|things?|points of contact";
const AMOUNT_AFTER = new RegExp(`^\\s*(?:-|–|to)?\\s*(?:\\d+\\s*)?(?:-|\\s)?\\s*(?:more |extra |additional |practice |short |focused |sample |past |previous |review |study |lab |key |main |different |full |weekly |daily |dedicated |timed |new |old )*(?:${UNITS})\\b`, "i");

/** Sentences of a reply, each with the field it stands in. */
export function sentencesOf(plan) {
  const out = [];
  const add = (where, text) => {
    for (const s of String(text || "").split(/(?<=[.!?])\s+(?=[A-Z"'(])|\n+/)) if (s.trim()) out.push({ where, text: s.trim() });
  };
  add("summary", plan.summary);
  (plan.priorities || []).forEach((p, i) => add(`priority ${i + 1} (${p.area})`, p.action));
  return out;
}

/** Numbers of a sentence that say something, without those inside names (COMP 341, R4, 2D). */
export function numbersIn(sentence, names = []) {
  let text = sentence;
  for (const n of names.filter(Boolean)) text = text.split(n).join(" ".repeat(n.length));
  text = text.replace(/\b[A-Z]{2,5}[ -]?\d{3}\b|\b\d{4}-\d{3}\b|\b[RF]\d\b|\b\d+D\b/g, (m) => " ".repeat(m.length)).replace(/(\d),(\d{3})\b/g, "$1$2");
  const out = [];
  for (const m of text.matchAll(NUMBER)) {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    if (/[A-Za-z_]$/.test(before)) continue; // part of a word
    if (/^\s*(st|nd|rd|th)\b/i.test(after)) continue; // 1st, 2nd
    if (/^[.)]\s/.test(after) && before.trim() === "") continue; // "1. " at the start of a line
    out.push({ text: m[0], value: Number(m[0]), decimals: (m[0].split(".")[1] || "").length, percent: /^\s*(%|percent)/i.test(after), index: m.index, end: m.index + m[0].length, amount: !/^\s*(%|percent)/i.test(after) && AMOUNT_AFTER.test(after) });
  }
  // "2-3 hours": the first number is an amount too
  out.forEach((n, i) => { const next = out[i + 1]; if (next?.amount && /^\s*(-|–|to)\s*$/.test(text.slice(n.end, next.index))) n.amount = true; });
  return out;
}

const collect = (value, into = []) => {
  if (typeof value === "number") into.push(value);
  else if (typeof value === "string") for (const m of value.replace(/\b[A-Z]{2,5}[ -]?\d{3}\b|\b\d{4}-\d{3}\b|\b[RF]\d\b|\b\d+D\b/g, " ").matchAll(NUMBER)) into.push(Number(m[0]));
  else if (Array.isArray(value)) value.forEach((v) => collect(v, into));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collect(v, into));
  return into;
};

const WORDS = {
  quiz: "quiz\\w*|class tests?", assignment: "assignment\\w*|homework", project: "project\\w*", lab: "lab\\w*", midterm: "mid-?\\s?term\\w*", final: "final\\w*", activity: "activit\\w*|participation", other: "",
};
// Limits that SPGP uses for everybody: absence 15 / 25 (attendance 85 / 75), coursework 60, exams 50, bands 55 / 70 / 85.
// They are right in a sentence about a limit ("below the 50% pass line"), but not as a student's own mark ("your midterm is 50%").
const LIMITS = [15, 25, 75, 85, 60, 50, 55, 70];
const LIMIT_WORDS = /target|limit|threshold|\bpass|below|above|\bunder\b|\bover\b|at least|minimum|requir|denial|denied|\baim|\bgoal|reach|cut-?off|exceed|less than|more than|risk/i;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What the prompt says about each thing a sentence can name: [{ name, words, values }].
 * context: the object made by buildPlanContext() in src/llm/client.js
 */
export function quantitiesOf(context) {
  const risks = context.riskFactors || [];
  const fromRisk = (test) => risks.filter((r) => test.test(r)).flatMap((r) => collect(r));
  const absence = Math.round((100 - context.attendancePercent) * 10) / 10;
  const list = [
    { name: "attendance", words: /attend\w*|absen\w*|miss(?:ed|ing) (?:more )?(?:class\w*|lecture\w*)|denial|denied/gi, values: [context.attendancePercent, absence, ...fromRisk(/^F-/)] },
    { name: "certainty", words: /certain\w*|membership\w*|confiden\w*|strength/gi, values: collect(context.fuzzy).flatMap((v) => [v, v * 100]) },
    { name: "standing", words: /standing|overall|so far|weighted|average|total/gi, values: [context.weightedStanding, context.assessedMarksPercent, ...collect((context.rulesFired || [])[0] || "")] },
    { name: "score", words: /performance score|score/gi, values: [context.performanceScore] },
    { name: "category", words: /\b(?:low|moderate|high|fail\w*|category|band)\b/gi, values: [context.performanceScore, context.weightedStanding] },
  ];
  const kinds = new Map();
  for (const g of context.grades || []) {
    const values = g.obtained === null ? [g.outOf] : [g.obtained, g.percent, (g.obtained / g.outOf) * 100, g.outOf];
    const own = escape(g.item.replace(/\s*\(.*\)\s*/, "").replace(/s$/i, ""));
    list.push({ name: g.item, words: new RegExp(`${own}\\w*`, "gi"), values, item: true });
    if (!kinds.has(g.type)) kinds.set(g.type, []);
    kinds.get(g.type).push(...values);
  }
  for (const [type, values] of kinds) {
    if (WORDS[type]) list.push({ name: type, words: new RegExp(`\\b(?:${WORDS[type]})`, "gi"), values: [...values, ...fromRisk(new RegExp(WORDS[type], "i")).filter((v) => !LIMITS.includes(v))], item: true });
  }
  for (const p of context.prerequisites || []) {
    const title = p.course.replace(/^[A-Z]{2,5} \d{3} /, "");
    list.push({ name: p.course, words: new RegExp(`${escape(title)}|prerequisite\\w*`, "gi"), values: [p.grade], item: true });
  }
  return list.map((q) => ({ ...q, values: q.values.filter((v) => Number.isFinite(v)) }));
}

/** Equal at the precision in which the reply states the number. */
const same = (n, v) => Math.abs(n.value - v) <= 0.5 * 10 ** -n.decimals + 1e-9;

/** How far a word is from a number; the usual ways to attach a number to a word count as close. */
function distance(text, n, word) {
  if (word.index >= n.end) {
    const between = text.slice(n.end, word.index).replace(/^\s*(?:\/|out of|of)\s*\d+(?:\.\d+)?/i, ""); // "5.25 out of 10 on the quizzes"
    if (/\d/.test(between)) return 1000 + between.length; // another number stands in between
    return /^\s*(?:%|percent)?\s*(?:\w+\s+){0,2}?(?:in|on|for|from|of)\s+(?:the|your|his|her)?\s*$/i.test(between) ? 1 : 10 + between.length;
  }
  const between = text.slice(word.index + word.length, n.index);
  if (/\d/.test(between.replace(/\d+(?:\.\d+)?\s*(?:\/|out of|of)\s*$/i, ""))) return 500 + between.length;
  return /^[\s\w',]*(?:is|was|are|of|at|to|by|:|\(|with|:)\s*(?:only|just|about|currently|a|an|the)?\s*\(?\s*(?:\d+(?:\.\d+)?\s*(?:\/|out of|of)\s*)?$/i.test(between) ? 2 + between.length / 100 : 10 + between.length;
}

/** Check one reply. Returns { numbers: [{ sentence, where, text, result, near }], ok, check, unknown, amount }. */
export function checkPlan(plan, context) {
  const quantities = quantitiesOf(context);
  const all = collect({ ...context, course: undefined });
  const inPrompt = [...all, ...LIMITS, 100, 100 - context.attendancePercent];
  const names = [context.course, context.course.split(" ").slice(1).join(" "), ...(context.prerequisites || []).map((p) => p.course)];
  const numbers = [];
  for (const { where, text } of sentencesOf(plan)) {
    for (const n of numbersIn(text, names)) {
      const entry = { where, sentence: text, text: `${n.text}${n.percent ? "%" : ""}`, near: null };
      if (n.amount) { numbers.push({ ...entry, result: "amount" }); continue; }
      const known = inPrompt.some((v) => same(n, v)) || (n.percent && all.some((v) => v > 0 && v < 1 && same(n, v * 100)));
      if (!known) { numbers.push({ ...entry, result: "unknown" }); continue; }
      if (LIMIT_WORDS.test(text) && LIMITS.some((v) => same(n, v))) { numbers.push({ ...entry, near: "limit", result: "ok" }); continue; }
      // Which things does the sentence name, nearest first? Names of grade items count before general words such as "score".
      const named = quantities.flatMap((q) => [...text.matchAll(q.words)].map((m) => ({ q, d: distance(text, n, { index: m.index, length: m[0].length }) + (q.item || q.name === "attendance" ? 0 : 5) }))).sort((a, b) => a.d - b.d);
      if (!named.length || n.value === 100) { numbers.push({ ...entry, result: "ok" }); continue; }
      // A word can belong to two entries ("Lab reports" and "lab"): any entry at the smallest distance may vouch for the number.
      const near = named.filter((x) => x.d <= named[0].d + 5.01);
      const fits = near.some((x) => x.q.values.some((v) => same(n, v)));
      numbers.push({ ...entry, near: near[0].q.name, result: fits ? "ok" : "check" });
    }
  }
  const count = (r) => numbers.filter((x) => x.result === r).length;
  return { numbers, ok: count("ok"), check: count("check"), unknown: count("unknown"), amount: count("amount") };
}

/**
 * Choose `n` records spread over the four predicted categories, and over the scores inside each.
 * rows: [{ category, score, key, ... }]. Always the same choice for the same records.
 */
export function spreadOver(rows, n, categories = ["High", "Moderate", "Low", "Fail"]) {
  const out = [];
  categories.forEach((c, i) => {
    const list = rows.filter((r) => r.category === c).sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
    const want = Math.min(list.length, Math.floor(n / categories.length) + (i < n % categories.length ? 1 : 0));
    for (let k = 0; k < want; k++) out.push(list[Math.round(want === 1 ? (list.length - 1) / 2 : (k * (list.length - 1)) / (want - 1))]);
  });
  return out;
}
