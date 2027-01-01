// ---------------------------------------------------------------------------
// The server uses the page's logger (src/log.js): the same categories, the same format and the same
// rule that passwords and tokens are replaced by [redacted]. Here every entry is also written to
// logs/server-YYYY-MM-DD.log, so that what happened can still be read after a crash.
// ---------------------------------------------------------------------------
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { log, formatEntry } from "../src/log.js";

export function logToFile(folder) {
  try {
    mkdirSync(folder, { recursive: true });
  } catch (e) {
    log.warn("server", "The log folder could not be created; the log is shown in this window only", { folder, error: e });
    return () => {};
  }
  let broken = false;
  return log.subscribe((e) => {
    if (broken) return;
    try {
      appendFileSync(path.join(folder, `server-${e.t.slice(0, 10)}.log`), `${formatEntry(e)}\n`);
    } catch (err) {
      broken = true; // stop trying, or every entry would fail again
      console.warn("[Taqaddumi][server] The log file could not be written; the log is shown in this window only.", err.message);
    }
  });
}

export { log };
