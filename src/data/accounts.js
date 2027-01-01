// ---------------------------------------------------------------------------
// Dummy accounts for the prototype (fictional people, real course codes).
// In a real deployment these rows come from the university's identity provider
// and student records system; here they are compiled into the page so the
// demo stays a single file.
//
// NOT real security: passwords are stored in plain text in the browser. The
// prototype mocks the *workflow* (sign-in, role detection, per-user data,
// admin provisioning, instructor grade entry), not the cryptography.
//
// Default passwords: students "student123", instructors "instructor123",
// admin "admin123".
//
// Data shape of a student:
//   enrollments: { "COMP 341": { attendance: 78, marks: { quiz: 52, ... final: null } } }
//      marks are percentages of each grade item (see data/grades.js); null = not assessed
//   transcript:  { "COMP 211": 63, ... }  final marks /100 of courses already passed
//   unassessed:  courses taken this semester that have no midterm/final (no prediction)
// The demo is set in week 9: midterms are marked, finals are not.
// ---------------------------------------------------------------------------
import { STORAGE_KEYS } from "../config.js";
import { COURSES, COURSE_BY_CODE } from "./courses.js";
import { log } from "../log.js";
import { defaultCourseConfig } from "./grades.js";

const PROGRAM = "B.Sc. Computer Science";

const seedAdmins = [{ id: "9001", username: "admin", email: "admin@um.edu.sa", name: "Registrar Admin", role: "admin", password: "admin123" }];

export const seedInstructors = [
  { id: "1001", username: "mohammed", email: "mohammed@um.edu.sa", name: "Dr. Mohammed Al-Gabri", role: "instructor", password: "instructor123", teaching: ["COMP 351", "COMP 352", "COMP 353"] },
  { id: "1002", username: "khalid", email: "khalid@um.edu.sa", name: "Dr. Khalid Al-Qahtani", role: "instructor", password: "instructor123", teaching: ["COMP 321", "COMP 322", "COMP 423"] },
  { id: "1003", username: "maha", email: "maha@um.edu.sa", name: "Dr. Maha Al-Dossari", role: "instructor", password: "instructor123", teaching: ["COMP 341", "COMP 342", "COMP 470"] },
  { id: "1004", username: "fahad", email: "fahad@um.edu.sa", name: "Dr. Fahad Al-Rasheed", role: "instructor", password: "instructor123", teaching: ["COMP 331", "COMP 491", "MATH 441"] },
];

// Electives as placed in the study plan (8 of the 10 elective credits; ENTR 101 not taken).
const ELECTIVES_BY_LEVEL = { 1: ["ARAB 101", "ISLM 101"], 2: ["ARAB 103"], 5: ["ISLM 103"] };

/** Courses a student at `level` takes this semester (assessed ones get predictions). */
export function semesterCourses(level) {
  const required = COURSES.filter((c) => c.level === level && !c.elective).map((c) => c.code);
  return [...required, ...(ELECTIVES_BY_LEVEL[level] || [])];
}
/** Courses already passed before `level` (required + the electives placed in earlier levels). */
function passedCourses(level) {
  const out = [];
  for (let l = 1; l < level; l++) out.push(...semesterCourses(l));
  return out.filter((code) => COURSE_BY_CODE[code]);
}

// Week-9 record: attendance, quizzes, assignments, activity, midterm (percentages); final not yet marked.
const rec = (attendance, quiz, assignment, activity, midterm) => ({ attendance, marks: { quiz, assignment, activity, midterm, final: null } });

/**
 * Seed marks are written as percentages above; here each one is snapped so the
 * RAW mark under the course's default scheme is a multiple of 0.25 (e.g. 10 / 15,
 * 12.75 / 15), as an instructor would actually enter it.
 */
function quarterMarks(code, e) {
  const marks = {};
  for (const it of defaultCourseConfig(code).items) {
    const p = e.marks[it.id];
    marks[it.id] = p === null || p === undefined ? null : Math.round((Math.round((p * it.max) / 25) / 4 / it.max) * 100 * 100) / 100;
  }
  return { attendance: e.attendance, marks };
}
const snapAll = (enrollments) => Object.fromEntries(Object.entries(enrollments).map(([code, e]) => [code, quarterMarks(code, e)]));

function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clampRound = (v, lo = 0, hi = 100) => Math.round(Math.min(hi, Math.max(lo, v)));

/** Passing transcript (60-100) around an ability level, with optional fixed grades. */
function makeTranscript(level, ability, rand, overrides = {}) {
  const t = {};
  for (const code of passedCourses(level)) {
    let g = ability + (rand() - 0.5) * 20;
    if (g < 60) g = 60 + rand() * 6; // a prerequisite must be passed to continue: weak passes land at 60-66
    t[code] = clampRound(g, 60, 100);
  }
  return { ...t, ...overrides };
}

// Four hand-written students with distinct stories.
const named = [
  {
    id: "4410123", username: "abdulaziz", email: "abdulaziz@um.edu.sa", name: "Abdulaziz Al-Shehri", level: 6, ability: 76,
    enrollments: {
      "COMP 331": rec(90, 78, 74, 85, 71),
      "COMP 341": rec(78, 52, 66, 70, 48), // worked example in Chapter 4
      "COMP 342": rec(93, 81, 86, 90, 79),
      "COMP 352": rec(96, 88, 91, 95, 84),
      "COMP 353": rec(84, 64, 70, 80, 62),
      "ISLM 303": rec(97, 90, 92, 95, 88),
      "PSYC 201": rec(72, 70, 75, 60, 68), // 28 % absence
    },
    transcriptOverrides: { "COMP 211": 63, "COMP 212": 77, "COMP 351": 81 },
  },
  {
    id: "4410087", username: "sara", email: "sara@um.edu.sa", name: "Sara Al-Mutairi", level: 7, ability: 92,
    enrollments: {
      "COMP 423": rec(98, 94, 97, 100, 91),
      "COMP 470": rec(97, 90, 93, 95, 88),
      "COMP 491": rec(95, 86, 90, 90, 83),
      "MATH 441": rec(99, 92, 95, 100, 89),
    },
    transcriptOverrides: {},
  },
  {
    id: "4410201", username: "omar", email: "omar@um.edu.sa", name: "Omar Al-Zahrani", level: 5, ability: 66,
    enrollments: {
      "COMP 321": rec(73, 61, 68, 60, 55),
      "COMP 322": rec(80, 58, 62, 70, 49),
      "COMP 351": rec(82, 66, 71, 75, 63),
      "MATH 301": rec(77, 70, 68, 65, 66),
      "BUSN 301": rec(85, 72, 75, 80, 70),
      "ISLM 103": rec(88, 75, 78, 85, 72),
    },
    transcriptOverrides: { "COMP 211": 61, "MATH 102": 64, "BUSN 201": 66 },
  },
  {
    id: "4410156", username: "noura", email: "noura@um.edu.sa", name: "Noura Al-Ghamdi", level: 7, ability: 82,
    enrollments: {
      "COMP 423": rec(88, 74, 80, 85, 72),
      "COMP 470": rec(91, 77, 85, 90, 74),
      "COMP 491": rec(86, 69, 78, 80, 70),
      "MATH 441": rec(93, 83, 88, 95, 80),
    },
    transcriptOverrides: {},
  },
];

const FIRST = ["Faisal", "Reem", "Turki", "Lama", "Saud", "Hana", "Majed", "Dana", "Nawaf", "Jood", "Rayan", "Layan", "Bader", "Shahad", "Ziyad", "Aseel", "Mishal", "Rawan", "Yazeed", "Lulu", "Hamad", "Wajd", "Salman", "Ghada", "Abdullah", "Nouf", "Sultan", "Abeer", "Mansour", "Haifa", "Talal", "Rana", "Waleed", "Mazen", "Hessa", "Rakan", "Bushra", "Osama", "Deema", "Meshari", "Arwa", "Nasser", "Asma", "Hatem", "Afnan"];
const LAST = ["Al-Otaibi", "Al-Anazi", "Al-Harbi", "Al-Dawsari", "Al-Subaie", "Al-Qahtani", "Al-Juhani", "Al-Rashidi", "Al-Amri", "Al-Shammari", "Al-Malki", "Al-Yami"];
export const GENERATED_PER_LEVEL = 15;

function generated() {
  const rand = rng(20261205);
  const out = [];
  let i = 0;
  for (const level of [5, 6, 7]) {
    for (let k = 0; k < GENERATED_PER_LEVEL; k++, i++) {
      const first = FIRST[i % FIRST.length], last = LAST[Math.floor(rand() * LAST.length)];
      const username = `${first.toLowerCase()}${i + 1}`;
      const ability = 45 + rand() * 50;
      const noise = (spread) => (rand() - 0.5) * spread;
      // attendance habit of this student (most attend well; a few drift towards the denial limit)
      const habit = ability > 60 ? 84 + rand() * 16 : 66 + rand() * 29;
      const enrollments = {};
      for (const code of semesterCourses(level)) {
        if (!COURSE_BY_CODE[code]?.assessed) continue;
        enrollments[code] = rec(
          clampRound(habit + noise(10), 55, 100),
          clampRound(ability + noise(24)),
          clampRound(ability + 5 + noise(24)),
          clampRound(ability + 8 + noise(12)),
          clampRound(ability - 3 + noise(24))
        );
      }
      out.push({ id: String(4410300 + i), username, email: `${username}@um.edu.sa`, name: `${first} ${last}`, level, ability, enrollments, transcript: makeTranscript(level, ability, rand) });
    }
  }
  return out;
}

export function seedAccounts() {
  const rand = rng(424242);
  const namedStudents = named.map(({ transcriptOverrides, ...s }) => ({ ...s, transcript: makeTranscript(s.level, s.ability, rand, transcriptOverrides) }));
  const students = [...namedStudents, ...generated()].map(({ ability, ...s }) => ({
    ...s,
    enrollments: snapAll(s.enrollments),
    role: "student",
    program: `${PROGRAM}, level ${s.level}`,
    password: "student123",
    active: true,
    unassessed: semesterCourses(s.level).filter((code) => COURSE_BY_CODE[code] && !COURSE_BY_CODE[code].assessed),
  }));
  return [...seedAdmins.map((a) => ({ ...a, active: true })), ...seedInstructors.map((x) => ({ ...x, active: true })), ...students];
}

// Shown on the login screen so examiners can try each role.
export const DEMO_ACCOUNTS = [
  { role: "student", name: "Abdulaziz Al-Shehri", id: "4410123", username: "abdulaziz", email: "abdulaziz@um.edu.sa", password: "student123", note: "level 6, mixed results, one course at Fail" },
  { role: "student", name: "Sara Al-Mutairi", id: "4410087", username: "sara", email: "sara@um.edu.sa", password: "student123", note: "level 7, strong student" },
  { role: "student", name: "Omar Al-Zahrani", id: "4410201", username: "omar", email: "omar@um.edu.sa", password: "student123", note: "level 5, at risk in several courses" },
  { role: "instructor", name: "Dr. Mohammed Al-Gabri", id: "1001", username: "mohammed", email: "mohammed@um.edu.sa", password: "instructor123", note: "teaches COMP 351, 352, 353" },
  { role: "instructor", name: "Dr. Maha Al-Dossari", id: "1003", username: "maha", email: "maha@um.edu.sa", password: "instructor123", note: "teaches COMP 341, 342, 470" },
  { role: "admin", name: "Registrar Admin", id: "9001", username: "admin", email: "admin@um.edu.sa", password: "admin123", note: "manages accounts and enrollments" },
];

// ---------- in-browser "directory" ----------
// Accounts live in localStorage so admin and instructor changes survive a refresh on this device.
export function loadAccounts() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEYS.accounts) : null;
    if (raw) {
      const saved = JSON.parse(raw);
      if (Array.isArray(saved) && saved.length) return saved;
      log.warn("accounts", "Stored account directory was empty or malformed; using the demo seed");
    }
  } catch (e) {
    log.error("accounts", "Stored account directory could not be read; using the demo seed", { error: e });
  }
  return seedAccounts();
}
export function saveAccounts(list) {
  try {
    localStorage.setItem(STORAGE_KEYS.accounts, JSON.stringify(list));
  } catch (e) {
    log.error("accounts", "Account directory could not be saved (storage full or blocked); changes will be lost on reload", { error: e, accounts: list.length });
  }
}
export function resetAccounts() {
  try {
    localStorage.removeItem(STORAGE_KEYS.accounts);
  } catch (e) {
    log.warn("accounts", "Could not clear the stored directory", { error: e });
  }
  log.info("accounts", "Account directory reset to the demo seed");
  return seedAccounts();
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/i;
export const ID_RE = /^[A-Za-z0-9-]{3,20}$/;

// Mirrors what a real identity service would do: look up by any identifier, then check the credential.
export function authenticate(accounts, identifier, password) {
  const key = String(identifier || "").trim().toLowerCase();
  const u = accounts.find((a) => a.id.toLowerCase() === key || a.username.toLowerCase() === key || a.email.toLowerCase() === key);
  if (!u || u.password !== password) return { error: "Incorrect ID/username/email or password.", reason: u ? "wrong-password" : "unknown-user" };
  if (!u.active) return { error: "This account has been deactivated. Contact the registrar.", reason: "deactivated" };
  const { password: _p, ...user } = u;
  return { user };
}

/** Checks for the details the registrar can edit later (also used for a new account). */
export function validateAccountDetails(accounts, u) {
  if (!USERNAME_RE.test(u.username || "")) return "Username must be 3-32 letters, digits, dot, dash or underscore.";
  if (!EMAIL_RE.test(u.email || "")) return "Email address is not valid.";
  if (!u.name || u.name.trim().length < 2) return "Name is required.";
  const low = (s) => String(s).toLowerCase();
  if (accounts.some((a) => a.id !== u.id && (low(a.username) === low(u.username) || low(a.email) === low(u.email)))) return "Another account already uses this username or email.";
  return null;
}

export function validateNewAccount(accounts, u) {
  if (!["student", "instructor", "admin"].includes(u.role)) return "Role must be student, instructor or admin.";
  if (!ID_RE.test(u.id || "")) return "ID must be 3-20 letters, digits or dashes.";
  if (!USERNAME_RE.test(u.username || "")) return "Username must be 3-32 letters, digits, dot, dash or underscore.";
  if (!EMAIL_RE.test(u.email || "")) return "Email address is not valid.";
  if (!u.name || u.name.trim().length < 2) return "Name is required.";
  if (typeof u.password !== "string" || u.password.length < 8) return "Password must be at least 8 characters.";
  const low = (s) => String(s).toLowerCase();
  if (accounts.some((a) => low(a.id) === low(u.id))) return "An account with this ID already exists.";
  if (accounts.some((a) => low(a.username) === low(u.username))) return "An account with this username already exists.";
  if (accounts.some((a) => low(a.email) === low(u.email))) return "An account with this email already exists.";
  return null;
}
