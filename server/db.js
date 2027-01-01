// ---------------------------------------------------------------------------
// Connection to MySQL. Every value goes into a statement through a ? placeholder, never by joining
// text, so input cannot change a statement.
// ---------------------------------------------------------------------------
import mysql from "mysql2/promise";

/** Common connection problems in words that say what to do. */
export function explainDbError(e, settings = {}) {
  switch (e?.code) {
    case "ECONNREFUSED":
    case "ETIMEDOUT":
    case "ENOTFOUND":
      return `MySQL does not answer at ${settings.host}:${settings.port}. Is it running? On Windows: press the Windows key, type "Services", find the entry that starts with MySQL and choose Start.`;
    case "ER_ACCESS_DENIED_ERROR":
    case "ER_ACCESS_DENIED_NO_PASSWORD_ERROR":
    case "ER_DBACCESS_DENIED_ERROR":
      return `MySQL refused the user "${settings.user}". Check DB_USER and DB_PASSWORD in the file .env. Put the password in quotation marks if it holds a # or a space.`;
    case "HANDSHAKE_NO_SSL_SUPPORT":
    case "HANDSHAKE_SSL_ERROR":
      return `The database at ${settings.host} is on another computer and offers no encrypted connection with a valid certificate, so SPGP does not send the password to it. Use a database on this computer (DB_HOST=127.0.0.1).`;
    case "ER_BAD_DB_ERROR":
    case "ER_NO_DB_ERROR":
      return `The database "${settings.database}" does not exist yet. Run the setup once: npm run db:setup (on Windows: npm.cmd run db:setup).`;
    case "ER_NO_SUCH_TABLE":
      return `The database "${settings.database}" has no tables yet, or they are from another version. Run: npm run db:setup (on Windows: npm.cmd run db:setup).`;
    default:
      return e?.message || String(e);
  }
}

/** True for errors that mean "the database cannot be used now", as opposed to a mistake in a request. */
export const isDbDown = (e) => ["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "ECONNRESET", "EPIPE", "PROTOCOL_CONNECTION_LOST", "ER_ACCESS_DENIED_ERROR", "ER_ACCESS_DENIED_NO_PASSWORD_ERROR", "ER_DBACCESS_DENIED_ERROR", "ER_BAD_DB_ERROR", "ER_NO_DB_ERROR", "ER_NO_SUCH_TABLE", "ER_SERVER_SHUTDOWN"].includes(e?.code) || /Connection is closed|Pool is closed/i.test(e?.message || "");

const LOCAL = /^(localhost|127\.0\.0\.1|::1)$/;

/**
 * MySQL 8 signs users in with an RSA key (caching_sha2_password). On this computer the driver may ask
 * the server for that key, because nobody sits between the two programs. A database on another computer
 * is reached only through an encrypted connection with a valid certificate.
 */
export const connectionOptions = (settings) => ({
  ...(LOCAL.test(settings.host) ? { allowPublicKeyRetrieval: true } : { ssl: {} }),
  host: settings.host,
  port: settings.port,
  user: settings.user,
  password: settings.password,
  database: settings.database,
  charset: "utf8mb4",
  timezone: "Z", // times are kept in UTC
  decimalNumbers: true, // DECIMAL columns come back as numbers
  connectTimeout: 5000,
});

const wrap = (conn) => ({
  /** Rows of a SELECT, or the result of a change. `?` takes a value; for INSERT ... VALUES ? and IN (?) it takes a list. */
  query: async (sql, params = []) => (await conn.query(sql, params))[0],
});

export function createDb(settings) {
  const pool = mysql.createPool({ ...connectionOptions(settings), connectionLimit: 5, maxIdle: 2, idleTimeout: 60000 });
  return {
    ...wrap(pool),
    /**
     * Everything in `fn` is saved together, or nothing is. If MySQL stops it because two changes waited for
     * each other (a deadlock), nothing was saved, and it is tried again.
     */
    tx: async function tx(fn, tries = 3) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const result = await fn(wrap(conn));
        await conn.commit();
        return result;
      } catch (e) {
        try {
          await conn.rollback();
        } catch {
          /* the connection is gone; MySQL drops the unfinished transaction by itself */
        }
        if (e.code !== "ER_LOCK_DEADLOCK" || tries <= 1) throw e;
      } finally {
        conn.release();
      }
      return tx(fn, tries - 1);
    },
    close: () => pool.end(),
  };
}
