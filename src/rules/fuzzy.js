// ---------------------------------------------------------------------------
// Taqaddumi fuzzy logic module: Mamdani inference with GAUSSIAN membership functions
// (pure JavaScript, no dependencies; runs in the browser and in Node tests).
//
// Replaces two crisp decisions that used to be if/else statements:
//   1. Attendance:  absence >= 25 -> Fail  (hard cliff at 24.9 vs 25.0)
//   2. Category:    standing >= 85 High, >= 70 Moderate, >= 55 Low, else Fail
//
// Pipeline (Chapter 4, Figure 4.15):
//   crisp inputs -> FUZZIFY -> RULE INFERENCE (min / max) -> DEFUZZIFY (centroid) -> score + category
//
// Membership functions (director's request, Dec 2026: Gaussian instead of
// triangles/trapezoids). Same definitions as MATLAB's Fuzzy Logic Toolbox:
//   gaussmf(x; c, s)            = exp(-(x - c)^2 / (2 s^2))
//   gauss2mf(x; s1, c1, s2, c2) = left Gaussian below c1 * right Gaussian above c2,
//                                 1 in between  -> used for the "shoulder" sets
// Design rule: every pair of neighbouring sets crosses at exactly 0.5 AT THE
// THRESHOLD the crisp rule used to jump at. A Gaussian is 0.5 at a distance of
// sqrt(2 ln 2) * s from its centre, so  s = (half the gap between thresholds) / sqrt(2 ln 2).
// With the defaults: absence sets cross at 15 % and 25 %; standing sets at 55, 70, 85.
// ---------------------------------------------------------------------------

/** Distance from a Gaussian's centre to its 0.5 point, in units of sigma (= 1.17741). */
export const HALF_MAX = Math.sqrt(2 * Math.log(2));

export function gaussmf(x, c, sigma) {
  const d = x - c;
  return Math.exp(-(d * d) / (2 * sigma * sigma));
}

export function gauss2mf(x, s1, c1, s2, c2) {
  const f1 = x < c1 ? gaussmf(x, c1, s1) : 1;
  const f2 = x > c2 ? gaussmf(x, c2, s2) : 1;
  return f1 * f2;
}

/** 1 up to `edge`, then a Gaussian fall (e.g. Safe, VeryLow). */
export const leftShoulder = (x, edge, sigma) => gauss2mf(x, 1, -Infinity, sigma, edge);
/** A Gaussian rise, then 1 from `edge` on (e.g. Critical, High). */
export const rightShoulder = (x, edge, sigma) => gauss2mf(x, sigma, edge, 1, Infinity);

// ---------- linguistic variables: parameters derived from the course thresholds ----------
export function absenceParams(t) {
  const w = t.absenceWarning, d = t.absenceDenial; // defaults 15, 25
  const half = (d - w) / 2; // 5
  const s = half / HALF_MAX; // 4.25
  return {
    Safe: { type: "left", edge: w - half, sigma: s }, //      1 up to 10 %, 0.5 at 15 %
    Warning: { type: "gauss", centre: (w + d) / 2, sigma: s }, // peak at 20 %, 0.5 at 15 % and 25 %
    Critical: { type: "right", edge: d + half, sigma: s }, //  0.5 at 25 %, 1 from 30 %
  };
}

export function standingParams(t) {
  const l = t.low, m = t.moderate, h = t.high; // defaults 55, 70, 85
  const sL = (m - l) / 2 / HALF_MAX; // 6.37
  const sM = (h - m) / 2 / HALF_MAX; // 6.37
  return {
    VeryLow: { type: "left", edge: l - (m - l) / 2, sigma: sL }, // 1 up to 47.5, 0.5 at 55
    Low: { type: "gauss", centre: (l + m) / 2, sigma: sL }, //       peak 62.5, 0.5 at 55 and 70
    Medium: { type: "gauss", centre: (m + h) / 2, sigma: sM }, //    peak 77.5, 0.5 at 70 and 85
    High: { type: "right", edge: h + (h - m) / 2, sigma: sM }, //    0.5 at 85, 1 from 92.5
  };
}

/** Output sets: plain Gaussians centred in the four bands, crossing at 55, 70 and 85. */
export function outputParams(t) {
  const l = t.low, m = t.moderate, h = t.high;
  const sL = (m - l) / 2 / HALF_MAX, sM = (h - m) / 2 / HALF_MAX;
  return {
    Fail: { type: "gauss", centre: l - (m - l) / 2, sigma: sL }, //  47.5
    Low: { type: "gauss", centre: (l + m) / 2, sigma: sL }, //       62.5
    Moderate: { type: "gauss", centre: (m + h) / 2, sigma: sM }, //  77.5
    High: { type: "gauss", centre: h + (h - m) / 2, sigma: sM }, //  92.5
  };
}

export function mfFromParams(p) {
  if (p.type === "left") return (x) => leftShoulder(x, p.edge, p.sigma);
  if (p.type === "right") return (x) => rightShoulder(x, p.edge, p.sigma);
  return (x) => gaussmf(x, p.centre, p.sigma);
}
const mapSets = (params) => Object.fromEntries(Object.entries(params).map(([k, p]) => [k, mfFromParams(p)]));

export const absenceSets = (t) => mapSets(absenceParams(t));
export const standingSets = (t) => mapSets(standingParams(t));
export const outputSets = (t) => Object.fromEntries(Object.entries(outputParams(t)).map(([k, p]) => [k, { mf: mfFromParams(p), centre: p.centre }]));

export const GAUSSIAN_SHAPES = { absenceSets, standingSets, outputSets };

// ---------- rule base ----------
// IF absence is A AND standing is S THEN performance is P.
// Attendance dominates: Critical absence pulls everything to Fail (the denial
// regulation), Warning absence pulls one band down, Safe absence lets the
// standing speak for itself.
export const FUZZY_RULES = [
  { id: "F1", absence: "Critical", standing: "*", then: "Fail", note: "Absence at or beyond the denial limit fails the course regardless of marks" },
  { id: "F2", absence: "Warning", standing: "High", then: "Moderate", note: "Strong marks but risky attendance" },
  { id: "F3", absence: "Warning", standing: "Medium", then: "Low", note: "Average marks and risky attendance" },
  { id: "F4", absence: "Warning", standing: "Low", then: "Low", note: "Weak marks and risky attendance: already Low, attendance adds a risk factor" },
  { id: "F5", absence: "Warning", standing: "VeryLow", then: "Fail", note: "Very weak marks and risky attendance" },
  { id: "F6", absence: "Safe", standing: "High", then: "High", note: "Good attendance and strong marks" },
  { id: "F7", absence: "Safe", standing: "Medium", then: "Moderate", note: "Good attendance and average marks" },
  { id: "F8", absence: "Safe", standing: "Low", then: "Low", note: "Good attendance but weak marks" },
  { id: "F9", absence: "Safe", standing: "VeryLow", then: "Fail", note: "Good attendance cannot rescue very weak marks" },
];

export const OUTPUT_ORDER = ["Fail", "Low", "Moderate", "High"];
const r2 = (v) => Math.round(v * 100) / 100;
const MIN_STRENGTH = 1e-4; // Gaussian tails never reach 0; ignore rules weaker than this

// ---------- inference ----------
export function fuzzify(absence, standing, t, shapes = GAUSSIAN_SHAPES) {
  const a = shapes.absenceSets(t), s = shapes.standingSets(t);
  return {
    absence: Object.fromEntries(Object.entries(a).map(([k, f]) => [k, f(absence)])),
    standing: Object.fromEntries(Object.entries(s).map(([k, f]) => [k, f(standing)])),
  };
}

export function infer(memberships) {
  const fired = [];
  const strength = { Fail: 0, Low: 0, Moderate: 0, High: 0 };
  for (const r of FUZZY_RULES) {
    const a = memberships.absence[r.absence];
    const s = r.standing === "*" ? 1 : memberships.standing[r.standing];
    const w = Math.min(a, s); // AND = min
    if (w >= MIN_STRENGTH) {
      fired.push({ ...r, strength: w });
      strength[r.then] = Math.max(strength[r.then], w); // OR across rules = max
    }
  }
  return { fired, strength };
}

/** Centroid of the union of the clipped output sets, sampled every `step` points on 0..100. */
export function defuzzify(strength, t, shapes = GAUSSIAN_SHAPES, step = 0.5) {
  const out = shapes.outputSets(t);
  let num = 0, den = 0;
  for (let x = 0; x <= 100 + 1e-9; x += step) {
    let mu = 0;
    for (const [name, set] of Object.entries(out)) mu = Math.max(mu, Math.min(strength[name], set.mf(x)));
    num += x * mu;
    den += mu;
  }
  return den === 0 ? 0 : num / den;
}

/**
 * Full pipeline. Returns the crisp score, the winning category, and every
 * intermediate value so the UI and the report can show the working.
 * `shapes` lets the analysis scripts swap in other membership functions.
 */
export function fuzzyPredict(absence, standing, t, shapes = GAUSSIAN_SHAPES) {
  if (!Number.isFinite(absence) || !Number.isFinite(standing)) throw new Error(`fuzzyPredict: inputs must be numbers (absence=${absence}, standing=${standing})`);
  const memberships = fuzzify(absence, standing, t, shapes);
  const { fired, strength } = infer(memberships);
  const score = defuzzify(strength, t, shapes);
  // Category = output set with the highest strength. Ties go to the lower (more cautious) band,
  // because OUTPUT_ORDER is walked from Fail upwards and only a strictly larger strength wins.
  let category = "Fail", best = -1;
  for (const c of OUTPUT_ORDER) if (strength[c] > best + 1e-12) { best = strength[c]; category = c; }
  const others = OUTPUT_ORDER.filter((c) => c !== category).sort((x, y) => strength[y] - strength[x]);
  const runnerUp = strength[others[0]] >= 0.01 ? { category: others[0], degree: r2(strength[others[0]]) } : null;
  const round = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, r2(v)]));
  return {
    score: Math.round(score * 10) / 10,
    category,
    certainty: r2(best),
    runnerUp,
    memberships: { absence: round(memberships.absence), standing: round(memberships.standing) },
    fired: fired.map((r) => ({ ...r, strength: r2(r.strength) })).filter((r) => r.strength > 0),
    strength: round(strength),
  };
}
