// ---------------------------------------------------------------------------
// Settings of the server: read from the file .env in the project folder (copy .env.example).
// They stay on this computer. The page never receives the database password, the Moodle address
// or the Moodle token: /api/health only says whether each connection is set up.
// ---------------------------------------------------------------------------
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export class SettingsError extends Error {}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** The Moodle address without a trailing slash. http is accepted only for a test site on this computer. */
export function checkMoodleUrl(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  let u;
  try {
    u = new URL(t);
  } catch {
    throw new SettingsError(`MOODLE_URL in .env is not a web address: "${t}". Example: https://lms.example.edu`);
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAL.test(u.hostname))) throw new SettingsError("MOODLE_URL in .env must start with https://, because the access token is sent to it. http is accepted only for a test site on this computer.");
  return `${u.origin}${u.pathname}`.replace(/\/+$/, "");
}

const int = (v, fallback, name) => {
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new SettingsError(`${name} in .env must be a whole number above 0, not "${v}".`);
  return n;
};

export function readSettings(env = process.env) {
  const name = env.DB_NAME || "spgp";
  if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) throw new SettingsError(`DB_NAME in .env may hold only letters, digits and _, not "${name}".`);
  return {
    host: env.HOST || "127.0.0.1", // this computer only; the connection is not encrypted
    port: int(env.PORT, 3001, "PORT"),
    db: {
      host: env.DB_HOST || "127.0.0.1",
      port: int(env.DB_PORT, 3306, "DB_PORT"),
      user: env.DB_USER || "root",
      password: env.DB_PASSWORD || "",
      database: name,
    },
    moodle: {
      url: checkMoodleUrl(env.MOODLE_URL),
      token: String(env.MOODLE_TOKEN || "").trim(),
      timeoutMs: int(env.MOODLE_TIMEOUT_S, 20, "MOODLE_TIMEOUT_S") * 1000,
    },
  };
}

/** Load .env (if there is one) and read the settings. Variables that are already set win over the file. */
export function loadSettings(file = path.join(ROOT, ".env")) {
  const found = existsSync(file);
  if (found) process.loadEnvFile(file);
  return { ...readSettings(process.env), envFile: found ? file : null };
}
