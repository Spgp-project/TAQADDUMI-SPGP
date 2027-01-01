import React, { useRef, useState } from "react";
import { EXAMPLE } from "../data/portalCsv.js";
import { log } from "../log.js";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SHOWN = 200; // lines drawn in each table; the numbers above them count all

/** Excel on an Arabic Windows saves CSV files as Windows-1256, not UTF-8. */
async function readText(file) {
  const bytes = await file.arrayBuffer();
  const text = new TextDecoder("utf-8").decode(bytes);
  if (!text.includes("\ufffd")) return text;
  log.info("portal", "The file is not UTF-8; reading it as Windows-1256", { file: file.name });
  return new TextDecoder("windows-1256").decode(bytes);
}

// Attendance from the university portal's CSV file: choose, check, confirm. Nothing is saved before
// "Save". Instructors can change only their own courses (allowedCourses), the registrar all.
export default function PortalImport({ sources, allowedCourses }) {
  const [preview, setPreview] = useState(null); // { fileName, ...result of the check }
  const [message, setMessage] = useState(null); // { ok } or { error }
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  async function choose(file) {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    setPreview(null);
    let r;
    try {
      r = await sources.previewPortal(await readText(file), file.name, allowedCourses);
    } catch (e) {
      log.error("portal", "The file could not be read", { file: file.name, error: e });
      r = { error: "The file could not be read. Save it as a CSV file and choose it again." };
    }
    setBusy(false);
    if (input.current) input.current.value = ""; // so that the corrected file can be chosen again under the same name
    if (r.error) return setMessage({ error: `${file.name}: ${r.error}` });
    setPreview({ fileName: file.name, ...r });
  }
  async function save() {
    setBusy(true);
    const r = await sources.confirm(preview.id);
    setBusy(false);
    if (r.error) return setMessage({ error: `Not saved: ${r.error}` });
    setPreview(null);
    setMessage({ ok: `Saved: the attendance of ${plural(r.changed, "enrollment")} changed. The predictions are updated, and every change is in the change history.${r.rejected ? ` ${r.rejected} could not be saved, because the course was changed in the meantime.` : ""}` });
  }
  function cancel() {
    if (preview.id) sources.cancel(preview.id);
    setPreview(null);
    setMessage({ ok: "Cancelled. Nothing was saved." });
  }
  function downloadExample() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([EXAMPLE], { type: "text/csv" }));
    a.download = "attendance-example.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
  }

  return (
    <section className="card settings portal-import">
      <h3>Attendance from the university portal</h3>
      <p className="muted small">
        Choose the CSV file exported from the portal, with the columns <b>University ID</b>, <b>Course code</b> and <b>Absence percentage</b> (other columns are ignored). SPGP checks every line and shows what would change; nothing is saved until you confirm.
        {allowedCourses && <> Only your own courses can be changed: {allowedCourses.join(", ")}.</>}
      </p>
      <div className="actions">
        <label className={`btn primary file-btn ${busy ? "off" : ""}`}>{busy ? "Working…" : "Choose the file"}
          <input ref={input} type="file" accept=".csv,text/csv,text/plain" disabled={busy} onChange={(e) => choose(e.target.files?.[0])} aria-label="Attendance file from the portal" />
        </label>
        <button className="btn ghost sm" onClick={downloadExample}>Download an example file</button>
      </div>
      {message && <div className={message.error ? "form-error" : "ok"} role="status" style={{ marginTop: 10 }}>{message.error || message.ok}</div>}

      {preview && (
        <div className="preview">
          <h4>{preview.fileName}: {plural(preview.lines, "line")} checked</h4>
          <p className="small"><b>{preview.changes.length}</b> would change · <b>{preview.unchanged}</b> already the same · <b className={preview.rejected.length ? "warn" : ""}>{preview.rejected.length}</b> cannot be used</p>
          {preview.changes.length > 0 && (
            <div className="table-box">
              <table>
                <thead><tr><th>Line</th><th>Student</th><th>Course</th><th className="num">Absence</th><th className="num">Attendance</th></tr></thead>
                <tbody>
                  {preview.changes.slice(0, SHOWN).map((c) => (
                    <tr key={c.line}><td className="mono">{c.line}</td><td>{c.studentName} <span className="mono muted">{c.studentId}</span></td><td className="mono">{c.course}</td><td className="num mono">{c.absence}%</td><td className="num mono">{c.from}% → <b>{c.to}%</b></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {preview.changes.length > SHOWN && <p className="muted small">The first {SHOWN} are shown; all {preview.changes.length} are saved.</p>}
          {preview.rejected.length > 0 && (
            <>
              <h4>Lines that cannot be used</h4>
              <p className="muted small">Correct them in the file and choose it again, or save the others now.</p>
              <div className="table-box">
                <table>
                  <thead><tr><th>Line</th><th>What it says</th><th>Problem</th></tr></thead>
                  <tbody>{preview.rejected.slice(0, SHOWN).map((x) => <tr key={`${x.line}-${x.reason}`}><td className="mono">{x.line}</td><td className="mono">{x.text}</td><td className="warn">{x.reason}</td></tr>)}</tbody>
                </table>
              </div>
              {preview.rejected.length > SHOWN && <p className="muted small">The first {SHOWN} are shown.</p>}
            </>
          )}
          <div className="actions">
            <button className="btn primary" disabled={!preview.id || busy} onClick={save}>Save {plural(preview.changes.length, "change")}</button>
            <button className="btn" disabled={busy} onClick={cancel}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
