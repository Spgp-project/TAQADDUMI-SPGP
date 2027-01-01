// ---------------------------------------------------------------------------
// npm run db:setup            creates the database and its tables, and loads the demonstration
//                             accounts and the real student records. Running it again is safe: it
//                             adds what is missing and keeps the accounts, marks and history.
// npm run db:setup -- --reset deletes the whole SPGP database first and starts again.
// ---------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import mysql from "mysql2/promise";
import { ROOT, loadSettings } from "./settings.js";
import { log, logToFile } from "./serverLog.js";
import { createDb, connectionOptions, explainDbError } from "./db.js";
import { writeCourses, writeDefaultConfigs, writeDemoAccounts } from "./store.js";
import { writeRealRecords } from "./records.js";
import { APP_VERSION } from "../src/config.js";

export const schemaStatements = () =>
  readFileSync(new URL("./schema.sql", import.meta.url), "utf8")
    .replace(/^\s*--.*$/gm, "")
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);

export async function setup(dbSettings, { reset = false } = {}) {
  // 1. the database itself: connect without naming it, because it may not exist yet
  const { database, ...server } = connectionOptions(dbSettings);
  const admin = await mysql.createConnection(server);
  let version;
  try {
    [[{ version }]] = await admin.query("SELECT VERSION() AS version");
    log.info("database", `Connected to MySQL ${version}`, { host: dbSettings.host, port: dbSettings.port });
    if (reset) {
      await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
      log.warn("database", `Deleted the database "${database}" to start again`);
    }
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await admin.end();
  }

  // 2. tables, 3. data
  const db = createDb(dbSettings);
  try {
    const statements = schemaStatements();
    for (const s of statements) await db.query(s);
    const tables = (await db.query("SHOW TABLES")).length;
    log.info("database", `${tables} tables are in place`, { database });
    const result = await db.tx(async (q) => {
      const courses = await writeCourses(q);
      const [{ n: schemes }] = await q.query("SELECT COUNT(DISTINCT course) AS n FROM grade_items");
      if (!schemes) await writeDefaultConfigs(q);
      const [{ n: existing }] = await q.query("SELECT COUNT(*) AS n FROM accounts");
      const demo = existing ? null : await writeDemoAccounts(q);
      return { courses, demo, existing, records: await writeRealRecords(q) };
    });
    log.info("database", `${result.courses} courses loaded`);
    if (result.demo) log.info("database", "Demonstration accounts loaded", result.demo);
    else log.info("database", `The database already holds ${result.existing} accounts; they, their marks and the change history are kept`);
    log.info("database", "Real student records loaded", result.records);
    return { version, tables, ...result };
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  logToFile(path.join(ROOT, "logs"));
  let settings = null;
  try {
    settings = loadSettings();
    log.info("database", `SPGP ${APP_VERSION} database setup`, { settings: settings.envFile || "no .env file found: using the defaults" });
    if (!settings.envFile) log.warn("database", "Copy .env.example to .env and enter your MySQL password if the setup cannot sign in");
    await setup(settings.db, { reset: process.argv.includes("--reset") });
    console.log("\nThe database is ready. Start SPGP with:  npm run server   (on Windows: npm.cmd run server)\n");
  } catch (e) {
    const message = settings ? explainDbError(e, settings.db) : e.message;
    log.error("database", "The setup stopped", { code: e.code, error: e });
    console.error(`\nThe database is NOT ready.\n${message}\n`);
    process.exitCode = 1;
  }
}
