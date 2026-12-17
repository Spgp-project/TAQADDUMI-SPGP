import React, { useMemo, useState } from "react";
import { describeAudit } from "../data/audit.js";

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

// Change history of marks, attendance and grading schemes (newest first).
export default function ChangeLog({ entries, showCourse = false, title = "Change history", showNames = true }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return entries.filter((e) => !s || [e.studentName, e.studentId, e.itemName, e.actorName, e.course, e.reason, e.note].some((f) => String(f || "").toLowerCase().includes(s))).slice().reverse();
  }, [entries, q]);

  function download() {
    const head = ["time", "by", "role", "course", "type", "student id", "student", "change", "reason"];
    const rows = list.map((e) => [e.t, e.actorName, e.actorRole, e.course, e.type, e.studentId, e.studentName, describeAudit(e), e.reason].map(csvCell).join(","));
    const blob = new Blob([[head.join(","), ...rows].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `taqaddumi-change-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
  }

  return (
    <section className="card">
      <div className="section-title">
        <div><h3>{title}</h3><p className="muted small">{entries.length} change{entries.length === 1 ? "" : "s"} recorded: who changed what, when, from which value to which, and why.</p></div>
        <div className="hdr-actions">
          <input placeholder="Filter by student, item, person…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn sm" onClick={download} disabled={!list.length}>Download CSV</button>
        </div>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="history-table">
          <thead><tr><th>When</th><th>By</th>{showCourse && <th>Course</th>}<th>Student</th><th>Change</th><th>Reason</th></tr></thead>
          <tbody>
            {list.slice(0, 500).map((e, i) => (
              <tr key={`${e.t}-${i}`}>
                <td className="mono small" style={{ whiteSpace: "nowrap" }}>{e.t.slice(0, 16).replace("T", " ")}</td>
                <td className="small">{e.actorName}<div className="muted" style={{ fontSize: 11 }}>{e.actorRole}</div></td>
                {showCourse && <td className="mono small">{e.course}</td>}
                <td className="small">{e.studentId ? <>{showNames ? e.studentName : <span className="muted">hidden</span>} <span className="mono muted">{e.studentId}</span></> : <span className="muted">whole course</span>}</td>
                <td className="small">{describeAudit(e)}</td>
                <td className="small">{e.reason || <span className="muted">—</span>}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={showCourse ? 6 : 5} className="muted" style={{ textAlign: "center" }}>No changes recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
