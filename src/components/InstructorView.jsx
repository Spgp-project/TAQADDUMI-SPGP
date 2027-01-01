import React, { useEffect, useMemo, useState } from "react";
import { COURSE_BY_CODE } from "../data/courses.js";
import { courseRoster } from "../data/predictions.js";
import { summarizeClass, CATEGORIES } from "../rules/ruleEngine.js";
import { formatRaw } from "../data/grades.js";
import { Tag, catColor, Tabs } from "./ui.jsx";
import ChatPanel from "./ChatPanel.jsx";
import { buildClassContext } from "../llm/client.js";
import Gradebook from "./Gradebook.jsx";
import SchemeEditor from "./SchemeEditor.jsx";
import ChangeLog from "./ChangeLog.jsx";
import ModelSettings from "./ModelSettings.jsx";
import CourseBreakdown from "./CourseBreakdown.jsx";
import FuzzyPanel from "./FuzzyPanel.jsx";
import MoodlePanel from "./MoodlePanel.jsx";
import PortalImport from "./PortalImport.jsx";

const RANK = { Fail: 0, Low: 1, Moderate: 2, High: 3 };

function StudentDetail({ row, course, config, showNames, onClose, onEdit }) {
  const p = row.prediction;
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Student detail">
        <div className="section-title">
          <div><h3>{showNames ? row.name : "Student"} <span className="mono muted">{row.id}</span></h3><span className="muted small">{course.code} {course.name}</span></div>
          <div className="hdr-actions">
            {p && <span className="score-pill">score <strong>{p.score}</strong></span>}
            {p && <Tag category={p.category} />}
            <button className="btn sm" onClick={onEdit}>Edit marks</button>
            <button className="btn ghost sm" onClick={onClose}>Close</button>
          </div>
        </div>
        {p ? <><CourseBreakdown prediction={p} config={config} attendance={row.enrollment.attendance} /><FuzzyPanel prediction={p} thresholds={config.thresholds} open /></>
          : row.noMarks ? <p className="muted">No marks have been entered for this student yet, so there is no prediction. Use "Edit marks".</p>
          : <div className="form-error">No prediction for this record (the error is in the system log).</div>}
      </div>
    </div>
  );
}

export default function InstructorView({ user, accounts, courseConfigs, audit, sources, onGradeChanges, onSaveScheme, onSaveThresholds, onLlmChange }) {
  const taught = (user.teaching || []).filter((c) => COURSE_BY_CODE[c] && courseConfigs[c]);
  const [courseCode, setCourseCode] = useState(taught[0] || null);
  const [tab, setTab] = useState("overview");
  const [filter, setFilter] = useState("all");
  const [showNames, setShowNames] = useState(true);
  const [detailId, setDetailId] = useState(null);
  const [focusId, setFocusId] = useState(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (taught.length && !taught.includes(courseCode)) setCourseCode(taught[0]); }, [user]);

  const config = courseCode ? courseConfigs[courseCode] : null;
  const course = courseCode ? COURSE_BY_CODE[courseCode] : null;
  const roster = useMemo(() => (courseCode ? courseRoster(accounts, courseCode, config) : []), [accounts, courseCode, config]);
  const courseAudit = useMemo(() => audit.filter((e) => e.course === courseCode), [audit, courseCode]);
  if (!courseCode) return <div className="main muted">No courses are assigned to you this semester. Ask the registrar to assign your courses.</div>;

  const guard = (fn) => { if (dirty && !confirm("You have unsaved gradebook changes. Leave without saving?")) return; setDirty(false); fn(); };
  const ranked = roster.slice().sort((a, b) => (a.prediction ? RANK[a.prediction.category] : -1) - (b.prediction ? RANK[b.prediction.category] : -1) || (a.prediction?.score ?? 0) - (b.prediction?.score ?? 0));
  const label = (s) => (showNames ? s.name : s.id);
  const counts = summarizeClass(roster);
  const shown = filter === "all" ? ranked : ranked.filter((s) => s.prediction?.category === filter);
  const failing = ranked.filter((s) => s.prediction?.category === "Fail");
  const broken = roster.filter((s) => !s.prediction && !s.noMarks).length;
  const unmarked = roster.filter((s) => s.noMarks).length;
  const riskCounts = {};
  for (const s of roster) for (const r of s.prediction?.riskFactors || []) riskCounts[r.area] = (riskCounts[r.area] || 0) + 1;
  const commonRisks = Object.entries(riskCounts).map(([area, count]) => ({ area, count })).sort((a, b) => b.count - a.count);
  const detail = roster.find((r) => r.id === detailId);

  // Anonymous: university IDs and numbers only, never names.
  const chatContext = buildClassContext(course, config, roster);

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "gradebook", label: "Gradebook" },
    { id: "sources", label: "Moodle & portal" },
    { id: "rules", label: "Grading & rules" },
    { id: "history", label: "Change history", badge: courseAudit.length || null },
    { id: "model", label: "AI model" },
  ];

  return (
    <div className="main">
      <div className="section-title">
        <div><h2>{course.code} {course.name}</h2><p className="muted small">{roster.length} students · level {course.level} · {config.items.map((i) => `${i.name} ${i.max}`).join(" · ")}</p></div>
        <div className="course-picker">
          <label className="toggle"><input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} />Show names</label>
          <select value={courseCode} onChange={(e) => { const v = e.target.value; guard(() => { setCourseCode(v); setFilter("all"); setFocusId(null); }); }} aria-label="Course">
            {taught.map((c) => <option key={c} value={c}>{c} · {COURSE_BY_CODE[c].name}</option>)}
          </select>
        </div>
      </div>
      <Tabs tabs={tabs} active={tab} onChange={(t) => guard(() => { setTab(t); if (t !== "gradebook") setFocusId(null); })} />

      {tab === "overview" && (
        <>
          <div className="grid4">
            {CATEGORIES.map((c) => (
              <button key={c} className="card stat" style={{ textAlign: "left", cursor: "pointer", borderColor: filter === c ? catColor(c) : undefined }} onClick={() => setFilter(filter === c ? "all" : c)}>
                <div className="label">{c}</div><div className="value" style={{ color: catColor(c) }}>{counts[c]}</div><div className="muted small">{roster.length ? Math.round((counts[c] / roster.length) * 100) : 0}% of class</div>
              </button>
            ))}
          </div>
          {failing.length > 0 && (
            <div className="alert"><span aria-hidden="true">⚠️</span>
              <div><strong>Intervention needed:</strong> {failing.length} student{failing.length > 1 ? "s are" : " is"} predicted to fail {course.code}.
                {commonRisks.length > 0 && <> Most common risk factor{commonRisks.length > 1 ? "s" : ""}: {commonRisks.slice(0, 3).map((r) => `${r.area} (${r.count})`).join(", ")}.</>}
                <span className="muted small" style={{ display: "block" }}>{failing.map(label).join(", ")}</span></div>
            </div>
          )}
          {broken > 0 && <p className="warn">{broken} record(s) could not be predicted; the details are in the system log.</p>}
          {unmarked > 0 && <p className="muted small">{unmarked} student{unmarked === 1 ? " has" : "s have"} no marks yet, so there is no prediction for them; enter marks in the Gradebook.</p>}
          <div className="filters"><span className="muted small">Show:</span>
            {["all", ...CATEGORIES].map((f) => <button key={f} className={`f ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>{f === "all" ? `All (${roster.length})` : `${f} (${counts[f]})`}</button>)}
            <span className="muted small" style={{ marginLeft: "auto" }}>Click a student for the full breakdown.</span>
          </div>
          <div className="card" style={{ padding: 0, overflowX: "auto" }}>
            <table className="roster sticky-first">
              <thead><tr><th>Student</th><th>ID</th><th>Predicted</th><th>Score</th><th>Certainty</th><th>Attendance</th>{config.items.map((i) => <th key={i.id} className="num">{i.name}<div className="muted" style={{ fontWeight: 400 }}>/ {i.max}</div></th>)}<th>Risk factors</th></tr></thead>
              <tbody>
                {shown.map((s) => {
                  const p = s.prediction;
                  const a = p?.fuzzy.memberships.absence;
                  return (
                    <tr key={s.id} className={`clickable ${p && RANK[p.category] <= 1 ? "at-risk" : ""}`} onClick={() => setDetailId(s.id)}>
                      <td>{showNames ? s.name : <span className="muted">hidden</span>}</td><td className="mono">{s.id}</td>
                      <td>{p ? <Tag category={p.category} /> : s.noMarks ? <span className="muted small">no marks yet</span> : <span className="warn">error</span>}</td>
                      <td className="mono">{p?.score ?? "—"}</td><td className="mono">{p ? p.fuzzy.certainty.toFixed(2) : "—"}</td>
                      <td className="mono" style={{ color: a && (a.Warning >= 0.25 || a.Critical >= 0.5) ? "var(--low)" : undefined }}>{s.enrollment.attendance}%</td>
                      {config.items.map((i) => <td key={i.id} className="num mono">{formatRaw(s.enrollment.marks?.[i.id] ?? null, i.max) || <span className="muted">—</span>}</td>)}
                      <td className="small">{p?.riskFactors.map((r) => r.area).join(", ") || <span className="muted">none</span>}</td>
                    </tr>
                  );
                })}
                {shown.length === 0 && <tr><td colSpan={7 + config.items.length} className="muted" style={{ textAlign: "center" }}>No students in this category.</td></tr>}
              </tbody>
            </table>
          </div>
          <ChatPanel role="instructor" storageKey={`${user.id}.${courseCode}`} context={chatContext} accent="var(--violet)" title="Ask about this class"
            chips={["Which students should I contact first?", "What is driving the Fail predictions?", "Suggest a review session for the common weak areas", "Would making the final out of 30 change the picture?"]} />
        </>
      )}

      {tab === "gradebook" && (
        <Gradebook course={courseCode} config={config} roster={roster} showNames={showNames} focusId={focusId} onDirtyChange={setDirty}
          onSave={(changes, reason) => onGradeChanges(courseCode, changes, reason)}
          onBulk={(itemId, adjustments, reason, note) => onGradeChanges(courseCode, adjustments.map((a) => ({ studentId: a.studentId, kind: "mark", itemId, to: a.newPct, type: "bulk", note })), reason)} />
      )}

      {tab === "sources" && (
        <div className="stack">
          <MoodlePanel key={courseCode} course={courseCode} config={config} sources={sources} />
          <PortalImport sources={sources} allowedCourses={taught} />
        </div>
      )}

      {tab === "rules" && (
        <SchemeEditor course={courseCode} config={config} roster={roster}
          onSaveScheme={(items, reason) => onSaveScheme(courseCode, items, reason)}
          onSaveThresholds={(t) => onSaveThresholds(courseCode, t)} />
      )}

      {tab === "history" && <ChangeLog entries={courseAudit} title={`Change history — ${courseCode}`} showNames={showNames} />}

      {tab === "model" && <ModelSettings onLlmChange={onLlmChange} />}

      {detail && (
        <StudentDetail row={detail} course={course} config={config} showNames={showNames} onClose={() => setDetailId(null)}
          onEdit={() => { setDetailId(null); setFocusId(detail.id); setTab("gradebook"); }} />
      )}
    </div>
  );
}
