// ---------------------------------------------------------------------------
// Change history (audit log) for marks, attendance and grading schemes.
// Every change an instructor or the registrar makes is recorded with who,
// when, which student / item, the old and the new value, and an optional
// reason. Kept in localStorage (newest last, capped at MAX_AUDIT entries) and
// mirrored into the system log (category "grades").
// ---------------------------------------------------------------------------
import { STORAGE_KEYS } from "../config.js";
import { log } from "../log.js";

export const MAX_AUDIT = 5000;

export function loadAudit() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEYS.audit) : null;
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    log.warn("grades", "Change history could not be read; starting a new one", { error: e });
    return [];
  }
}

export function saveAudit(list) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEYS.audit, JSON.stringify(list.slice(-MAX_AUDIT)));
  } catch (e) {
    log.error("grades", "Change history could not be saved (storage full or blocked)", { error: e, entries: list.length });
  }
}

/**
 * One change.
 * type: "mark" | "attendance" | "bulk" | "scheme" | "thresholds" | "enrollment-add" | "enrollment-remove"
 * from / to: for marks, percentages of the item (null = not assessed); `max` is the item's maximum at the time.
 */
export function auditEntry({ actor, course, type, studentId = null, studentName = null, itemId = null, itemName = null, max = null, from = null, to = null, reason = "", note = "" }) {
  return {
    t: new Date().toISOString(),
    actorId: actor?.id ?? "?",
    actorName: actor?.name ?? "?",
    actorRole: actor?.role ?? "?",
    course,
    type,
    studentId,
    studentName,
    itemId,
    itemName,
    max,
    from,
    to,
    reason: String(reason || "").slice(0, 300),
    note: String(note || "").slice(0, 500),
  };
}

const fmtRaw = (pct, max) => (pct === null || pct === undefined ? "—" : `${Math.round(pct * max) / 100}/${max}`);

/** Human-readable description of one entry (used in the change-log tables and the system log). */
export function describeAudit(e) {
  switch (e.type) {
    case "mark":
      return `${e.itemName}: ${fmtRaw(e.from, e.max)} → ${fmtRaw(e.to, e.max)}${e.note ? ` (${e.note})` : ""}`;
    case "attendance":
      return `Attendance: ${e.from ?? "—"}% → ${e.to ?? "—"}%${e.note ? ` (${e.note})` : ""}`;
    case "bulk":
      return `${e.itemName}: ${fmtRaw(e.from, e.max)} → ${fmtRaw(e.to, e.max)} (bulk ${e.note || "adjust"})`;
    default:
      return e.note || e.type;
  }
}

export function appendAudit(list, newEntries) {
  if (!newEntries.length) return list;
  for (const e of newEntries) log.info("grades", `${e.actorName} (${e.actorRole}) ${e.course}${e.studentName ? ` · ${e.studentName} ${e.studentId}` : ""}: ${describeAudit(e)}${e.reason ? ` — reason: ${e.reason}` : ""}`);
  const next = [...list, ...newEntries].slice(-MAX_AUDIT);
  saveAudit(next);
  return next;
}
