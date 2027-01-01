// Attendance file of the university portal (src/data/portalCsv.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAttendanceFile, splitCsv, parsePercent, findCourse, batchesByCourse, EXAMPLE, MAX_LINES } from "../src/data/portalCsv.js";
import { seedAccounts } from "../src/data/accounts.js";

const accounts = seedAccounts();
const check = (text, allowedCourses = null) => checkAttendanceFile(text, { accounts, allowedCourses });
const H = "University ID,Course code,Absence percentage\n";

test("a good file: absence becomes attendance, equal values are left alone", () => {
  const r = check(`${H}4410123,COMP 341,30\n4410123,COMP 342,7\n4410087,COMP 470,3.5%\n`);
  assert.deepEqual(r.changes.map((c) => [c.line, c.studentId, c.course, c.from, c.to]), [[2, "4410123", "COMP 341", 78, 70], [4, "4410087", "COMP 470", 97, 96.5]]);
  assert.equal(r.unchanged, 1); // COMP 342 is at 93 % already
  assert.equal(r.rejected.length, 0);
  assert.equal(r.lines, 3);
});

test("the example file that the page offers can be read", () => {
  const r = check(EXAMPLE);
  assert.ok(!r.error);
  assert.equal(r.rejected.length, 0);
});

test("every unusable line is listed with its number and the reason", () => {
  const r = check(`${H}999,COMP 341,5\n4410123,COMP 999,5\n4410123,COMP 341,101\n4410123,COMP 341,-1\n4410123,COMP 341,abc\n4410123,COMP 341,\n,COMP 341,5\n4410123,,5\n4410201,COMP 341,5\n4410123,COMP 341,20\n`);
  assert.deepEqual(r.rejected.map((x) => x.line), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const say = (n) => r.rejected.find((x) => x.line === n).reason;
  assert.match(say(2), /no student has the ID 999/);
  assert.match(say(3), /not in the catalogue/);
  assert.match(say(4), /outside 0 to 100/);
  assert.match(say(5), /outside 0 to 100/);
  assert.match(say(6), /not a number/);
  assert.match(say(7), /absence percentage is missing/);
  assert.match(say(8), /university ID is missing/);
  assert.match(say(9), /course code is missing/);
  assert.match(say(10), /not enrolled in COMP 341/);
  assert.deepEqual(r.changes.map((c) => c.line), [11]);
});

test("the same student and course twice: an equal value is ignored, different values reject both lines", () => {
  const same = check(`${H}4410123,COMP 341,30\n4410123,COMP 341,30\n`);
  assert.equal(same.changes.length, 1);
  assert.match(same.rejected[0].reason, /repeats line 2/);
  const differ = check(`${H}4410123,COMP 341,30\n4410123,COMP 341,10\n`);
  assert.equal(differ.changes.length, 0);
  assert.deepEqual(differ.rejected.map((x) => x.line), [2, 3]);
});

test("an instructor can change only the courses taught", () => {
  const r = check(`${H}4410123,COMP 341,30\n4410123,COMP 352,30\n`, ["COMP 341"]);
  assert.deepEqual(r.changes.map((c) => c.course), ["COMP 341"]);
  assert.match(r.rejected[0].reason, /not one of your courses/);
});

test("other ways to write the same file: order, separators, quotes, Arabic names and digits, Windows line ends", () => {
  const expected = [["4410123", "COMP 341", 70]];
  const read = (t) => check(t).changes.map((c) => [c.studentId, c.course, c.to]);
  assert.deepEqual(read("\ufeffCourse;Name;Absence %;Student ID\r\ncomp341;\"Al-Shehri; Abdulaziz\";30%;4410123\r\n"), expected);
  assert.deepEqual(read("ID\tCourse code\tAbsence\n4410123\tCOMP-341\t30\n"), expected);
  assert.deepEqual(read("الرقم الجامعي,رمز المقرر,نسبة الغياب\n٤٤١٠١٢٣,COMP ٣٤١,٣٠٪\n"), expected);
});

test("a file without the needed columns, or without lines, is refused as a whole", () => {
  assert.match(check("").error, /empty/);
  assert.match(check("name,mark\nA,5\n").error, /Not found: "University ID", "Course code", "Absence percentage"/);
  assert.match(check(H).error, /no students/);
  assert.match(check(H + "4410123,COMP 341,1\n".repeat(MAX_LINES + 1)).error, /at most/);
});

test("small helpers", () => {
  assert.deepEqual(splitCsv('a,"b ""c"", d"\n\n1,2', ",").map((r) => [r.line, r.cells]), [[1, ["a", 'b "c", d']], [3, ["1", "2"]]]);
  assert.deepEqual(["12", "12.5 %", "12,5", "1e3", "", "12 13"].map(parsePercent), [12, 12.5, 12.5, null, null, null]);
  assert.deepEqual(["comp 341", "MATH301", "COMP 999", "341"].map(findCourse), ["COMP 341", "MATH 301", null, null]);
  const b = batchesByCourse([{ studentId: "1", course: "A", kind: "attendance", to: 1 }, { studentId: "2", course: "B", kind: "attendance", to: 2 }, { studentId: "3", course: "A", kind: "attendance", to: 3 }], "n");
  assert.deepEqual(b.map((x) => [x.course, x.changes.length, x.changes[0].note]), [["A", 2, "n"], ["B", 1, "n"]]);
});
