<div align="center">

<img src="assets/logo.svg" alt="TAQADDUMI logo" width="96" height="96">

# TAQADDUMI

### AI Student Performance and Grade Prediction (SPGP)

*Predicts each student's grade category during the semester, explains the risks behind it,
and turns them into a personal study plan, with an AI model that runs on your own computer.*

![Status](https://img.shields.io/badge/status-prototype-blue)
![Version](https://img.shields.io/badge/version-1.1.0-informational)
![License](https://img.shields.io/badge/license-MIT-green)
![Made with](https://img.shields.io/badge/made%20with-React%20%2B%20MySQL%20%2B%20Ollama-7c3aed)
![University](https://img.shields.io/badge/AlMaarefa%20University-CSIS-0f766e)

**Graduation project · B.Sc. Computer Science · Department of Computer Science and Information Systems · AlMaarefa University**

🌐 **Live demo:** [`spgp-project.github.io/TAQADDUMI-SPGP`](https://spgp-project.github.io/TAQADDUMI-SPGP/)

[Try it](#-try-it) · [Install](#2-install-ollama-and-a-model) · [Database](#4-add-the-database-real-records-moodle-and-the-portal) · [Demo accounts](#demo-accounts-fictional-people-real-course-codes) · [Troubleshooting](#-troubleshooting) · [Team](#-team)

</div>

---

## 📖 About

Version 1.1.0, January 2027. It answers the committee's review of version 1.0 (6 December 2026):

- **Real student records.** The predictions are tested on 871 real, anonymous course records from Daffodil International
  University (Bangladesh) and the University of Nebraska at Omaha (United States), each with its source and licence
  ([data/README.md](data/README.md)). Open them with **Real records** in the header or on the sign-in screen.
- **MySQL with a small server.** Accounts, marks, grading schemes and the change history are kept in a database.
- **Marks from Moodle** through its web service, read-only, and **attendance from a CSV file** of the university portal.
- **A check of the AI model**: a script compares every number in its study plans with the engine's numbers.

Fuzzy-logic grade-category prediction plus a locally hosted, open-weight LLM advisor
served by Ollama. Graduation project, Computer Science, AlMaarefa University.

- **Fuzzy Logic Prediction Engine** (`src/rules/fuzzy.js`, `src/rules/ruleEngine.js`):
  a Mamdani inference system with **Gaussian** membership functions turns absence and
  standing (marks obtained over marks assessed so far) into a performance score, a
  category (High / Moderate / Low / Fail), a certainty and a runner-up band. Every set is
  derived from the course thresholds, so neighbouring sets cross at exactly 0.5 on the
  15 % / 25 % absence limits and on the 55 / 70 / 85 cut-offs. Crisp risk rules (quizzes,
  assignments, exams, prerequisites) explain the result and drive the study plan.
- **Real course catalogue** (`src/data/courses.js`): the 48 courses of the B.Sc. Computer
  Science study plan with levels, credit hours and official prerequisites.
- **Grade items** (`src/data/grades.js`): every course is marked out of 100. Defaults:
  Quizzes 10, Assignments 15, Activity 15, Midterm 20, Final exam 40. Department list:
  PHYS 102, COMP 470 and COMP 444 have a final exam out of 30 (10 / 20 / 20 / 20 / 30,
  `FINAL_30`); ENTR 101 has a final project out of 40 and no final exam
  (`FINAL_PROJECT_40`). Saved demo data from an older build is reset once at start-up
  when `DATA_VERSION` changes.
- **Instructor freedom with a record**: gradebook editing with live re-prediction, bulk
  adjustment, add / rename / re-weight / remove grade items (e.g. quizzes out of 10, 15 or
  20), per-course thresholds, and a change history (who, when, old → new, reason).
- **LLM advisor** (`src/llm/client.js`): sends the engine's *anonymized* output to Ollama
  (`POST /api/chat`) to write a study plan (JSON) and answer questions. If Ollama is not
  running, the app keeps working with the engine's own text.
- **Three roles** (prototype sign-in): students, instructors and a registrar sign in with
  university ID, username *or* email + password; the role comes from the account. With the
  server, it checks the password against a salted hash and gives each role only its own data.
  Without the server (public demo, single file) the fictional accounts are checked in the
  browser with plain-text passwords: this shows the workflow, it is **not** real security.
- **Traceable**: a logger with levels and categories (passwords redacted), an error screen
  instead of blank pages, and a Diagnostics tab (system log, storage, AI-model settings,
  model benchmark).


---

## 🚀 Try it

**Online, nothing to install:** open the [live demo](https://spgp-project.github.io/TAQADDUMI-SPGP/)
and sign in with one of the [demo accounts](#demo-accounts-fictional-people-real-course-codes)
(for example `abdulaziz` / `student123`). Predictions, risk factors, the gradebook and the
registrar tools all work in the browser. Without Ollama, study plans and chat answers come from the
prediction engine itself and are marked **fuzzy-engine fallback**. The public demo has no server, so changes stay in
your browser and Moodle is not available; the real records are built in.

**With live AI:** install Ollama and a model and allow the browser to call it (section 2,
step 3). The demo page, or a copy you build yourself, then uses the model on your computer;
student data never leaves it.

**Offline:** `npm run build` produces `dist/index.html`, a single file that opens by
double-click. `spgp.html` in this repository is a copy of that file for download.

**Publishing:** every push to `main` runs `.github/workflows/pages.yml`, which installs,
runs the unit tests, builds the single file and publishes it to GitHub Pages (at the site root
and at `/spgp.html`). If the tests fail, the site is not updated.

---

## 1. Requirements

| | Suggested minimum (3B model) | Suggested (8B model, default) |
|---|---|---|
| OS | Windows, macOS or Linux | same |
| RAM | 8 GB | 16 GB |
| Disk | 4 GB free (model 2.0 GB, MySQL about 1 GB) | 7 GB free (model 4.9 GB, MySQL about 1 GB) |
| GPU | not required | optional; measure reply times with the benchmark |
| Node.js (to build or develop) | 22 or later | the current LTS (24.21.0 when the team installed it) |
| Browser | Chrome or Edge (the tests use Chromium) | same |
| MySQL (for section 4) | MySQL Community Server 8.0 or later | an LTS version such as 9.7 (tested with 8.0.46 and 9.7.4) |

Ollama's own note asks for at least 8 GB of RAM for 7B models and 16 GB for 13B models.

## 2. Install Ollama and a model

1. Download Ollama and install it with the defaults:
   - Windows: <https://ollama.com/download/windows>
   - macOS: <https://ollama.com/download/mac>
   - Linux: <https://ollama.com/download/linux>
2. Pull a model (once):
   ```bash
   ollama pull llama3.1:8b      # 4.9 GB, the default
   ollama pull llama3.2:3b      # 2.0 GB, for 8 GB laptops
   ```
   The settings also offer `qwen2.5:7b` (4.7 GB) and `qwen2.5:14b` (9.0 GB).
3. Allow the browser to call Ollama (the page and Ollama are different origins):
   - **Windows** (PowerShell): `[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "*", "User")`,
     then quit Ollama from the tray icon and start it again.
   - **macOS**: `launchctl setenv OLLAMA_ORIGINS "*"`, then restart Ollama.
   - **Linux / terminal**: `OLLAMA_ORIGINS="*" ollama serve`
4. Check: open <http://localhost:11434/api/tags>; it lists the installed models with their
   parameter sizes.

## 3. Run the app

On Windows use `npm.cmd` instead of `npm` (PowerShell blocks the `npm.ps1` script by default).

```bash
git clone https://github.com/Spgp-project/TAQADDUMI-SPGP.git
cd TAQADDUMI-SPGP
npm install
npm run dev        # development server at http://localhost:5173 (reloads on save)
npm run build      # dist/index.html: one self-contained file, open it by double-click
```

Without section 4 the app runs with the demo accounts that are built into the page.

## 4. Add the database: real records, Moodle and the portal

Needed for MySQL and Moodle; everything runs on your own computer.

1. **Install MySQL** (once): download the MSI installer of an LTS version from
   <https://dev.mysql.com/downloads/mysql/> ("No thanks, just start my download" skips the account). Run it, let it start the
   **MySQL Configurator**, keep the defaults (port 3306, Windows service) and choose a password for `root`. Write it down.
   On macOS: `brew install mysql`; on Ubuntu: `sudo apt install mysql-server`.
2. **Tell SPGP the password:** copy `.env.example` to `.env` and enter it after `DB_PASSWORD=` (in quotation marks if it
   holds a `#` or a space). In PowerShell: `Copy-Item .env.example .env; notepad .env`
3. **Create the tables** and load the accounts and the real records (once; running it again keeps your data):
   ```bash
   npm run db:setup           # npm run db:setup -- --reset  deletes everything and starts again
   ```
4. **Start SPGP** and open <http://localhost:3001>. Leave the window open; Ctrl + C stops the server.
   ```bash
   npm run server
   ```
   The badge in the header says **MySQL connected**. If the database does not answer, the page says why and goes on with
   the built-in demo accounts.

On Windows write `npm.cmd` instead of `npm`.

**Look inside the database:** open *MySQL Command Line Client* and try `USE spgp; SHOW TABLES;`,
`SELECT * FROM changes ORDER BY id DESC LIMIT 10;` or `SELECT dataset, COUNT(*) FROM real_records GROUP BY dataset;`

### Marks from Moodle

SPGP calls four functions of Moodle's web service, which only read: `core_webservice_get_site_info`,
`core_enrol_get_users_courses`, `core_enrol_get_enrolled_users` and `gradereport_user_get_grade_items`. What the
**Moodle administrator** does once:

1. *Site administration → General → Advanced features*: enable web services; *Server → Web services → Manage protocols*: enable REST.
2. *Server → Web services → External services*: add a service with these four functions, for authorised users only.
3. Create an account for SPGP, allow it `webservice/rest:use`, and enrol it as **non-editing teacher** in the courses to read.
4. *Server → Web services → Manage tokens*: create a token for that account and that service.

Then enter the address and the token in `.env` (`MOODLE_URL`, `MOODLE_TOKEN`) and restart the server. Both stay on the
server; the page never receives them. In **Moodle & portal**, the instructor matches the Moodle grade items to SPGP's once;
**Update from Moodle** then shows what would change and saves it after confirmation. Students are matched by Moodle's ID
number, then by username or email. Marks that Moodle hides from a student are not imported.

`tests/server/moodle-site/seed.php` sets all this up on an empty Moodle test site.

### Attendance from the university portal

A CSV file with one line per student and course (columns in any order; others are ignored):

```
University ID,Course code,Absence percentage
4410123,COMP 341,22
```

Instructors import it for their own courses (**Moodle & portal**), the registrar for all (**Portal attendance**). Every
line is checked; unusable lines are listed with the reason, and the rest is saved only after confirmation.

### Check the AI model's numbers

With Ollama running, `npm run check:ai` asks the model for 30 study plans for real records and compares every number in
them with the prompt. Read the sentences that it lists: a person decides whether a number is wrong. The results are saved
in the folder `ai-check`. A short trial: `npm run check:ai -- --plans 4`.

### Demo accounts (fictional people, real course codes)

| Role | Name | ID | Username | Password | Notes |
|---|---|---|---|---|---|
| Student | Abdulaziz Al-Shehri | 4410123 | abdulaziz | student123 | level 6, 7 courses, one at Fail (worked example: COMP 341) |
| Student | Sara Al-Mutairi | 4410087 | sara | student123 | level 7, all High |
| Student | Omar Al-Zahrani | 4410201 | omar | student123 | level 5, at risk in several courses |
| Student | Noura Al-Ghamdi | 4410156 | noura | student123 | level 7, mostly Moderate |
| Instructor | Dr. Mohammed Al-Gabri | 1001 | mohammed | instructor123 | COMP 351, 352, 353 |
| Instructor | Dr. Khalid Al-Qahtani | 1002 | khalid | instructor123 | COMP 321, 322, 423 |
| Instructor | Dr. Maha Al-Dossari | 1003 | maha | instructor123 | COMP 341, 342, 470 |
| Instructor | Dr. Fahad Al-Rasheed | 1004 | fahad | instructor123 | COMP 331, 491, MATH 441 |
| Registrar | Registrar Admin | 9001 | admin | admin123 | accounts, enrollments, diagnostics |

Emails are `<username>@um.edu.sa`. 45 generated students (4410300 to 4410344, password
`student123`) fill the rosters: 276 enrollments at week 9, final exams not yet marked.

## 5. Configure

| Setting | Where | Default |
|---|---|---|
| Ollama URL / model | `.env` (`VITE_LLM_BASE_URL`, `VITE_LLM_MODEL`), `src/config.js`, or the AI-model settings in the app | `http://localhost:11434`, `llama3.1:8b` |
| Model list in the settings | `MODEL_OPTIONS` in `src/config.js` | 3B / 8B / 7B / 14B with download sizes |
| Temperature, max tokens, timeout | `LLM_DEFAULTS` in `src/config.js`, or the settings | 0.3, 700, 120 s |
| Grading scheme and thresholds | `src/data/grades.js`; per course in Instructor → Grading & rules | Quizzes 10, Assignments 15, Activity 15, Midterm 20, Final 40; absence 15 / 25 %; cut-offs 55 / 70 / 85 |
| Courses with a different final | `FINAL_30` and `FINAL_PROJECT_40` in `src/data/courses.js` | PHYS 102, COMP 470, COMP 444 out of 30; ENTR 101 final project 40 |
| Course catalogue | `src/data/courses.js` | 48 courses |
| Accounts, enrollments, marks | `src/data/accounts.js` (seed), or the app (saved in MySQL; without the server in `localStorage`) | 49 students, 4 instructors, 1 registrar |
| Database, Moodle, port of the server | `.env` (read by the server only) | `127.0.0.1:3306`, user `root`, database `spgp`; no Moodle; port 3001 |

AI-model settings changed in the app are stored in the browser's `localStorage` and override the files.

## 6. Test

```bash
npm test               # 134 unit tests in 15 files (Node's built-in test runner)
npm run test:browser   # builds, then 56 browser checks on dist/index.html, without a server (Playwright)
npm run test:server    # 26 tests of the server with a real MySQL database (needs .env)
npm run test:system    # builds, then 46 browser checks with the server, MySQL and Moodle's recorded answers
npm run evaluate       # prints how often the predictions match the real results (871 real records)
```

The server tests use databases of their own (`spgp_test…`) and do not touch yours. Against a real Moodle test site:
`node tests/server/moodle-live.mjs site.json` (17 checks, last run on 1 January 2027 with Moodle 4.5.17+; `site.json` is
what `seed.php` prints).

The browser tests need Playwright, which `npm install` does not add:
`npm i -D playwright` and `npx playwright install chromium` (on Windows: `npm.cmd` / `npx.cmd`).
They write screenshots and `results.json` to `tests/system/output/` (or to a folder given as
an argument: `node tests/system/browser.mjs <folder>`). Ollama is not needed: the live path
is tested against a stubbed endpoint. The unit tests replace the network call with one that fails,
so they pass whether or not Ollama is running on the computer.

## 7. Logs and diagnostics

Every module logs to `src/log.js` (last 1,000 entries, kept across reloads, passwords and
tokens redacted). Registrar → **Diagnostics** shows and downloads the log, the storage used,
the AI-model settings and the **model benchmark** (median reply time, valid-JSON share,
tokens per second on this machine). In the browser console: `taqaddumiLog.download()`.

The server writes every request, sign-in, change, import and error to its window and to `logs/server-<date>.log`, in the
same format and also without passwords or tokens.

## 8. Project layout

```
src/
  config.js                 version, Ollama defaults, model list, storage keys
  log.js                    logger (ring buffer, redaction, download, global handlers)
  rules/fuzzy.js            Gaussian membership functions, 9-rule base, min/max inference, centroid
  rules/ruleEngine.js       standing, fuzzy prediction, crisp risk rules, R8, engine advice
  llm/client.js             Ollama client, prompt structures, fallback, benchmark
  data/courses.js           48-course catalogue, prerequisites, FINAL_30, FINAL_PROJECT_40
  data/grades.js            grade items, schemes, thresholds, validation, staged edits, bulk adjust
  data/accounts.js          fictional account directory, seeded marks, sign-in, validation
  data/audit.js             change history
  data/predictions.js       predictions per enrollment / roster, benchmark samples
  data/actions.js           rules for every change; used by the page and by the server
  data/localStore.js        data without a server: built-in accounts, saved in the browser
  data/serverStore.js       data from the server
  data/portalCsv.js         reads and checks the portal's attendance file
  data/realRecords.js       the real records, and the test of the predictions on them
  components/               Login, StudentView, InstructorView, AdminView, RealRecords, Gradebook,
                            MoodlePanel, PortalImport, SchemeEditor, ChangeLog, CourseBreakdown,
                            FuzzyPanel, ChatPanel, ModelSettings, Benchmark, LogViewer,
                            ErrorBoundary, ChangePassword, ui
  App.jsx / main.jsx        shell, choice of data source, session
server/
  index.js, app.js          start-up; routes, roles, log of every request
  auth.js                   sign-in check: THE module to replace with the university's sign-in
  sessions.js, pending.js   who is signed in; updates that wait for a confirmation
  schema.sql, setup.js      the 16 tables; npm run db:setup
  db.js, store.js           connection; reading and writing SPGP's data
  records.js                the real records in their own tables
  moodle.js, moodleSync.js  Moodle's web service (four functions); matching and preview
  settings.js, serverLog.js .env; log file
data/                       where the real records come from, the script that prepared them, and the
                            comparison with trained models (compare_models.py)
scripts/                    check-ai.mjs and numbers.mjs (AI check), evaluate.mjs (real records)
tests/                      15 unit-test files (134 tests); server/ (26 tests, Moodle test site);
                            system/browser.mjs (56 checks), system/server.mjs (46 checks)
```

## 9. Privacy

Prompts carry only numbers, the engine's output and university IDs, never names, usernames
or emails, and Ollama runs on the same machine. Nothing is sent to the internet, except that the
server asks your own Moodle site for marks if you have set it up.

The server accepts connections from the same computer only. Students receive their own record,
instructors the students of their own courses, the registrar everything. Passwords are stored as
salted hashes. The connections on the computer itself are not encrypted, so this prototype must not
be opened to a network as it is.

---

## 🛡️ Responsible AI

| Practice | How Taqaddumi does it |
|---|---|
| 🔒 **No personal data sent to the model** | Prompts carry numbers, the engine's output and university IDs only, never names, usernames or emails (checked for all 276 demo enrollments by the tests) |
| 💻 **Local model** | Llama 3.1 8B runs on the same computer through Ollama: no cloud AI service, no API key, no running cost |
| 🔍 **Explainable predictions** | Every category comes with its fuzzy memberships, the rules that fired and the risk factors behind it |
| 📏 **Follows university rules** | The 25 % absence limit and the 55 / 70 / 85 grade cut-offs are built into the engine |
| 🛟 **Works without the model** | If Ollama is off or replies badly, the engine's own plan is shown and the reason is stated |
| 📝 **Every change recorded** | Mark and grading-scheme edits keep who, when, old → new value and the reason |
| ⚖️ **Advisory only** | Predictions support students and instructors; they are not final or punitive decisions |
| 🎯 **Tested on real results** | On 679 real records from Daffodil, the predicted category was the real one in 64.1% of the cases with marks only, and in 44.8% with AlMaarefa's absence rule, which that university does not appear to apply; in Nebraska 81.3% and 72.4%. SPGP has not been tested on AlMaarefa's own students |

---

## ❓ Troubleshooting

**The badge says "Ollama offline" / answers are marked "fuzzy-engine fallback"**
Ollama is not running, or the browser is not allowed to call it. Start Ollama, open
<http://localhost:11434/api/tags> to check it answers, and set `OLLAMA_ORIGINS` (section 2,
step 3). Ollama must be restarted after the setting changes.

**The badge says "Database offline"**
The banner below the header says why. Most often MySQL is not running (press the Windows key, type *Services*, find
the entry that starts with *MySQL* and choose *Start*), the password in `.env` is wrong, or `npm run db:setup` has not been run yet.

**"Port 3001 is already in use"**
The server is already running in another window. Close that window, or choose another `PORT` in `.env`.

**"model not found"**
The selected model is not installed. Run `ollama pull llama3.1:8b`, or choose an installed
model in Registrar → Diagnostics → AI model.

**Replies are very slow or time out**
The 8B model needs about 16 GB of RAM. On an 8 GB laptop use `llama3.2:3b`. Registrar →
Diagnostics → Benchmark measures reply times on your machine.

**`npm` is blocked in PowerShell**
Use `npm.cmd` (and `npx.cmd`) instead.

**The page shows old or strange data**
The demo data is saved in the browser. Sign in as the registrar and use **Reset demo data**,
or clear the site's storage.

**The online demo shows an old version**
Check the latest "Deploy to GitHub Pages" run in the repository's **Actions** tab, then
hard-refresh the page (Ctrl + Shift + R). Pages must use **GitHub Actions** as its source
(Settings → Pages).

---

## 👥 Team

| Member | Role |
|---|---|
| **Yazan Alhaj Hassan** | Frontend & UI/UX |
| **Loai Albalawi** | LLM integration & prompt engineering |
| **Abdulaziz Alhumaid** | Data modelling & state management |
| **Mohammed Almarzouk** | Output formatting & error handling |

**Supervisor:** Dr. Mohammed Al-Gabri

---

## 📜 License

The code is licensed under the **MIT License**: see the [LICENSE](LICENSE) file. The real student records keep their own
licence, CC BY 4.0: see [data/README.md](data/README.md).

---

## 🙏 Credits & Acknowledgements

- Real student records: S. M. Monowar Kayser, Daffodil International University ([doi 10.5281/zenodo.17467667](https://doi.org/10.5281/zenodo.17467667)), and Corrine Chen, University of Nebraska at Omaha ([doi 10.5281/zenodo.15768314](https://doi.org/10.5281/zenodo.15768314)), both [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); changes are listed in [data/README.md](data/README.md)
- [MySQL Community Edition](https://www.mysql.com/products/community/) (GPL), [Express](https://expressjs.com/) and [mysql2](https://github.com/sidorares/node-mysql2) (MIT License)
- [Moodle](https://moodle.org/) (GPL), whose web service supplies the marks
- [React](https://react.dev/) and [Vite](https://vitejs.dev/) with [vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile) (MIT License)
- [Ollama](https://ollama.com/) (MIT License) for running the model locally
- [Llama 3.1](https://www.llama.com/) by Meta (Llama 3.1 Community License); also tested with Llama 3.2 and Qwen 2.5
- [Playwright](https://playwright.dev/) (Apache 2.0) for the browser tests
- AlMaarefa University · Department of Computer Science and Information Systems

---

<div align="center">

**Built at AlMaarefa University · 2025 – 2026**

</div>
