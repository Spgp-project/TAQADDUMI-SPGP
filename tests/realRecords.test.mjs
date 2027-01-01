// The real student records, and the results that the report gives for them (Section 5.1.3, Table 5.7).
// If the engine or the records ever change, these numbers change too, and the report must follow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeDatasets, evaluateDataset, predictRecord, recordInput, realBand, datasetProblems, recordLabel } from "../src/data/realRecords.js";

const sets = Object.fromEntries(decodeDatasets().map((d) => [d.id, d]));
const numbers = (e) => [e.right, e.near, e.belowFlagged, e.below, e.aboveFlagged, e.above, e.sureRight, e.sure, e.unsureRight, e.unsure];

test("679 records of 419 students from Daffodil and 192 from Nebraska, each with its source and licence", () => {
  assert.equal(sets.daffodil.records.length, 679);
  assert.equal(new Set(sets.daffodil.records.map((r) => r.student)).size, 419);
  assert.equal(sets.nebraska.records.length, 192);
  for (const d of Object.values(sets)) {
    assert.match(d.doi, /^10\.5281\/zenodo\.\d+$/);
    assert.equal(d.licence, "CC BY 4.0");
    assert.ok(d.changes.length > 40 && d.authors && d.title);
  }
  assert.deepEqual(datasetProblems(Object.values(sets)), []);
});

test("no name, email or student code of the publisher is in the records", () => {
  const text = JSON.stringify(Object.values(sets).map((d) => d.records));
  assert.doesNotMatch(text, /STU-|@|"F\d\d"|"NF/);
  assert.deepEqual(Object.keys(sets.daffodil.records[0]), ["no", "row", "student", "course", "courseName", "term", "scheme", "attendanceMark", "attendance", "marks", "total"]);
});

test("the parts of a mark scheme add up to 100", () => {
  for (const d of Object.values(sets)) for (const items of Object.values(d.schemes)) assert.equal(items.reduce((a, i) => a + i.max, 0), 100);
});

test("the engine never receives the final exam or the final mark", () => {
  for (const d of Object.values(sets)) for (const r of d.records) {
    const { input } = recordInput(d, r);
    assert.equal(input.marks.final, null);
    assert.equal(input.marks.att, null);
    assert.ok(!JSON.stringify(input).includes("total"));
  }
});

test("bands of the real final mark: 55, 70 and 85 belong to the higher band", () => {
  assert.deepEqual([0, 54.99, 55, 69.99, 70, 84.99, 85, 100].map((v) => realBand(v)), ["Fail", "Fail", "Low", "Low", "Moderate", "Moderate", "High", "High"]);
});

test("marks only: 435 of 679 and 156 of 192 predicted bands are the real ones", () => {
  assert.deepEqual(numbers(evaluateDataset(sets.daffodil, { absenceRule: false })), [435, 672, 423, 440, 96, 239, 301, 435, 134, 244]);
  assert.deepEqual(numbers(evaluateDataset(sets.nebraska, { absenceRule: false })), [156, 191, 13, 20, 0, 172, 102, 109, 54, 83]);
});

test("with AlMaarefa's absence rule, as SPGP runs: 304 of 679 and 139 of 192", () => {
  assert.deepEqual(numbers(evaluateDataset(sets.daffodil, { absenceRule: true })), [304, 614, 432, 440, 155, 239, 203, 454, 101, 225]);
  assert.deepEqual(numbers(evaluateDataset(sets.nebraska, { absenceRule: true })), [139, 175, 19, 20, 27, 172, 91, 114, 48, 78]);
});

test("the table of predicted and real bands adds up", () => {
  const e = evaluateDataset(sets.daffodil, { absenceRule: false });
  const row = (b) => Object.values(e.matrix[b]).reduce((a, v) => a + v, 0);
  assert.deepEqual(["Fail", "Low", "Moderate", "High"].map(row), [151, 289, 229, 10]);
});

test("one record by hand: D1 has 29 of 50 marks before the final and was absent for 77.4% of the classes", () => {
  const r = sets.daffodil.records[0];
  assert.equal(recordLabel(sets.daffodil, r), "D1");
  assert.equal(Math.round((100 - r.attendance) * 10) / 10, 77.4);
  const marksOnly = predictRecord(sets.daffodil, r, { absenceRule: false });
  assert.equal(marksOnly.standing, 58);
  assert.equal(marksOnly.category, "Low");
  assert.equal(predictRecord(sets.daffodil, r).category, "Fail");
});

test("damaged records from a server are noticed", () => {
  assert.deepEqual(datasetProblems([]), ["no datasets"]);
  assert.equal(datasetProblems([{ ...sets.nebraska, records: [{ ...sets.nebraska.records[0], attendance: 130 }] }]).length, 1);
  assert.equal(datasetProblems([{ ...sets.nebraska, doi: "" }]).length, 1);
});
