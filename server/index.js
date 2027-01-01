// ---------------------------------------------------------------------------
// npm run server   builds the page, then starts this server at http://localhost:3001
//                  (on Windows: npm.cmd run server). Stop it with Ctrl + C.
// ---------------------------------------------------------------------------
import path from "node:path";
import { APP_VERSION } from "../src/config.js";
import { ROOT, loadSettings } from "./settings.js";
import { log, logToFile } from "./serverLog.js";
import { createDb, explainDbError } from "./db.js";
import { createApp } from "./app.js";

logToFile(path.join(ROOT, "logs"));
process.on("uncaughtException", (e) => {
  log.error("server", "The server stopped because of an unexpected error", { error: e });
  process.exit(1);
});

let settings;
try {
  settings = loadSettings();
} catch (e) {
  log.error("server", e.message);
  process.exit(1);
}
log.info("server", `SPGP ${APP_VERSION} server starting`, { node: process.version, settings: settings.envFile || "no .env file found: using the defaults", moodle: settings.moodle.url && settings.moodle.token ? "set up" : "not set up" });

const db = createDb(settings.db);
try {
  const [r] = await db.query("SELECT VERSION() AS version, (SELECT COUNT(*) FROM accounts) AS accounts, (SELECT COUNT(*) FROM real_records) AS records");
  log.info("database", `Connected to MySQL ${r.version}`, { database: settings.db.database, accounts: r.accounts, realRecords: r.records });
} catch (e) {
  // Start anyway: the page then says that the database is missing and uses its built-in accounts.
  log.error("database", explainDbError(e, settings.db), { code: e.code });
}

const app = createApp({ db, settings, pageFile: path.join(ROOT, "dist", "index.html") });
const server = app.listen(settings.port, settings.host, (e) => {
  if (e) {
    log.error("server", e.code === "EADDRINUSE" ? `Port ${settings.port} is already in use. Is the server already running in another window? Otherwise choose another PORT in .env.` : `The server could not start: ${e.message}`);
    process.exit(1);
  }
  console.log(`\nSPGP is running. Open  http://localhost:${settings.port}  in Chrome or Edge. Stop it with Ctrl + C.\n`);
});

const stop = (signal) => {
  log.info("server", `Stopping (${signal})`);
  server.close(() => db.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on("SIGINT", () => stop("Ctrl + C"));
process.on("SIGTERM", () => stop("SIGTERM"));
