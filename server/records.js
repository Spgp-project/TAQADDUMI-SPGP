// ---------------------------------------------------------------------------
// The real, anonymised student records in MySQL. They have tables of their own (real_*), with the
// author, the DOI and the licence of each dataset, and never mix with the accounts of SPGP.
// The server only hands them out; the predictions on them are made in the page.
// ---------------------------------------------------------------------------
import { decodeDatasets } from "../src/data/realRecords.js";

/** Load the two datasets (replaces what is there). */
export async function writeRealRecords(q) {
  const counts = {};
  await q.query("DELETE FROM real_datasets"); // items, records and marks go with it
  for (const [position, d] of decodeDatasets().entries()) {
    await q.query("INSERT INTO real_datasets (id, university, country, short, prefix, subject, authors, year, title, doi, licence, licence_url, md5, published_records, published_students, changes, position) VALUES (?)", [
      [d.id, d.university, d.country, d.short, d.prefix, d.subject, d.authors, d.year, d.title, d.doi, d.licence, d.licenceUrl, d.md5, d.published.records, d.published.students, d.changes, position],
    ]);
    await q.query("INSERT INTO real_items (dataset, scheme, item_id, name, kind, max, known, position) VALUES ?", [
      Object.entries(d.schemes).flatMap(([scheme, items]) => items.map((i, n) => [d.id, scheme, i.id, i.name, i.kind, i.max, i.known, n])),
    ]);
    await q.query("INSERT INTO real_records (dataset, no, source_row, student, course, course_name, term, scheme, final_mark) VALUES ?", [
      d.records.map((r) => [d.id, r.no, r.row, r.student, r.course, r.courseName, r.term, r.scheme, r.total]),
    ]);
    const marks = d.records.flatMap((r) => Object.entries(r.marks).filter(([, v]) => Number.isFinite(v)).map(([item, v]) => [d.id, r.no, item, v]));
    await q.query("INSERT INTO real_marks (dataset, no, item_id, obtained) VALUES ?", [marks]);
    counts[d.id] = d.records.length;
  }
  return counts;
}

/** The datasets in the same shape as decodeDatasets() in src/data/realRecords.js. */
export async function readRealRecords(q) {
  const sets = await q.query("SELECT * FROM real_datasets ORDER BY position");
  const items = await q.query("SELECT dataset, scheme, item_id AS id, name, kind, max, known FROM real_items ORDER BY dataset, scheme, position");
  const marks = new Map();
  for (const m of await q.query("SELECT dataset, no, item_id, obtained FROM real_marks")) {
    const key = `${m.dataset}|${m.no}`;
    if (!marks.has(key)) marks.set(key, {});
    marks.get(key)[m.item_id] = m.obtained;
  }
  const records = await q.query("SELECT dataset, no, source_row, student, course, course_name, term, scheme, final_mark FROM real_records ORDER BY dataset, no");
  return sets.map((d) => {
    const schemes = {};
    for (const i of items) if (i.dataset === d.id) (schemes[i.scheme] ||= []).push({ id: i.id, name: i.name, kind: i.kind, max: i.max, known: Boolean(i.known) });
    const attMax = Object.fromEntries(Object.entries(schemes).map(([k, list]) => [k, list.find((i) => i.id === "att")?.max]));
    return {
      id: d.id, university: d.university, country: d.country, short: d.short, prefix: d.prefix, subject: d.subject,
      authors: d.authors, year: d.year, title: d.title, doi: d.doi, licence: d.licence, licenceUrl: d.licence_url, md5: d.md5,
      published: { records: d.published_records, students: d.published_students }, changes: d.changes, schemes,
      records: records.filter((r) => r.dataset === d.id).map((r) => {
        const m = marks.get(`${d.id}|${r.no}`) || {};
        return {
          no: r.no, row: r.source_row, student: r.student, course: r.course, courseName: r.course_name, term: r.term, scheme: r.scheme,
          attendanceMark: m.att, attendance: (m.att / attMax[r.scheme]) * 100,
          marks: Object.fromEntries(schemes[r.scheme].filter((i) => m[i.id] !== undefined).map((i) => [i.id, m[i.id]])),
          total: r.final_mark,
        };
      }),
    };
  });
}
