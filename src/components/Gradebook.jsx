import React, { useEffect, useMemo, useRef, useState } from "react";
import { stageEdits, formatRaw, formatAttendance, bulkAdjust, toRaw } from "../data/grades.js";
import { predictEnrollment } from "../data/predictions.js";
import { Tag, fmtNum } from "./ui.jsx";
import { log } from "../log.js";

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** Marks obtained / marks assessed, from a prediction's item rows. */
export function marksSoFar(p) {
  if (!p) return { obtained: 0, assessed: 0 };
  return p.items.reduce((a, i) => (i.pct === null ? a : { obtained: a.obtained + i.raw, assessed: a.assessed + i.max }), { obtained: 0, assessed: 0 });
}

// Editable gradebook for one course: raw marks per item and attendance.
// Edits are staged (highlighted) and re-predicted instantly; nothing is saved
// until "Save changes". Every saved change goes to the change history.
export default function Gradebook({ course, config, roster, showNames, onSave, onBulk, focusId, onDirtyChange }) {
  const items = config.items;
  const [draft, setDraft] = useState({}); // { studentId: { attendance?: text, [itemId]?: text } }
  const [reason, setReason] = useState("");
  const [q, setQ] = useState("");
  const [bulk, setBulk] = useState(null); // { itemId, op, amount, reason }
  const [flash, setFlash] = useState(null); // text, or { error }
  const [busy, setBusy] = useState(false);
  const tableRef = useRef(null);

  useEffect(() => { setDraft({}); setReason(""); setBulk(null); }, [course, items]);
  useEffect(() => { if (focusId) setQ(focusId); }, [focusId]);

  const staged = useMemo(() => {
    const rows = {};
    const changes = [];
    let invalid = 0;
    for (const r of roster) {
      const s = stageEdits(r.enrollment, items, draft[r.id]);
      invalid += Object.keys(s.errors).length;
      for (const c of s.changes) changes.push({ ...c, studentId: r.id });
      rows[r.id] = { ...s, preview: s.changes.length ? predictEnrollment(r.student, course, config, s.enrollment) : r.prediction };
    }
    return { rows, changes, invalid };
  }, [draft, roster, items, config, course]);

  const dirty = staged.changes.length > 0 || staged.invalid > 0;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const label = (r) => (showNames ? r.name : r.id);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return roster
      .filter((r) => !s || r.id.toLowerCase().includes(s) || (showNames && r.name.toLowerCase().includes(s)))
      .slice()
      .sort((a, b) => (showNames ? a.name.localeCompare(b.name) : a.id.localeCompare(b.id)));
  }, [roster, q, showNames]);

  const setCell = (id, key, text) => setDraft((d) => ({ ...d, [id]: { ...(d[id] || {}), [key]: text } }));
  const cellText = (r, key) => {
    const typed = draft[r.id]?.[key];
    if (typed !== undefined) return typed;
    if (key === "attendance") return formatAttendance(r.enrollment.attendance);
    const it = items.find((i) => i.id === key);
    return formatRaw(r.enrollment.marks?.[key] ?? null, it.max);
  };

  function nav(e) {
    const r = Number(e.currentTarget.dataset.r), c = Number(e.currentTarget.dataset.c);
    let to = null;
    if (e.key === "Enter" || e.key === "ArrowDown") to = [r + 1, c];
    else if (e.key === "ArrowUp") to = [r - 1, c];
    if (!to) return;
    e.preventDefault();
    tableRef.current?.querySelector(`input[data-r="${to[0]}"][data-c="${to[1]}"]`)?.focus();
  }

  async function save() {
    if (!staged.changes.length || staged.invalid || busy) return;
    setBusy(true);
    const r = await onSave(staged.changes, reason.trim());
    setBusy(false);
    if (r.error) return setFlash({ error: `Not saved: ${r.error} What you typed is still in the table.` });
    setDraft({});
    setReason("");
    setFlash(`Saved ${r.changed} change${r.changed === 1 ? "" : "s"}. Predictions and the change history are updated.`);
    setTimeout(() => setFlash(null), 4000);
  }
  function discard() {
    if (staged.changes.length && !confirm(`Discard ${staged.changes.length} unsaved change(s)?`)) return;
    log.info("grades", `Gradebook edits discarded for ${course}`, { changes: staged.changes.length });
    setDraft({});
    setReason("");
  }

  function downloadCsv() {
    const head = ["ID", ...(showNames ? ["Name"] : []), "Attendance %", ...items.map((i) => `${i.name} (/${i.max})`), "Marks so far", "Assessed out of", "Standing %", "Predicted", "Score"];
    const lines = shown.map((r) => {
      const p = r.prediction;
      const m = marksSoFar(p);
      return [r.id, ...(showNames ? [r.name] : []), r.enrollment.attendance, ...items.map((i) => formatRaw(r.enrollment.marks?.[i.id] ?? null, i.max)), fmtNum(m.obtained), m.assessed, p?.standing ?? "", p?.category ?? "", p?.score ?? ""].map(csvCell).join(",");
    });
    const blob = new Blob([[head.map(csvCell).join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${course.replace(/\s+/g, "")}-gradebook-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
    log.info("grades", `Gradebook exported for ${course}`, { rows: shown.length });
  }

  // ---- bulk adjust ----
  const bulkItem = bulk ? items.find((i) => i.id === bulk.itemId) : null;
  const adjustments = bulk && bulkItem ? bulkAdjust(roster.map((r) => ({ id: r.id, marks: r.enrollment.marks })), bulkItem.id, bulkItem.max, bulk.op, bulk.amount) : [];
  const unmarked = bulkItem ? roster.filter((r) => r.enrollment.marks?.[bulkItem.id] === null || r.enrollment.marks?.[bulkItem.id] === undefined).length : 0;
  const atBound = adjustments.filter((a) => a.newPct === 100 || a.newPct === 0).length;
  const bulkNote = bulk ? (bulk.op === "add" ? `${Number(bulk.amount) >= 0 ? "+" : ""}${bulk.amount} marks` : `×${bulk.amount}`) : "";
  async function applyBulk() {
    if (!adjustments.length || dirty || busy) return;
    if (!confirm(`Apply ${bulkNote} to ${bulkItem.name} for ${adjustments.length} student${adjustments.length === 1 ? "" : "s"}?`)) return;
    setBusy(true);
    const r = await onBulk(bulkItem.id, adjustments, (bulk.reason || "").trim(), bulkNote);
    setBusy(false);
    if (r.error) return setFlash({ error: `Not saved: ${r.error}` });
    setBulk(null);
    setFlash(`Bulk adjustment applied: ${r.changed} mark${r.changed === 1 ? "" : "s"} changed.`);
    setTimeout(() => setFlash(null), 4000);
  }

  return (
    <div>
      <div className="section-title" style={{ marginTop: 4 }}>
        <div>
          <h3>Gradebook — {course}</h3>
          <p className="muted small">Type raw marks (e.g. 14 for 14 / 20). Leave a cell empty for "not marked yet". Enter or ↓ moves down a column. Changed cells turn blue, invalid ones red; the prediction column updates as you type, and nothing is saved until you press Save.</p>
        </div>
        <div className="hdr-actions">
          <input placeholder={showNames ? "Find student or ID…" : "Find ID…"} value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 170 }} />
          <button className={`btn sm ${bulk ? "" : "ghost"}`} onClick={() => setBulk(bulk ? null : { itemId: items.find((i) => i.kind === "midterm")?.id || items[0].id, op: "add", amount: 1, reason: "" })}>Bulk adjust</button>
          <button className="btn ghost sm" onClick={downloadCsv}>Download CSV</button>
        </div>
      </div>
      {flash && <div className={flash.error ? "form-error" : "ok"} role="status" style={{ marginBottom: 10 }}>{flash.error || flash}</div>}

      {bulk && (
        <section className="card bulk">
          <h3>Bulk adjust one grade item</h3>
          <div className="fields" style={{ marginTop: 8 }}>
            <div className="field"><label>Grade item</label>
              <select value={bulk.itemId} onChange={(e) => setBulk({ ...bulk, itemId: e.target.value })}>{items.map((i) => <option key={i.id} value={i.id}>{i.name} (out of {i.max})</option>)}</select></div>
            <div className="field"><label>Operation</label>
              <select value={bulk.op} onChange={(e) => setBulk({ ...bulk, op: e.target.value, amount: e.target.value === "add" ? 1 : 1.1 })}><option value="add">Add marks (negative subtracts)</option><option value="scale">Multiply by a factor</option></select></div>
            <div className="field"><label>{bulk.op === "add" ? "Marks to add" : "Factor"}</label>
              <input type="number" step={bulk.op === "add" ? 0.5 : 0.05} value={bulk.amount} onChange={(e) => setBulk({ ...bulk, amount: e.target.value })} /></div>
            <div className="field" style={{ gridColumn: "span 2" }}><label>Reason (recorded in the change history)</label>
              <input value={bulk.reason} placeholder="e.g. question 4 was ambiguous" onChange={(e) => setBulk({ ...bulk, reason: e.target.value })} /></div>
          </div>
          <p className="small" style={{ marginTop: 8 }}>
            {adjustments.length} student{adjustments.length === 1 ? "" : "s"} change{atBound ? `, ${atBound} of them reach the limit (0 or ${bulkItem?.max})` : ""}.
            {unmarked > 0 && <span className="muted"> {unmarked} without a mark for this item are skipped.</span>} Results stay between 0 and the item's maximum.
          </p>
          {adjustments.length > 0 && (
            <div className="bulk-preview">
              {adjustments.slice(0, 8).map((a) => {
                const r = roster.find((x) => x.id === a.studentId);
                return <span key={a.studentId} className="mono small">{label(r)}: {fmtNum(toRaw(a.oldPct, bulkItem.max))} → {fmtNum(toRaw(a.newPct, bulkItem.max))}</span>;
              })}
              {adjustments.length > 8 && <span className="muted small">… and {adjustments.length - 8} more</span>}
            </div>
          )}
          <div className="actions">
            <button className="btn primary" disabled={!adjustments.length || dirty || busy} onClick={applyBulk}>Apply to {adjustments.length} student{adjustments.length === 1 ? "" : "s"}</button>
            <button className="btn" onClick={() => setBulk(null)}>Cancel</button>
            {dirty && <span className="warn">Save or discard your edits in the table first.</span>}
          </div>
        </section>
      )}

      <div className="card gradebook" style={{ padding: 0 }}>
        <div className="gb-scroll" ref={tableRef}>
          <table>
            <thead>
              <tr>
                <th>{showNames ? "Student" : "ID"}</th>
                <th className="num">Attendance %</th>
                {items.map((i) => <th key={i.id} className="num" title={i.kind}>{i.name}<div className="muted" style={{ fontWeight: 400 }}>/ {i.max}</div></th>)}
                <th className="num">Marks so far</th>
                <th>Predicted</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r, ri) => {
                const s = staged.rows[r.id];
                const before = r.prediction, after = s.preview;
                const m = marksSoFar(after);
                const keys = ["attendance", ...items.map((i) => i.id)];
                return (
                  <tr key={r.id} className={s.changes.length ? "row-dirty" : ""}>
                    <td>{showNames ? <>{r.name}<div className="mono muted">{r.id}</div></> : <span className="mono">{r.id}</span>}</td>
                    {keys.map((key, ci) => {
                      const it = items.find((i) => i.id === key);
                      const err = s.errors[key];
                      return (
                        <td key={key} className="num">
                          <input
                            className={`cell ${err ? "bad" : s.dirty[key] ? "dirty" : ""}`}
                            value={cellText(r, key)}
                            inputMode="decimal"
                            title={err || (it ? `${it.name}: 0 – ${it.max}, empty = not marked` : "Attendance 0 – 100 %")}
                            aria-label={`${label(r)} ${it ? `${it.name} out of ${it.max}` : "attendance percent"}`}
                            aria-invalid={Boolean(err)}
                            data-r={ri}
                            data-c={ci}
                            onFocus={(e) => e.target.select()}
                            onKeyDown={nav}
                            onChange={(e) => setCell(r.id, key, e.target.value)}
                          />
                        </td>
                      );
                    })}
                    <td className="num mono">{after ? `${fmtNum(Math.round(m.obtained * 100) / 100)} / ${m.assessed}` : "—"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {!after ? (s.changes.length || r.noMarks ? <span className="muted small">no marks yet</span> : <span className="warn">no prediction</span>)
                        : before && after.category !== before.category ? <><Tag category={before.category} /> → <Tag category={after.category} /> <span className="mono small">{after.score}</span></>
                        : <><Tag category={after.category} /> <span className="mono small">{after.score}{before && after.score !== before.score ? ` (was ${before.score})` : ""}</span></>}
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={items.length + 4} className="muted" style={{ textAlign: "center" }}>No students match.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className={`savebar ${dirty ? "on" : ""}`}>
          <span className="small">
            {staged.changes.length ? <strong>{staged.changes.length} unsaved change{staged.changes.length === 1 ? "" : "s"}</strong> : <span className="muted">No unsaved changes</span>}
            {staged.invalid > 0 && <span className="warn"> · {staged.invalid} invalid cell{staged.invalid === 1 ? "" : "s"} (hover for the reason)</span>}
          </span>
          <input placeholder="Reason (optional), e.g. re-marked question 3" value={reason} onChange={(e) => setReason(e.target.value)} disabled={!staged.changes.length} />
          <button className="btn primary" disabled={!staged.changes.length || staged.invalid > 0 || busy} onClick={save}>Save changes</button>
          <button className="btn" disabled={!dirty} onClick={discard}>Discard</button>
        </div>
      </div>
    </div>
  );
}
