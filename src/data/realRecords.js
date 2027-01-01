// ---------------------------------------------------------------------------
// Real student records from two universities, and the test of the predictions on them.
//
// The records are public and carry no names (see realRecords.data.js for the authors, DOIs and
// licences). With the server running they come from MySQL (tables real_datasets, real_items,
// real_records and real_marks); without it the page uses this built-in copy. Both hold the same
// rows, and every prediction is made here, in the browser, by the same engine as for SPGP's own
// students.
//
// A record gives the engine only what was known BEFORE the final exam. The real final mark is used
// for nothing but the comparison.
// ---------------------------------------------------------------------------
import raw from "./realRecords.data.js";
import { DEFAULT_THRESHOLDS } from "./grades.js";
import { predict } from "../rules/ruleEngine.js";

export const BANDS = ["Fail", "Low", "Moderate", "High"];
export const AT_RISK = new Set(["Fail", "Low"]); // what SPGP warns about: a result below 70
export const CERTAIN = 0.8; // certainty from which a prediction counts as "sure" in the report

/** Band of a real final mark out of 100, with SPGP's cut-offs (55 / 70 / 85). */
export function realBand(total, t = DEFAULT_THRESHOLDS) {
  if (total >= t.high) return "High";
  if (total >= t.moderate) return "Moderate";
  return total >= t.low ? "Low" : "Fail";
}

/** The generated rows as readable objects: [{ ...source, records: [{ no, row, student, course, term, scheme, attendance, marks, total }] }] */
export function decodeDatasets(list = raw) {
  return list.map(({ courses, terms, fields, records, ...meta }) => ({
    ...meta,
    records: records.map(([no, row, student, c, term, attMark, ...rest]) => {
      const [code, name, scheme] = courses[c];
      const ids = fields[scheme];
      const attMax = meta.schemes[scheme].find((i) => i.id === "att").max;
      return {
        no, row, student, course: code, courseName: name, term: terms[term], scheme,
        attendanceMark: attMark,
        attendance: (attMark / attMax) * 100, // share of the classes attended
        marks: { ...Object.fromEntries(ids.map((id, i) => [id, rest[i]])), att: attMark },
        total: rest[ids.length],
      };
    }),
  }));
}

export const recordLabel = (dataset, record) => `${dataset.prefix}${record.no}`;

/** What the engine receives for one record: percentages of the parts known before the final exam. */
export function recordInput(dataset, record, { absenceRule = true, knownItems = null } = {}) {
  const items = dataset.schemes[record.scheme];
  const marks = {};
  for (const it of items) {
    const known = knownItems ? knownItems.includes(it.id) : it.known;
    const v = record.marks[it.id];
    marks[it.id] = known && Number.isFinite(v) ? (v / it.max) * 100 : null;
  }
  return { input: { attendance: absenceRule ? record.attendance : 100, marks, prerequisites: [] }, config: { items, thresholds: { ...DEFAULT_THRESHOLDS } } };
}

export function predictRecord(dataset, record, options) {
  const { input, config } = recordInput(dataset, record, options);
  return predict(input, config);
}

/**
 * Predict every record of a dataset and compare with the real final marks.
 * absenceRule: true  = as SPGP runs at AlMaarefa (marks and the 15 / 25 % absence rule)
 *              false = marks only
 */
export function evaluateDataset(dataset, { absenceRule = true } = {}) {
  const matrix = Object.fromEntries(BANDS.map((r) => [r, Object.fromEntries(BANDS.map((p) => [p, 0]))])); // matrix[real][predicted]
  const out = { n: 0, right: 0, near: 0, below: 0, belowFlagged: 0, above: 0, aboveFlagged: 0, sure: 0, sureRight: 0, unsure: 0, unsureRight: 0, matrix, rows: [] };
  for (const record of dataset.records) {
    const prediction = predictRecord(dataset, record, { absenceRule });
    const real = realBand(record.total);
    const right = prediction.category === real;
    const flagged = AT_RISK.has(prediction.category);
    out.n++;
    out.right += right;
    out.near += Math.abs(BANDS.indexOf(prediction.category) - BANDS.indexOf(real)) <= 1;
    if (AT_RISK.has(real)) { out.below++; out.belowFlagged += flagged; } else { out.above++; out.aboveFlagged += flagged; }
    if (prediction.fuzzy.certainty >= CERTAIN) { out.sure++; out.sureRight += right; } else { out.unsure++; out.unsureRight += right; }
    matrix[real][prediction.category]++;
    out.rows.push({ record, prediction, real, right });
  }
  return out;
}

/** Problems in a list of datasets that came over the network; an empty list means it can be used. */
export function datasetProblems(list) {
  const problems = [];
  if (!Array.isArray(list) || !list.length) return ["no datasets"];
  for (const d of list) {
    if (!d?.id || !d.schemes || !Array.isArray(d.records) || !d.records.length) { problems.push(`${d?.id || "?"}: incomplete`); continue; }
    if (!d.doi || !d.licence || !d.authors) problems.push(`${d.id}: source missing`);
    const bad = d.records.filter((r) => !d.schemes[r.scheme] || !Number.isFinite(r.attendance) || r.attendance < 0 || r.attendance > 100 || !Number.isFinite(r.total));
    if (bad.length) problems.push(`${d.id}: ${bad.length} unusable records`);
  }
  return problems;
}
