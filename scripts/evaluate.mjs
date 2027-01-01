// ---------------------------------------------------------------------------
// npm run evaluate                       (on Windows: npm.cmd run evaluate)
// npm run evaluate -- --csv results.csv  also writes one line per record, for data/compare_models.py
//
// Repeats the test of the predictions on the real student records and prints the results, so that
// anybody can check the numbers in Section 5.1.3 of the report. Needs no server, database or AI model.
// The Granada records may not be shared in changed form, so they are not in the project; the report
// says how they were used.
// ---------------------------------------------------------------------------
import { writeFileSync } from "node:fs";
import { decodeDatasets, evaluateDataset, recordLabel, CERTAIN } from "../src/data/realRecords.js";
import { log } from "../src/log.js";

log.setConsoleLevel("warn");
const file = process.argv[process.argv.indexOf("--csv") + 1];
const rows = ["dataset,record,student,standing,absence,real,engine_marks,certainty_marks,engine_rule,certainty_rule"];
const share = (a, b) => `${((100 * a) / b).toFixed(1).padStart(5)}%  (${a} of ${b})`;
for (const d of decodeDatasets()) {
  console.log(`\n${d.university}, ${d.country}: ${d.records.length} records of ${new Set(d.records.map((r) => r.student)).size} students`);
  console.log(`Source: ${d.authors} (${d.year}), https://doi.org/${d.doi}, ${d.licence}`);
  const a = evaluateDataset(d, { absenceRule: false }), b = evaluateDataset(d, { absenceRule: true });
  const line = (name, f) => console.log(`  ${name.padEnd(46)} ${share(...f(a)).padEnd(26)} ${share(...f(b))}`);
  console.log(`  ${"".padEnd(46)} ${"Marks only".padEnd(26)} With AlMaarefa's absence rule`);
  line("Predicted the real band", (e) => [e.right, e.n]);
  line("Right or one band away", (e) => [e.near, e.n]);
  line("Ended below 70 and flagged as Low or Fail", (e) => [e.belowFlagged, e.below]);
  line("Ended at 70 or above but flagged", (e) => [e.aboveFlagged, e.above]);
  line(`Right when the certainty is ${CERTAIN.toFixed(2)} or more`, (e) => [e.sureRight, e.sure]);
  line(`Right when the certainty is below ${CERTAIN.toFixed(2)}`, (e) => [e.unsureRight, e.unsure]);
  a.rows.forEach(({ record: r, prediction: p, real }, i) => {
    // the exact standing; the prediction holds it rounded to one decimal
    const known = d.schemes[r.scheme].filter((x) => x.known);
    const standing = (100 * known.reduce((t, x) => t + Math.min(r.marks[x.id], x.max), 0)) / known.reduce((t, x) => t + x.max, 0);
    const q = b.rows[i].prediction;
    rows.push([d.short, recordLabel(d, r), r.student, standing, 100 - r.attendance, real, p.category, p.fuzzy.certainty, q.category, q.fuzzy.certainty].join(","));
  });
}
if (process.argv.includes("--csv")) {
  if (!file) throw new Error("Give a file name after --csv");
  writeFileSync(file, `${rows.join("\n")}\n`);
  console.log(`\n${rows.length - 1} records written to ${file}`);
}
console.log();
