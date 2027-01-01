// ---------------------------------------------------------------------------
// From Moodle's answer to a list of changes that a person can check. Pure functions: nothing is
// fetched and nothing is saved here.
//
// Matching, in this order:
//   people   Moodle "ID number" = university ID; then the same username; then the same email.
//   items    by hand, once per course: the instructor says which Moodle item belongs to which SPGP
//            item. suggestItem() only fills in a first guess.
//
// Several Moodle items can feed one SPGP item (Quiz 1 and Quiz 2 -> Quizzes). Their marks are added
// and divided by the sum of their maxima, so a quiz out of 20 counts twice as much as one out of 10.
// Items without a mark are left out of that sum. A mark that Moodle hides from the student is never
// imported, because SPGP would show it to the student.
// ---------------------------------------------------------------------------
import { toPct } from "../src/data/grades.js";

const text = (html) => String(html ?? "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const low = (s) => String(s || "").trim().toLowerCase();

/**
 * Why a Moodle item cannot feed an SPGP item, or null if it can.
 * An item marked with words ("Poor, Fair, Good") starts at 1 and its range is words. Its `scaleid` is no
 * help: Moodle 4.5 returns the outcome's id there (grade/report/user/classes/report/user.php, line 620).
 * Found with the live test on a real site.
 */
function unusable(item) {
  if (item.itemtype === "course") return "course total";
  const range = text(item.rangeformatted).replace(/&[a-z]+;/g, " ");
  if (item.scaleid || (item.grademin === 1 && range && !/\d/.test(range))) return "uses words instead of marks";
  if (!(item.grademax > (item.grademin ?? 0))) return "has no maximum";
  return null;
}

/** The grade items of a Moodle course, in the order of Moodle's report. */
export function listMoodleItems(usergrades) {
  const seen = new Map();
  for (const u of usergrades) {
    for (const i of u.gradeitems || []) {
      if (seen.has(i.id)) {
        if (Number.isFinite(i.graderaw)) seen.get(i.id).marks++;
        continue;
      }
      const reason = unusable(i);
      seen.set(i.id, {
        id: i.id,
        name: text(i.itemname) || (i.itemtype === "category" ? "Category total" : i.itemtype === "course" ? "Course total" : `Item ${i.id}`),
        type: i.itemtype === "mod" ? i.itemmodule : i.itemtype,
        max: reason ? null : i.grademax - (i.grademin || 0),
        marks: Number.isFinite(i.graderaw) ? 1 : 0,
        unusable: reason,
      });
    }
  }
  return [...seen.values()];
}

/** A first guess for the matching: the same name, else a word in the name, else the kind of Moodle activity. */
export function suggestItem(moodleItem, items) {
  if (moodleItem.unusable) return "";
  const name = low(moodleItem.name);
  const byName = items.find((i) => low(i.name) === name);
  if (byName) return byName.id;
  const kindOf = /mid-?\s?term/.test(name) ? "midterm"
    : /\bfinal\b.*project|project.*\bfinal\b/.test(name) ? "project"
    : /\bfinal\b/.test(name) ? "final"
    : /\bquiz/.test(name) ? "quiz"
    : /\bassign|homework/.test(name) ? "assignment"
    : /\bproject/.test(name) ? "project"
    : /\blab/.test(name) ? "lab"
    : /\bactivit|participat/.test(name) ? "activity"
    : moodleItem.type === "quiz" ? "quiz"
    : moodleItem.type === "assign" ? "assignment"
    : null;
  return items.find((i) => i.kind === kindOf)?.id || "";
}

function matchPerson(entry, person, students) {
  const id = low(entry.useridnumber || person?.idNumber);
  if (id) {
    const s = students.find((a) => low(a.id) === id);
    return s ? { student: s, by: "ID number" } : null; // an ID that SPGP does not know must not be overruled by a username
  }
  const byUsername = person?.username && students.find((a) => low(a.username) === low(person.username));
  if (byUsername) return { student: byUsername, by: "username" };
  const byEmail = person?.email && students.find((a) => low(a.email) === low(person.email));
  return byEmail ? { student: byEmail, by: "email" } : null;
}

/**
 * What "Update from Moodle" would change in one course.
 *   usergrades  answer of gradereport_user_get_grade_items; Moodle lists only people who are graded, so no teachers
 *   people      from core_enrol_get_enrolled_users
 *   mapping     { moodleItemId: spgpItemId }
 *   accounts    SPGP accounts; course, items: the SPGP course and its grade items
 */
export function previewMoodle({ usergrades, people = [], mapping, accounts, course, items }) {
  const students = accounts.filter((a) => a.role === "student" && a.enrollments?.[course]);
  const personById = new Map(people.map((p) => [p.id, p]));
  const itemById = Object.fromEntries(items.map((i) => [i.id, i]));
  const changes = [];
  const notes = []; // { person, text }: shown to the instructor
  const matched = new Map(); // SPGP id -> Moodle name
  let unchanged = 0, hidden = 0, capped = 0;

  for (const entry of usergrades) {
    const person = personById.get(entry.userid);
    const name = text(entry.userfullname) || person?.name || `Moodle user ${entry.userid}`;
    const m = matchPerson(entry, person, students);
    if (!m) {
      const idText = entry.useridnumber || person?.idNumber;
      notes.push({ person: name, text: `no student of ${course} in SPGP has ${idText ? `the ID ${idText}` : "this username or email"}; skipped` });
      continue;
    }
    if (matched.has(m.student.id)) {
      notes.push({ person: name, text: `also matches ${m.student.name} (${m.student.id}), who was already found in Moodle as ${matched.get(m.student.id)}; skipped` });
      continue;
    }
    matched.set(m.student.id, name);
    if (m.by !== "ID number") notes.push({ person: name, text: `has no ID number in Moodle; matched to ${m.student.name} (${m.student.id}) by ${m.by}` });

    const sums = {}; // spgpItemId -> { got, max, parts }
    for (const gi of entry.gradeitems || []) {
      const target = mapping[gi.id];
      if (!target || !itemById[target] || unusable(gi)) continue;
      if (!Number.isFinite(gi.graderaw)) continue; // not marked yet
      if (gi.gradeishidden || gi.gradehiddenbydate) { hidden++; continue; }
      const min = gi.grademin || 0;
      const s = (sums[target] ||= { got: 0, max: 0, parts: [] });
      s.got += gi.graderaw - min;
      s.max += gi.grademax - min;
      s.parts.push(text(gi.itemname) || "Category total");
    }
    for (const it of items) {
      const s = sums[it.id];
      if (!s) continue;
      let to = toPct(s.got, s.max);
      if (to > 100) { to = 100; capped++; }
      if (to < 0) to = 0;
      const from = m.student.enrollments[course].marks?.[it.id] ?? null;
      // Half a hundredth of a percent is rounding, not a new mark.
      if (from !== null && Math.abs(from - to) < 0.015) { unchanged++; continue; }
      changes.push({ studentId: m.student.id, studentName: m.student.name, kind: "mark", itemId: it.id, itemName: it.name, max: it.max, from, to, note: `from Moodle: ${s.parts.join(" + ")}`.slice(0, 200) });
    }
  }
  const absent = students.filter((s) => !matched.has(s.id)).map((s) => ({ id: s.id, name: s.name }));
  return { changes, unchanged, hidden, capped, notes, absent, people: matched.size };
}
