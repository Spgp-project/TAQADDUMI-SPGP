// ---------------------------------------------------------------------------
// Who is signed in. The browser holds a random number in a cookie that scripts on the page cannot
// read (HttpOnly) and that is not sent from other sites (SameSite=Strict). The server remembers which
// account it belongs to. Sessions live in memory: stopping the server signs everybody out.
// ---------------------------------------------------------------------------
import { randomBytes } from "node:crypto";

export const COOKIE = "spgp_session";
const HOURS = 8;

export function createSessions(now = Date.now) {
  const open = new Map(); // token -> { id, expires }
  const clean = () => {
    for (const [t, s] of open) if (s.expires <= now()) open.delete(t);
  };
  return {
    start(id) {
      clean();
      const token = randomBytes(32).toString("hex");
      open.set(token, { id, expires: now() + HOURS * 3600e3 });
      return token;
    },
    find(token) {
      const s = token && open.get(token);
      if (!s) return null;
      if (s.expires <= now()) {
        open.delete(token);
        return null;
      }
      return s.id;
    },
    end: (token) => open.delete(token),
    /** Sign an account out everywhere (deactivated, or its password was reset), except for one session. */
    endAll(id, exceptToken = null) {
      for (const [t, s] of open) if (s.id === id && t !== exceptToken) open.delete(t);
    },
    size: () => open.size,
  };
}

export function readCookie(header, name = COOKIE) {
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
export const sessionCookie = (token) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${HOURS * 3600}`;
export const endedCookie = () => `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
