// Starts SPGP's server on a free port with a database of its own (spgp_test), for the server tests.
// The connection comes from .env; the database there is not touched.
import { createDb, explainDbError } from "../../server/db.js";
import { createApp } from "../../server/app.js";
import { loadSettings } from "../../server/settings.js";
import { setup } from "../../server/setup.js";
import { log } from "../../src/log.js";

log.setConsoleLevel("error"); // the tests cause many refusals on purpose

export async function startServer({ moodle = {}, database = "spgp_test", pageFile = null, port = 0, fresh = true } = {}) {
  const base = loadSettings();
  const settings = { ...base, db: { ...base.db, database }, moodle: { url: "", token: "", timeoutMs: 1500, ...moodle } };
  if (fresh) await setup(settings.db, { reset: true }).catch((e) => { throw new Error(`The server tests need MySQL and the settings in .env. ${explainDbError(e, settings.db)}`, { cause: e }); });
  const db = createDb(settings.db);
  const app = createApp({ db, settings, pageFile });
  const server = await new Promise((ok) => { const s = app.listen(port, "127.0.0.1", () => ok(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;

  /** A browser of its own: it keeps the session cookie. call("GET", "/api/state") -> { status, body } */
  function client() {
    let cookie = "";
    const call = async (method, path, body = {}, headers = {}) => {
      const res = await fetch(url + path, { method, headers: { cookie, ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...headers }, ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, body: json, text, headers: res.headers };
    };
    return {
      call,
      get cookie() { return cookie; },
      set cookie(v) { cookie = v; },
      signIn: async (identifier, password) => {
        const r = await call("POST", "/api/login", { identifier, password });
        if (r.status !== 200) throw new Error(`sign-in of ${identifier} failed: ${r.text}`);
        return r.body.state;
      },
    };
  }
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
    await db.close();
  };
  return { url, db, settings, client, stop };
}

/** A stand-in for Moodle's web service, for faults that a real site cannot be told to have. handler(fn, fields) -> body | { status, text } */
export async function fakeMoodle(handler) {
  const { createServer } = await import("node:http");
  const asked = [];
  const s = createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d));
    req.on("end", () => {
      const fields = Object.fromEntries(new URLSearchParams(b));
      asked.push({ url: req.url, method: req.method, fields });
      const a = handler(fields.wsfunction, fields);
      if (a === null) return; // never answer
      if (a?.text !== undefined) return res.writeHead(a.status || 200).end(a.text);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(a));
    });
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${s.address().port}`, asked, stop: () => { s.closeAllConnections(); s.close(); } };
}
