// ---------------------------------------------------------------------------
// Moodle's web service (REST). READ ONLY: this file can call four functions and refuses any other
// name, so SPGP has no way to change anything in Moodle.
//
//   core_webservice_get_site_info        is the connection working, and as whom?
//   core_enrol_get_users_courses         the courses that SPGP's account may read
//   core_enrol_get_enrolled_users        the students of a course (ID number, username, email)
//   gradereport_user_get_grade_items     the grade items of a course and every student's marks
//
// The address and the token come from .env and stay on the server. The token travels in the body of
// the request, not in the address, so it does not end up in the log of a web server on the way.
// ---------------------------------------------------------------------------
import { log } from "../src/log.js";

export const FUNCTIONS = ["core_webservice_get_site_info", "core_enrol_get_users_courses", "core_enrol_get_enrolled_users", "gradereport_user_get_grade_items"];

/**
 * kind: "setup" | "unreachable" | "timeout" | "not-moodle" | "token" | "permission" | "other"
 * message: what happened and what to do, in words for the page. It never contains the token.
 */
export class MoodleError extends Error {
  constructor(kind, message, detail = "") {
    super(message);
    this.name = "MoodleError";
    this.kind = kind;
    this.detail = detail;
  }
}

/** Moodle answers errors with HTTP 200 and { exception, errorcode, message }. */
export function explainMoodleError(fn, body) {
  const code = String(body.errorcode || body.exception || "unknown");
  const said = String(body.message || "").slice(0, 300);
  if (code === "invalidtoken" || code === "invalidtimedtoken") return new MoodleError("token", "Moodle did not accept the access token. Ask the Moodle administrator for a valid one and put it in .env as MOODLE_TOKEN.", `${code}: ${said}`);
  if (/^(enablewsdescription|servicenotavailable|sitemaintenance|upgraderunning)$/.test(code)) return new MoodleError("setup", `Moodle's web service is not available now. Moodle said: ${said}`, code);
  if (/accessexception|webservice_access_exception|nopermissions|required_capability_exception|requireloginerror|notenrolled|usernotenroled|errorcoursecontextnotvalid|cannotviewreport|notingroup/i.test(code)) {
    return new MoodleError("permission", `Moodle does not allow SPGP's account to use ${fn} here. The administrator must add the function to the token's service and give its account the non-editing teacher role in the course. Moodle said: ${said}`, code);
  }
  return new MoodleError("other", `Moodle answered with an error: ${said || code}`, code);
}

export function createMoodle({ url, token, timeoutMs = 20000 }, fetchImpl = fetch) {
  const configured = Boolean(url && token);

  async function call(fn, params = {}) {
    if (!FUNCTIONS.includes(fn)) throw new Error(`SPGP may not call ${fn}: it only reads, with ${FUNCTIONS.length} named functions`);
    if (!configured) throw new MoodleError("setup", "Moodle is not set up yet. Enter MOODLE_URL and MOODLE_TOKEN in the file .env and start the server again.");
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    const body = new URLSearchParams({ wstoken: token, wsfunction: fn, moodlewsrestformat: "json", ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
    try {
      let res;
      try {
        // redirect "error": the token is sent to the address in .env and nowhere else
        res = await fetchImpl(`${url}/webservice/rest/server.php`, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        if (e.name === "TimeoutError" || e.name === "AbortError") throw new MoodleError("timeout", `Moodle did not answer within ${Math.round(timeoutMs / 1000)} seconds. Try again, or check that the site is running.`, e.name);
        const reason = e.cause?.code || e.cause?.message || e.message;
        if (/redirect/i.test(String(reason))) throw new MoodleError("not-moodle", "The address in MOODLE_URL sends visitors on to another address. Enter the final address of the Moodle site.", String(reason));
        throw new MoodleError("unreachable", "The Moodle site cannot be reached. Check MOODLE_URL in .env and the internet connection.", String(reason));
      }
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        if (res.status === 403) throw new MoodleError("setup", "The site refused the request (HTTP 403). Web services or the REST protocol may be switched off in Moodle.", text.slice(0, 200));
        throw new MoodleError("not-moodle", `The address answered, but not as Moodle's web service (HTTP ${res.status}). Check MOODLE_URL in .env.`, text.slice(0, 200));
      }
      if (data && !Array.isArray(data) && (data.exception || data.errorcode)) throw explainMoodleError(fn, data);
      if (!res.ok) throw new MoodleError("other", `Moodle answered with HTTP ${res.status}.`, text.slice(0, 200));
      log.info("moodle", `${fn} answered`, { ms: ms(), kb: Math.round(text.length / 102.4) / 10, ...params });
      return data;
    } catch (e) {
      log.warn("moodle", `${fn} failed: ${e.message}`, { kind: e.kind || e.name, detail: e.detail, ms: ms(), ...params });
      throw e;
    }
  }

  return {
    configured,
    call,

    /** Test the connection. `missing` lists functions that the token may not use. */
    async siteInfo() {
      const s = await call("core_webservice_get_site_info");
      if (!s?.sitename && !s?.userid) throw new MoodleError("not-moodle", "The address answered without the details of a Moodle site. Check MOODLE_URL in .env.");
      const allowed = Array.isArray(s.functions) ? s.functions.map((f) => f.name) : [];
      const missing = FUNCTIONS.filter((f) => !allowed.includes(f));
      const extra = allowed.filter((f) => !FUNCTIONS.includes(f)).length;
      if (extra) log.warn("moodle", `The token may use ${extra} functions that SPGP does not need; a token limited to the four functions is safer`);
      return { siteName: s.sitename, release: s.release || "", userId: s.userid, account: s.username || s.fullname || "", missing, extra };
    },

    /** Courses in which SPGP's Moodle account is enrolled. */
    async courses(userId) {
      const list = await call("core_enrol_get_users_courses", { userid: userId });
      return list.map((c) => ({ id: c.id, shortName: c.shortname, name: c.fullname, idNumber: c.idnumber || "" })).sort((a, b) => a.shortName.localeCompare(b.shortName));
    },

    async people(courseId) {
      const list = await call("core_enrol_get_enrolled_users", { courseid: courseId });
      return list.map((u) => ({
        id: u.id, name: u.fullname || "", username: u.username || "", email: u.email || "", idNumber: u.idnumber || "",
        roles: Array.isArray(u.roles) ? u.roles.map((r) => r.shortname) : [],
      }));
    },

    /** One entry per student, each with all grade items of the course. */
    async grades(courseId) {
      const data = await call("gradereport_user_get_grade_items", { courseid: courseId });
      return Array.isArray(data.usergrades) ? data.usergrades : [];
    },
  };
}
