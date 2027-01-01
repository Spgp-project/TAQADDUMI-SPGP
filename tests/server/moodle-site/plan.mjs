// What the Moodle test site must hold: the three courses of the demonstration instructor Dr. Maha,
// her students, and marks that differ from SPGP's in known ways. Written as JSON for seed.php, and
// imported by the live test, which then knows what the preview has to show.
//
//   node tests/server/moodle-site/plan.mjs > plan.json
import { pathToFileURL } from "node:url";
import { seedAccounts } from "../../../src/data/accounts.js";
import { initialCourseConfigs, toRaw } from "../../../src/data/grades.js";
import { courseName } from "../../../src/data/courses.js";
import { FUNCTIONS } from "../../../server/moodle.js";

export const COURSES = ["COMP 341", "COMP 342", "COMP 470"];

export function buildPlan() {
  const configs = initialCourseConfigs();
  const students = seedAccounts().filter((a) => a.role === "student");
  const users = new Map();
  const special = {
    missingFromMoodle: "4410316", // enrolled in no Moodle course: SPGP must report it, not guess
    noIdNumber: "4410315", // Moodle has no ID number for this student: matched by the username
    hiddenGrade: "4410123", // Abdulaziz: his midterm is hidden in Moodle, so it must not be imported
    changedMark: "4410087", // Sara
  };
  const courses = COURSES.map((code, n) => {
    const items = configs[code].items;
    const enrolled = students.filter((s) => s.enrollments[code]);
    const here = enrolled.filter((s) => s.id !== special.missingFromMoodle);
    for (const s of here) {
      const [firstname, ...rest] = s.name.split(" ");
      users.set(s.id, { key: s.id, username: s.username, email: s.email, firstname, lastname: rest.join(" "), idnumber: s.id === special.noIdNumber ? "" : s.id });
    }
    const raw = (s, id) => toRaw(s.enrollments[code].marks[id], items.find((i) => i.id === id).max);
    const max = (id) => items.find((i) => i.id === id).max;
    const mark = (id, change = () => 0) => here.map((s) => ({ key: s.id, value: Math.min(max(id), Math.max(0, raw(s, id) + change(s))) }));
    const out = {
      shortname: `${code.replace(" ", "")}-F26`,
      fullname: `${code} ${courseName(code)}`,
      idnumber: code.replace(" ", ""),
      students: here.map((s) => s.id),
      items: [
        // Quizzes are kept as two quizzes in Moodle; together they are worth the same percentage as in SPGP,
        // except that every student with an even ID got one more mark in Quiz 2.
        { type: "quiz", name: "Quiz 1", max: 10, marks: here.map((s) => ({ key: s.id, value: s.enrollments[code].marks.quiz / 10 })) },
        { type: "quiz", name: "Quiz 2", max: 20, marks: here.map((s) => ({ key: s.id, value: Math.min(20, s.enrollments[code].marks.quiz / 5 + (Number(s.id) % 2 === 0 ? 1 : 0)) })) },
        { type: "assign", name: "Assignments", max: max("assignment"), marks: mark("assignment") },
        { type: "manual", name: "Class activity", max: max("activity"), marks: mark("activity") },
        { type: "manual", name: "Midterm exam", max: max("midterm"), marks: mark("midterm", (s) => (s.id === special.changedMark ? 1 : 0)).map((m) => ({ ...m, hidden: m.key === special.hiddenGrade })) },
        { type: "manual", name: "Final exam", max: max("final"), marks: [] },
        { type: "scale", name: "Participation impression", marks: here.slice(0, 3).map((s) => ({ key: s.id, value: 2 })) },
      ],
    };
    if (n === 0) {
      users.set("visitor", { key: "visitor", username: "visitor", email: "visitor@example.com", firstname: "Visiting", lastname: "Student", idnumber: "9999999" });
      out.students.push("visitor");
      out.items[2].marks.push({ key: "visitor", value: 10 });
    }
    return out;
  });
  return { functions: FUNCTIONS, users: [...users.values()], courses, special };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(buildPlan(), null, 1));
