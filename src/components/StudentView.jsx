import React, { useEffect, useMemo, useRef, useState } from "react";
import { COURSE_BY_CODE } from "../data/courses.js";
import { predictEnrollment, hasAnyMark } from "../data/predictions.js";
import { getRecommendation, buildStudentChatContext } from "../llm/client.js";
import { DEMO_WEEK } from "../config.js";
import { Tag, catColor, SourceMeta, DebugPanel, revealOnNarrow } from "./ui.jsx";
import CourseBreakdown from "./CourseBreakdown.jsx";
import ChatPanel from "./ChatPanel.jsx";
import FuzzyPanel from "./FuzzyPanel.jsx";

export default function StudentView({ user, courseConfigs }) {
  const rows = useMemo(
    () =>
      Object.keys(user.enrollments || {})
        .filter((code) => COURSE_BY_CODE[code] && courseConfigs[code])
        .map((code) => ({ code, course: COURSE_BY_CODE[code], config: courseConfigs[code], enrollment: user.enrollments[code], noMarks: !hasAnyMark(user.enrollments[code], courseConfigs[code].items), prediction: predictEnrollment(user, code, courseConfigs[code]) })),
    [user, courseConfigs]
  );
  const unassessed = (user.unassessed || []).filter((code) => COURSE_BY_CODE[code]);
  const [selected, setSelected] = useState(rows[0]?.code || null);
  useEffect(() => { if (rows.length && !rows.some((r) => r.code === selected)) setSelected(rows[0].code); }, [rows]);
  const [recs, setRecs] = useState({});
  const [loading, setLoading] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const detailRef = useRef(null);
  const row = rows.find((r) => r.code === selected);
  const p = row?.prediction;

  const recKey = row && p ? `${user.id}:${selected}:${JSON.stringify(row.enrollment)}:${JSON.stringify(row.config)}` : null;
  useEffect(() => {
    let cancelled = false;
    if (!recKey || recs[recKey]) return undefined;
    setLoading(true);
    getRecommendation(row.course, p, row.enrollment.attendance).then((rec) => {
      if (!cancelled) { setRecs((r) => ({ ...r, [recKey]: rec })); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, [recKey]);
  const rec = recKey ? recs[recKey] : null;

  if (!rows.length) {
    return (
      <div className="main">
        <h2>Your semester at week {DEMO_WEEK}</h2>
        <p className="muted">You have no graded courses this semester. Ask the registrar to add your courses.</p>
        {unassessed.length > 0 && <p className="muted small">Not predicted: {unassessed.map((c) => `${c} ${COURSE_BY_CODE[c].name}`).join(", ")}.</p>}
      </div>
    );
  }

  const predicted = rows.filter((r) => r.prediction);
  const counts = predicted.reduce((a, r) => ((a[r.prediction.category] = (a[r.prediction.category] || 0) + 1), a), {});
  const atRisk = predicted.filter((r) => ["Low", "Fail"].includes(r.prediction.category)).length;
  const avgAtt = Math.round(rows.reduce((a, r) => a + (Number(r.enrollment.attendance) || 0), 0) / rows.length);
  const totalRisks = predicted.reduce((a, r) => a + r.prediction.riskFactors.length, 0);

  // Only anonymized numbers and engine output go to the model; never the student's name.
  const chatContext = p && buildStudentChatContext(row.course, p, row.enrollment.attendance, DEMO_WEEK, predicted.filter((r) => r.code !== selected).map((r) => ({ course: r.code, category: r.prediction.category })));

  return (
    <div className="main">
      <div className="section-title">
        <div><h2>Your semester at week {DEMO_WEEK}</h2><p className="muted small">{user.program} · {rows.length} graded course{rows.length === 1 ? "" : "s"} · predictions update as soon as your instructors record new marks</p></div>
      </div>
      <div className="grid4">
        <div className="card stat"><div className="label">Courses on track (High)</div><div className="value" style={{ color: "var(--high)" }}>{counts.High || 0}</div></div>
        <div className="card stat"><div className="label">Courses needing attention</div><div className="value" style={{ color: atRisk ? "var(--fail)" : "var(--high)" }}>{atRisk}</div></div>
        <div className="card stat"><div className="label">Average attendance</div><div className="value">{avgAtt}%</div></div>
        <div className="card stat"><div className="label">Open risk factors</div><div className="value">{totalRisks}</div></div>
      </div>

      <div className="cols">
        <div className="course-list">
          {rows.map((r) => (
            <button key={r.code} className={`course ${r.code === selected ? "active" : ""}`} style={{ borderLeftColor: r.prediction ? catColor(r.prediction.category) : "var(--line)" }} onClick={() => { setSelected(r.code); revealOnNarrow(detailRef.current); }}>
              <div className="row"><span className="code">{r.code} · {r.course.credits} cr</span>{r.prediction ? <Tag category={r.prediction.category} /> : <span className={r.noMarks ? "muted small" : "warn"}>{r.noMarks ? "no marks yet" : "no prediction"}</span>}</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>{r.course.name}</div>
              {r.prediction && <div className="muted small">score {r.prediction.score} · {r.prediction.riskFactors.length} risk factor{r.prediction.riskFactors.length === 1 ? "" : "s"}</div>}
            </button>
          ))}
          {unassessed.length > 0 && (
            <div className="card small muted">
              <strong style={{ color: "var(--text)" }}>Not predicted</strong>
              {unassessed.map((c) => <div key={c}>{c} {COURSE_BY_CODE[c].name}</div>)}
              <div style={{ marginTop: 4 }}>Training and graduation-project courses are not graded with a midterm and a final, so the engine makes no prediction for them.</div>
            </div>
          )}
        </div>

        <div ref={detailRef} className="reveal-target">
          <section className="card">
            <div className="section-title">
              <div><h3>{row.course.code} {row.course.name}</h3><span className="muted small">level {row.course.level} · {row.course.credits} credit hours</span></div>
              {p && (
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span className="score-pill">score <strong>{p.score}</strong></span>
                  <Tag category={p.category} />
                </div>
              )}
            </div>
            {p ? <CourseBreakdown prediction={p} config={row.config} attendance={row.enrollment.attendance} />
              : row.noMarks ? <p className="muted">No marks have been recorded in this course yet, so there is no prediction. It appears after your first assessment is marked.</p>
              : <div className="form-error">The prediction for this course could not be computed. The error has been logged; ask the registrar to check your record.</div>}
          </section>

          {p && <FuzzyPanel prediction={p} thresholds={row.config.thresholds} />}

          {p && (
            <section className="card rec">
              <div className="section-title">
                <h3>Personalized study plan</h3>
                {rec && (
                  <div className="hdr-actions">
                    <label className="toggle"><input type="checkbox" checked={showDebug} onChange={(e) => setShowDebug(e.target.checked)} />Show prompt & raw reply</label>
                    <button className="btn ghost sm" onClick={() => setShowJson((v) => !v)}>{showJson ? "Hide" : "Show"} JSON</button>
                  </div>
                )}
              </div>
              {loading || !rec ? <div className="typing">Writing your plan with the local model… (the fuzzy engine's plan is shown if Ollama is not running)</div>
                : showJson ? <pre className="mono" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify({ ...rec, debug: undefined }, null, 2)}</pre>
                : <>
                    <p className="summary">{rec.summary}</p>
                    {rec.priorities.map((x, i) => <div key={i} className="prio"><span className={`p ${x.priority}`}>{x.priority}</span><span><strong>{x.area}.</strong> {x.action}</span></div>)}
                    <SourceMeta source={rec.source} model={rec.model} latencyMs={rec.latencyMs} error={rec.error} />
                    {showDebug && <DebugPanel debug={rec.debug} />}
                  </>}
            </section>
          )}

          {p && (
            <ChatPanel role="student" storageKey={`${user.id}.${selected}`} context={chatContext}
              chips={["Why am I in this category?", "What should I do first this week?", "How far am I from the attendance limit?", "What do I need in the final to reach Moderate?"]} />
          )}
        </div>
      </div>
    </div>
  );
}
