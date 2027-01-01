import React from "react";
import { KINDS } from "../data/grades.js";
import { scoreNote } from "../rules/ruleEngine.js";
import { ItemRow, DonutRing, Bar, fmtNum } from "./ui.jsx";
import { marksSoFar } from "./Gradebook.jsx";

const thresholdFor = (kind, t) => (KINDS[kind]?.risk === "exam" ? t.examRisk : KINDS[kind]?.risk === "coursework" ? t.courseworkRisk : undefined);

// One student in one course: grade items, attendance, prerequisites, risk factors, trace.
// Real records pass their own words for a part that the engine did not receive, and say when the
// attendance was not used (marks only).
export default function CourseBreakdown({ prediction: p, config, attendance, emptyText, attendanceUsed = true }) {
  const t = config.thresholds;
  const m = marksSoFar(p);
  const a = p.fuzzy.memberships.absence;
  const note = scoreNote(p, t);
  const ring = !attendanceUsed ? "var(--muted)" : a.Critical >= 0.5 ? "var(--fail)" : a.Warning >= 0.25 ? "var(--low)" : "var(--high)";
  return (
    <>
      {note && <p className="score-note small">{note}</p>}
      <div className="metrics">
        <div>
          {p.items.map((it) => <ItemRow key={it.id} item={it} threshold={thresholdFor(it.kind, t)} emptyText={emptyText} />)}
          <div className="metrow total">
            <span>Marks so far</span>
            <Bar value={p.standing} color="var(--violet)" />
            <span className="mono" style={{ textAlign: "right", whiteSpace: "nowrap" }}>{fmtNum(Math.round(m.obtained * 100) / 100)} / {m.assessed}</span>
          </div>
        </div>
        <DonutRing value={attendance} color={ring} label={attendanceUsed ? "attendance" : "attendance, not used"} />
      </div>
      <p className="muted small" style={{ marginTop: 8 }}>
        Standing <strong className="mono">{p.standing}%</strong> of the {m.assessed} marks assessed so far ({Math.round(p.coverage * 100)}% of the course) · fuzzy certainty {p.fuzzy.certainty} · confidence {Math.round(p.confidence * 100)}%
      </p>
      {p.prerequisites.length > 0 && (
        <div className="prereqs small">
          <span className="muted">Prerequisite{p.prerequisites.length > 1 ? "s" : ""}:</span>
          {p.prerequisites.map((x) => (
            <span key={x.code} className={`pill ${x.grade !== null && x.grade < t.prerequisiteRisk ? "weak" : ""}`} title={x.grade === null ? "No grade on the transcript" : `Final mark ${x.grade} / 100`}>
              {x.code} {x.name} · {x.grade ?? "no grade"}
            </span>
          ))}
        </div>
      )}
      {p.riskFactors.length > 0
        ? p.riskFactors.map((r) => <div key={r.id + r.kind} className={`risk ${r.severity}`}><strong>{r.id} · {r.area}</strong>{r.detail}</div>)
        : <div className="risk" style={{ borderLeftColor: "var(--high)" }}><strong>No risk factors</strong>Every indicator is above its threshold.</div>}
      <details className="rules">
        <summary>Full trace ({p.firedRules.length} steps)</summary>
        <ul className="mono">{p.firedRules.map((f, i) => <li key={i}>{f}</li>)}</ul>
      </details>
    </>
  );
}
