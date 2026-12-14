// ---------------------------------------------------------------------------
// Course catalogue: AlMaarefa University, BSc Computer Science study plan.
//
// Sources (checked 5 Dec 2026):
//   - codes, English names and levels: the study plan in the student portal
//     (screenshot supplied by the team);
//   - credit hours and prerequisites: the official programme page
//     https://www.um.edu.sa/en/applied-sciences/computer-science-2/
//     (138 credit hours: 130 required + 8 from the university electives).
//   prereqs = courses marked (س) on the official plan: must be passed first;
//   coreqs  = courses marked (م): may be taken in the same semester.
//
// assessed: false -> practical training and the graduation projects. They are
// not graded with a midterm and a final, so the engine makes no prediction.
//
// Final-exam marks (department list, received 6 Dec 2026). Every graded course
// has a midterm out of 20 and a final exam out of 40, except:
//   FINAL_30          final exam out of 30: PHYS 102, COMP 470, COMP 444
//   FINAL_PROJECT_40  no final exam; a final PROJECT out of 40 instead: ENTR 101
// Instructors can still change any course in Grading & rules.
// ---------------------------------------------------------------------------

export const PLAN_SOURCE = "https://www.um.edu.sa/en/applied-sciences/computer-science-2/";

export const FINAL_30 = new Set(["PHYS 102", "COMP 470", "COMP 444"]);
export const FINAL_PROJECT_40 = new Set(["ENTR 101"]);

const c = (code, name, level, credits, extra = {}) => ({ code, name, level, credits, prereqs: [], coreqs: [], elective: false, assessed: true, ...extra });

export const COURSES = [
  // Level 1
  c("ARAB 101", "Arabic Language I", 1, 2, { elective: true }),
  c("COMP 100", "Computer Essentials", 1, 3),
  c("ENGL 101", "General English I", 1, 5),
  c("ISLM 101", "Islamic Culture", 1, 2, { elective: true }),
  c("MATH 101", "Calculus I", 1, 3),
  c("PHYS 101", "General Physics", 1, 3),
  // Level 2
  c("ARAB 103", "Arabic Language II", 2, 2, { elective: true }),
  c("CHEM 101", "General Chemistry", 2, 4),
  c("COMP 111", "Computer Programming I", 2, 3, { coreqs: ["COMP 100"] }),
  c("ENGL 102", "General English II", 2, 5, { prereqs: ["ENGL 101"] }),
  c("ENGL 105", "English for Computing", 2, 3, { prereqs: ["ENGL 101"] }),
  c("MATH 102", "Calculus II", 2, 3, { prereqs: ["MATH 101"] }),
  // Level 3
  c("BUSN 201", "Introduction to Business", 3, 3),
  c("COMM 201", "Communication Skills", 3, 2),
  c("COMP 112", "Computer Programming II", 3, 3, { prereqs: ["COMP 111"] }),
  c("COMP 221", "Computer Organization and Architecture", 3, 3, { prereqs: ["COMP 111"], coreqs: ["COMP 112"] }),
  c("MATH 251", "Discrete Mathematics", 3, 3, { prereqs: ["MATH 102"] }),
  c("PHYS 102", "General Physics II", 3, 3, { prereqs: ["PHYS 101"] }),
  c("ENTR 101", "Entrepreneurship", 3, 2, { elective: true }),
  // Level 4
  c("COMP 211", "Data Structures", 4, 3, { prereqs: ["COMP 112"] }),
  c("COMP 212", "Computer Algorithms Analysis and Design", 4, 3, { prereqs: ["COMP 112"], coreqs: ["COMP 211"] }),
  c("COMP 225", "Operating Systems", 4, 3, { prereqs: ["COMP 112"], coreqs: ["COMP 211"] }),
  c("COMP 229", "Visual Programming", 4, 3, { prereqs: ["COMP 112"], coreqs: ["COMP 211"] }),
  c("STAT 103", "Statistical Methods", 4, 3),
  // Level 5
  c("BUSN 301", "Marketing Principles", 5, 3, { prereqs: ["BUSN 201"] }),
  c("COMP 321", "Computer Networks", 5, 3, { prereqs: ["COMP 211"] }),
  c("COMP 322", "Computer Networks Lab", 5, 2, { prereqs: ["COMP 211"], coreqs: ["COMP 321"] }),
  c("COMP 351", "Database Systems Concepts", 5, 3, { prereqs: ["COMP 211"] }),
  c("ISLM 103", "Economic System in Islam", 5, 2, { elective: true }),
  c("MATH 301", "Calculus III", 5, 3, { prereqs: ["MATH 102"] }),
  // Level 6
  c("COMP 331", "Concepts of Programming Languages", 6, 3, { prereqs: ["COMP 212"] }),
  c("COMP 341", "Software Engineering", 6, 3, { prereqs: ["COMP 211"] }),
  c("COMP 342", "Software Engineering Lab", 6, 2, { prereqs: ["COMP 211"], coreqs: ["COMP 341"] }),
  c("COMP 352", "Database Systems: Design and Implementation", 6, 3, { prereqs: ["COMP 351"] }),
  c("COMP 353", "Database Systems: Administration and Management", 6, 2, { prereqs: ["COMP 351"] }),
  c("ISLM 303", "Contemporary Jurisprudential Technological Issues", 6, 2),
  c("PSYC 201", "Introduction to Psychology", 6, 3),
  // Level 7
  c("COMP 423", "Distributed Systems", 7, 3, { prereqs: ["COMP 225", "COMP 321"] }),
  c("COMP 470", "Computer Graphics", 7, 3, { prereqs: ["COMP 211", "COMP 212"] }),
  c("COMP 491", "Selected Topics in Computer Science", 7, 3, { prereqs: ["COMP 225", "COMP 321", "COMP 341", "COMP 353"] }),
  c("COMP 492", "Practical Training", 7, 3, { assessed: false }),
  c("COMP 496", "Graduation Project I", 7, 3, { assessed: false, prereqAnyOf: ["COMP 341", "COMP 342"] }),
  c("MATH 441", "Linear Algebra", 7, 3, { prereqs: ["MATH 301"] }),
  // Level 8
  c("COMP 425", "Information Security", 8, 3, { prereqs: ["COMP 225", "COMP 321"] }),
  c("COMP 426", "Internet Technologies and Web Design", 8, 4, { prereqs: ["COMP 225", "COMP 321", "COMP 352"] }),
  c("COMP 444", "Software Project Management and Quality Assurance", 8, 3, { prereqs: ["COMP 341"] }),
  c("COMP 498", "Graduation Project II", 8, 4, { assessed: false, prereqs: ["COMP 496"] }),
  c("ETHC 431", "Ethics in Computing", 8, 2),
];

export const COURSE_BY_CODE = Object.fromEntries(COURSES.map((x) => [x.code, x]));
export const ASSESSED_COURSES = COURSES.filter((x) => x.assessed);

export const courseName = (code) => COURSE_BY_CODE[code]?.name || code;
export const coursesAtLevel = (level, { assessedOnly = true } = {}) => COURSES.filter((x) => x.level === level && (!assessedOnly || x.assessed));

/** Prerequisite grades for one course, looked up in a student's transcript (code -> final mark /100). */
export function prerequisiteGrades(code, transcript = {}) {
  const course = COURSE_BY_CODE[code];
  if (!course) return [];
  return course.prereqs.map((p) => ({ code: p, name: courseName(p), grade: typeof transcript[p] === "number" ? transcript[p] : null }));
}

/** Sanity checks used by the unit tests (and handy when the plan changes). */
export function catalogueProblems() {
  const problems = [];
  for (const x of COURSES) {
    for (const p of [...x.prereqs, ...x.coreqs, ...(x.prereqAnyOf || [])]) {
      if (!COURSE_BY_CODE[p]) problems.push(`${x.code}: unknown requisite ${p}`);
      else if (x.prereqs.includes(p) && COURSE_BY_CODE[p].level >= x.level) problems.push(`${x.code}: prerequisite ${p} is not in an earlier level`);
    }
  }
  return problems;
}
