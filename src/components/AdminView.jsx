import React, { useMemo, useRef, useState } from "react";
import { COURSE_BY_CODE, ASSESSED_COURSES, courseName } from "../data/courses.js";
import { validateNewAccount, validateAccountDetails } from "../data/accounts.js";
import { stageEdits, formatRaw, formatAttendance } from "../data/grades.js";
import { benchmarkSamples } from "../data/predictions.js";
import { APP_VERSION, BUILD_TIME, STORAGE_KEYS } from "../config.js";
import { log } from "../log.js";
import { Tabs, revealOnNarrow } from "./ui.jsx";
import ChangeLog from "./ChangeLog.jsx";
import LogViewer from "./LogViewer.jsx";
import ModelSettings from "./ModelSettings.jsx";
import Benchmark from "./Benchmark.jsx";
import PortalImport from "./PortalImport.jsx";

const emptyNew = { role: "student", id: "", username: "", email: "", name: "", program: "B.Sc. Computer Science, level 5", password: "" };
const LEVELS = [...new Set(ASSESSED_COURSES.map((c) => c.level))].sort((a, b) => a - b);

function storageReport() {
  const rows = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("spgp.")) rows.push({ key: k, kb: ((localStorage.getItem(k) || "").length * 2) / 1024 });
    }
  } catch (e) {
    log.warn("app", "Storage report failed", { error: e });
  }
  return rows.sort((a, b) => b.kb - a.kb);
}

// Registrar panel: accounts and enrollments, attendance from the portal, change history of all courses, diagnostics.
// Every on… function returns a promise of { error?, changed?, id? }.
export default function AdminView({ user: me, accounts, courseConfigs, audit, sources, onCreateAccount, onUpdateAccount, onReset, onResetAll, onGradeChanges, onEnroll, onUnenroll, onLlmChange }) {
  const [tab, setTab] = useState("accounts");
  const tabs = [
    { id: "accounts", label: "Accounts" },
    { id: "portal", label: "Portal attendance" },
    { id: "history", label: "Change history", badge: audit.length || null },
    { id: "diagnostics", label: "Diagnostics" },
  ];
  return (
    <div className="main">
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {tab === "accounts" && <Accounts me={me} accounts={accounts} courseConfigs={courseConfigs} inDatabase={sources.mode === "server"} onCreateAccount={onCreateAccount} onUpdateAccount={onUpdateAccount} onReset={onReset} onGradeChanges={onGradeChanges} onEnroll={onEnroll} onUnenroll={onUnenroll} />}
      {tab === "portal" && <PortalImport sources={sources} allowedCourses={null} />}
      {tab === "history" && <ChangeLog entries={audit} showCourse title="Change history — all courses" />}
      {tab === "diagnostics" && <Diagnostics accounts={accounts} courseConfigs={courseConfigs} onLlmChange={onLlmChange} onResetAll={onResetAll} />}
    </div>
  );
}

function Diagnostics({ accounts, courseConfigs, onLlmChange, onResetAll }) {
  const samples = useMemo(() => benchmarkSamples(accounts, courseConfigs, 10), [accounts, courseConfigs]);
  const storage = storageReport();
  const totalKb = storage.reduce((a, r) => a + r.kb, 0);
  const [failed, setFailed] = useState(null);
  async function resetAll() {
    if (!confirm(`Reset ALL demo data ${onResetAll ? "in the database" : "on this device"}: accounts, marks, grading schemes, ${onResetAll ? "the matching with Moodle, " : ""}change history and saved chats? The system log and the AI model settings are kept.`)) return;
    if (onResetAll) {
      const r = await onResetAll();
      if (r.error) return setFailed(r.error);
    }
    try {
      for (const k of Object.values(STORAGE_KEYS)) if (k !== STORAGE_KEYS.llm) localStorage.removeItem(k);
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(`${STORAGE_KEYS.chat}.`)) localStorage.removeItem(k);
      }
    } catch (e) {
      log.error("app", "Reset failed", { error: e });
    }
    log.warn("app", "All demo data reset by the registrar");
    log.flush();
    location.reload();
  }
  return (
    <div className="stack">
      <section className="card settings">
        <h3>About this copy</h3>
        <p className="small">TAQADDUMI (SPGP) version <span className="mono">{APP_VERSION}</span> · built <span className="mono">{BUILD_TIME}</span> · log level and entries are in the system log below.</p>
        <p className="muted small">{navigator.userAgent}</p>
        <table style={{ marginTop: 8 }}>
          <thead><tr><th>Stored on this device</th><th className="num">Size</th></tr></thead>
          <tbody>
            {storage.map((r) => <tr key={r.key}><td className="mono">{r.key}</td><td className="num mono">{r.kb.toFixed(1)} KB</td></tr>)}
            <tr><td className="muted">total (browsers allow about 5 MB per site)</td><td className="num mono">{totalKb.toFixed(1)} KB</td></tr>
          </tbody>
        </table>
        <div className="actions"><button className="btn" onClick={resetAll}>Reset all demo data</button></div>
        {failed && <div className="form-error" role="alert" style={{ marginTop: 10 }}>Not reset: {failed}</div>}
      </section>
      <ModelSettings onLlmChange={onLlmChange} />
      <Benchmark samples={samples} />
      <LogViewer />
    </div>
  );
}

function Accounts({ me, accounts, courseConfigs, inDatabase, onCreateAccount, onUpdateAccount, onReset, onGradeChanges, onEnroll, onUnenroll }) {
  const [roleFilter, setRoleFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [flash, setFlash] = useState(null);
  const detailRef = useRef(null);
  const note = (msg, err = false) => { setFlash({ msg, err }); setTimeout(() => setFlash(null), err ? 8000 : 3500); };
  /** Wait for the store, then show either its message or ours. Returns true when it was saved. */
  const done = async (result, message) => {
    const r = await result;
    if (r.error) note(r.error, true);
    else if (message) note(typeof message === "function" ? message(r) : message);
    return !r.error;
  };

  const shown = useMemo(() => accounts.filter((u) => (roleFilter === "all" || u.role === roleFilter) && (!search || [u.id, u.username, u.email, u.name].some((f) => f.toLowerCase().includes(search.toLowerCase())))), [accounts, roleFilter, search]);
  const selected = accounts.find((u) => u.id === selectedId) || null;
  const counts = accounts.reduce((a, u) => ((a[u.role] = (a[u.role] || 0) + 1), a), {});

  return (
    <>
      <div className="section-title">
        <div><h2>Accounts</h2><p className="muted small">{counts.student || 0} students · {counts.instructor || 0} instructors · {counts.admin || 0} admin{counts.admin === 1 ? "" : "s"}. In production this directory comes from the student records system; here it is stored {inDatabase ? "in the MySQL database" : "on this device"}.</p></div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn ghost sm" onClick={() => { if (confirm(`Reset all accounts and marks to the demo seed? Changes made ${inDatabase ? "in the database" : "on this device"} are lost (the change history is kept).`)) { setSelectedId(null); done(onReset(), "Accounts reset to the seed."); } }}>Reset accounts</button>
          <button className="btn primary" onClick={() => { setCreating(true); setSelectedId(null); revealOnNarrow(detailRef.current); }}>+ New account</button>
        </div>
      </div>
      {flash && <div className={flash.err ? "form-error" : "ok"} style={{ marginBottom: 12 }}>{flash.msg}</div>}

      <div className="cols admin-cols">
        <div>
          <div className="filters" style={{ margin: "0 0 12px" }}>
            {["all", "student", "instructor", "admin"].map((r) => <button key={r} className={`f ${roleFilter === r ? "on" : ""}`} onClick={() => setRoleFilter(r)}>{r === "all" ? `All (${accounts.length})` : `${r}s (${counts[r] || 0})`}</button>)}
            <input placeholder="Search name, ID, username, email…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginLeft: "auto", minWidth: 240 }} />
          </div>
          <div className="card" style={{ padding: 0, overflowX: "auto" }}>
            <table className="accounts-table">
              <thead><tr><th>Name</th><th>Role</th><th>ID</th><th>Username</th><th>Courses</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.id} className="clickable" onClick={() => { setSelectedId(u.id); setCreating(false); revealOnNarrow(detailRef.current); }} style={{ background: u.id === selectedId ? "var(--surface-2)" : undefined, opacity: u.active ? 1 : 0.55 }}>
                    <td>{u.name}<div className="muted mono">{u.email}</div></td><td className="small" style={{ textTransform: "capitalize" }}>{u.role}</td><td className="mono">{u.id}</td><td className="mono">{u.username}</td>
                    <td className="small">{u.role === "student" ? Object.keys(u.enrollments || {}).join(", ") || <span className="muted">none</span> : u.role === "instructor" ? (u.teaching || []).join(", ") || <span className="muted">none</span> : "—"}</td>
                    <td className="small">{u.active ? <span className="ok">active</span> : <span className="warn">deactivated</span>}</td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={6} className="muted" style={{ textAlign: "center" }}>No accounts match.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div ref={detailRef} className="reveal-target">
          {creating && <NewAccount accounts={accounts} onCancel={() => setCreating(false)} note={note}
            onCreate={async (u) => { if (await done(onCreateAccount(u), `Created ${u.name}.`)) { setCreating(false); setSelectedId(u.id); } }} />}
          {selected && !creating && <AccountDetail key={selected.id} user={selected} me={me} accounts={accounts} courseConfigs={courseConfigs} onUpdate={onUpdateAccount} done={done} note={note} onClose={() => setSelectedId(null)}
            onGradeChanges={onGradeChanges} onEnroll={onEnroll} onUnenroll={onUnenroll} />}
          {!selected && !creating && <div className="empty" style={{ padding: 28 }}>Select an account to edit it, or create a new one.</div>}
        </div>
      </div>
    </>
  );
}

function NewAccount({ accounts, onCancel, onCreate, note }) {
  const [f, setF] = useState(emptyNew);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  function submit(e) {
    e.preventDefault();
    const err = validateNewAccount(accounts, f);
    if (err) return note(err, true);
    onCreate({ id: f.id.trim(), username: f.username.trim(), email: f.email.trim(), name: f.name.trim(), role: f.role, password: f.password, ...(f.role === "student" ? { program: f.program } : {}) });
  }
  return (
    <section className="card settings">
      <h3>New account</h3>
      <form className="login-form" onSubmit={submit} style={{ margin: "12px 0 0" }}>
        <label className="field"><span>Role</span><select value={f.role} onChange={set("role")}><option value="student">Student</option><option value="instructor">Instructor</option><option value="admin">Admin</option></select></label>
        <label className="field"><span>{f.role === "student" ? "University ID" : "Staff ID"}</span><input value={f.id} onChange={set("id")} placeholder="e.g. 4410999" /></label>
        <label className="field"><span>Full name</span><input value={f.name} onChange={set("name")} /></label>
        <label className="field"><span>Username</span><input value={f.username} onChange={set("username")} autoCapitalize="off" /></label>
        <label className="field"><span>Email</span><input type="email" value={f.email} onChange={set("email")} /></label>
        {f.role === "student" && <label className="field"><span>Program</span><input value={f.program} onChange={set("program")} /></label>}
        <label className="field"><span>Initial password (8+ characters)</span><input type="text" value={f.password} onChange={set("password")} autoComplete="off" /></label>
        <div style={{ display: "flex", gap: 8 }}><button className="btn primary">Create</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
        <p className="muted small">After creating a student, add their courses in the panel that opens.</p>
      </form>
    </section>
  );
}

function CourseSelect({ value, onChange, exclude = [], placeholder }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {LEVELS.map((l) => (
        <optgroup key={l} label={`Level ${l}`}>
          {ASSESSED_COURSES.filter((c) => c.level === l && !exclude.includes(c.code)).map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

function EnrollmentEditor({ student, code, config, onSave, onCancel }) {
  const e = student.enrollments[code];
  const [cells, setCells] = useState(() => ({ attendance: formatAttendance(e.attendance), ...Object.fromEntries(config.items.map((i) => [i.id, formatRaw(e.marks?.[i.id] ?? null, i.max)])) }));
  const [reason, setReason] = useState("");
  const s = stageEdits(e, config.items, cells);
  const set = (k) => (ev) => setCells({ ...cells, [k]: ev.target.value });
  return (
    <div className="enrol-edit">
      <div className="fields">
        <div className="field"><label>Attendance %</label><input className={s.errors.attendance ? "bad" : s.dirty.attendance ? "dirty" : ""} value={cells.attendance} onChange={set("attendance")} title={s.errors.attendance || ""} /></div>
        {config.items.map((i) => (
          <div className="field" key={i.id}><label>{i.name} (/{i.max})</label><input className={s.errors[i.id] ? "bad" : s.dirty[i.id] ? "dirty" : ""} value={cells[i.id]} placeholder="not marked" onChange={set(i.id)} title={s.errors[i.id] || ""} /></div>
        ))}
      </div>
      {Object.values(s.errors).map((m, i) => <p key={i} className="warn">{m}</p>)}
      <div className="actions">
        <input placeholder="Reason (optional)" value={reason} onChange={(ev) => setReason(ev.target.value)} style={{ flex: 1 }} />
        <button className="btn primary sm" disabled={!s.changes.length || Object.keys(s.errors).length > 0} onClick={() => onSave(s.changes, reason.trim())}>Save {s.changes.length || ""} change{s.changes.length === 1 ? "" : "s"}</button>
        <button className="btn sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function AccountDetail({ user: u, me, accounts, courseConfigs, onUpdate, done, note, onClose, onGradeChanges, onEnroll, onUnenroll }) {
  const [f, setF] = useState({ name: u.name, username: u.username, email: u.email, program: u.program || "" });
  const [pw, setPw] = useState("");
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const dirty = f.name !== u.name || f.username !== u.username || f.email !== u.email || f.program !== (u.program || "");
  const isMe = u.id === me.id;
  const enrolled = Object.keys(u.enrollments || {});

  function saveDetails() {
    const details = { name: f.name.trim(), username: f.username.trim(), email: f.email.trim(), ...(u.role === "student" ? { program: f.program.trim() } : {}) };
    const error = validateAccountDetails(accounts, { id: u.id, ...details });
    if (error) return note(error, true);
    done(onUpdate(u.id, details, "Account details updated"), "Saved.");
  }
  const marksLine = (code) => {
    const e = u.enrollments[code];
    const cfg = courseConfigs[code];
    if (!cfg) return `attendance ${e.attendance}%`;
    return `att ${e.attendance}% · ${cfg.items.map((i) => `${i.name} ${formatRaw(e.marks?.[i.id] ?? null, i.max) || "—"}/${i.max}`).join(" · ")}`;
  };
  const transcript = Object.entries(u.transcript || {}).sort(([a], [b]) => a.localeCompare(b));

  return (
    <section className="card settings">
      <div className="section-title"><h3>{u.name} <span className="muted small">· {u.role} · {u.id}</span></h3><button className="btn ghost sm" onClick={onClose}>Close</button></div>
      <div className="login-form" style={{ margin: "8px 0" }}>
        <label className="field"><span>Full name</span><input value={f.name} onChange={set("name")} /></label>
        <label className="field"><span>Username</span><input value={f.username} onChange={set("username")} /></label>
        <label className="field"><span>Email</span><input value={f.email} onChange={set("email")} /></label>
        {u.role === "student" && <label className="field"><span>Program</span><input value={f.program} onChange={set("program")} /></label>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn primary" disabled={!dirty} onClick={saveDetails}>Save details</button>
          {u.active
            ? <button className="btn" disabled={isMe} title={isMe ? "You cannot deactivate yourself" : ""} onClick={() => confirm(`Deactivate ${u.name}? They will be unable to sign in.`) && done(onUpdate(u.id, { active: false }, "Account deactivated"), "Account deactivated.")}>Deactivate</button>
            : <button className="btn" onClick={() => done(onUpdate(u.id, { active: true }, "Account reactivated"), "Account reactivated.")}>Reactivate</button>}
        </div>
      </div>

      <div className="settings-block">
        <h3>Reset password</h3>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input type="text" placeholder="New password (8+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} style={{ flex: 1 }} autoComplete="off" />
          <button className="btn" disabled={pw.length < 8} onClick={async () => { if (await done(onUpdate(u.id, { password: pw }, "Password reset by the registrar"), "Password reset.")) setPw(""); }}>Reset</button>
        </div>
      </div>

      {u.role === "student" && (
        <div className="settings-block">
          <h3>Enrollments this semester</h3>
          {enrolled.length === 0 && <p className="muted small">Not enrolled in any graded course.</p>}
          {enrolled.map((code) => (
            <div key={code} className="enrol">
              <div className="enrol-row">
                <span><strong className="mono">{code}</strong> {courseName(code)}<div className="muted small">{marksLine(code)}</div></span>
                <span style={{ display: "flex", gap: 6 }}>
                  <button className="btn ghost sm" onClick={() => setEditing(editing === code ? null : code)}>{editing === code ? "Close" : "Edit marks"}</button>
                  <button className="btn ghost sm" onClick={() => { if (confirm(`Remove ${u.name} from ${code}? Their marks in this course are deleted (the change history keeps a record).`)) done(onUnenroll(u.id, code), `Removed from ${code}.`); }}>Remove</button>
                </span>
              </div>
              {editing === code && courseConfigs[code] && (
                <EnrollmentEditor student={u} code={code} config={courseConfigs[code]} onCancel={() => setEditing(null)}
                  onSave={async (changes, reason) => { if (await done(onGradeChanges(code, changes.map((c) => ({ ...c, studentId: u.id })), reason), (r) => `Saved ${r.changed} change${r.changed === 1 ? "" : "s"} in ${code}.`)) setEditing(null); }} />
              )}
            </div>
          ))}
          <div className="actions" style={{ marginTop: 10 }}>
            <CourseSelect value={adding} onChange={setAdding} exclude={enrolled} placeholder="— add a graded course —" />
            <button className="btn sm" disabled={!adding} onClick={async () => { if (await done(onEnroll(u.id, adding), `Enrolled in ${adding}.`)) setAdding(""); }}>Enroll</button>
          </div>
          {(u.unassessed || []).length > 0 && <p className="muted small" style={{ marginTop: 8 }}>Also taking (no prediction): {u.unassessed.map((c) => `${c} ${courseName(c)}`).join(", ")}.</p>}
          {transcript.length > 0 && (
            <details style={{ marginTop: 8 }}>
              <summary className="muted small" style={{ cursor: "pointer" }}>Transcript: {transcript.length} passed courses (used for the prerequisite rule R7)</summary>
              <div className="transcript">{transcript.map(([code, g]) => <span key={code} className={`pill ${g < 70 ? "weak" : ""}`}>{code} · {g}</span>)}</div>
            </details>
          )}
        </div>
      )}

      {u.role === "instructor" && (
        <div className="settings-block">
          <h3>Courses taught</h3>
          {LEVELS.map((l) => (
            <details key={l} open={(u.teaching || []).some((c) => COURSE_BY_CODE[c]?.level === l)}>
              <summary className="small" style={{ cursor: "pointer", marginTop: 6 }}>Level {l} <span className="muted">({ASSESSED_COURSES.filter((c) => c.level === l && (u.teaching || []).includes(c.code)).length} selected)</span></summary>
              <div style={{ display: "grid", gap: 4, margin: "6px 0 0 6px" }}>
                {ASSESSED_COURSES.filter((c) => c.level === l).map((c) => (
                  <label key={c.code} className="toggle" style={{ color: "var(--text)" }}>
                    <input type="checkbox" checked={(u.teaching || []).includes(c.code)}
                      onChange={(e) => { const now = u.teaching || []; done(onUpdate(u.id, { teaching: e.target.checked ? [...now, c.code] : now.filter((t) => t !== c.code) }, `Teaching ${e.target.checked ? "added" : "removed"}: ${c.code}`)); }} />
                    <span className="mono">{c.code}</span> {c.name}
                  </label>
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
