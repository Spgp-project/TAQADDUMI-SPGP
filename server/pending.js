// ---------------------------------------------------------------------------
// Updates that were shown but not yet confirmed. The server keeps what it read from Moodle or from
// the portal's file, and the page confirms it by number. What is saved is therefore exactly what was
// shown, and a mark can only be recorded as "from Moodle" if it really came from there.
// ---------------------------------------------------------------------------
import { randomUUID } from "node:crypto";

const MINUTES = 15;

export function createPending(now = Date.now) {
  const waiting = new Map();
  return {
    add(owner, update) {
      for (const [id, u] of waiting) if (u.expires <= now() || u.owner === owner) waiting.delete(id); // one open preview per person
      const id = randomUUID();
      waiting.set(id, { ...update, owner, expires: now() + MINUTES * 60e3 });
      return id;
    },
    /** The update, if it is this person's and not too old. It stays until drop(), so a save that failed can be repeated. */
    find(id, owner) {
      const u = waiting.get(id);
      return u && u.owner === owner && u.expires > now() ? u : null;
    },
    drop(id, owner) {
      if (waiting.get(id)?.owner === owner) waiting.delete(id);
    },
  };
}
