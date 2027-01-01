import React, { useEffect, useMemo, useState } from "react";
import { decodeDatasets, datasetProblems, evaluateDataset, recordLabel, BANDS, CERTAIN } from "../data/realRecords.js";
import { fetchRealRecords } from "../data/serverStore.js";
import { getRecommendation } from "../llm/client.js";
import { DEFAULT_THRESHOLDS } from "../data/grades.js";
import { log } from "../log.js";
import { Tag, Tabs, SourceMeta, DebugPanel, catColor, fmtNum } from "./ui.jsx";
import CourseBreakdown from "./CourseBreakdown.jsx";
import FuzzyPanel from "./FuzzyPanel.jsx";

const PAGE = 50;
const share = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "—");
const MODES = [
  { id: "marks", absenceRule: false, label: "Marks only" },
  { id: "rule", absenceRule: true, label: "With AlMaarefa's absence rule" },
];

// Real, anonymous student records beside their real results: this is where the predictions are tested.
// The records are public, so this view needs no account. They never mix with SPGP's own accounts.
export default function RealRecords({ fromServer, onClose, closeLabel }) {
  const [loaded, setLoaded] = useState(() => (fromServer ? null : { datasets: decodeDatasets(), from: "the copy built into this page" }));
  const [id, setId] = useState("daffodil");
  const [mode, setMode] = useState("marks");
  const [show, setShow] = useState("all"); // all | right | wrong
  const [course, setCourse] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(null); // record number

  useEffect(() => {
    if (!fromServer) return undefined;
    let gone = false;
    fetchRealRecords()
      .then((datasets) => {
        const problems = datasetProblems(datasets);
        if (problems.length) throw new Error(`the records in the database are not complete (${problems.join("; ")})`);
        if (!gone) setLoaded({ datasets, from: "the MySQL database" });
      })
      .catch((e) => {
        log.warn("records", "The real records could not be read from the database; using the built-in copy", { error: e.message });
        if (!gone) setLoaded({ datasets: decodeDatasets(), from: "the copy built into this page", problem: e.message });
      });
    return () => { gone = true; };
  }, [fromServer]);

  const dataset = loaded?.datasets.find((d) => d.id === id) || loaded?.datasets[0];
  const results = useMemo(() => {
    if (!dataset) return null;
    const started = performance.now();
    const r = Object.fromEntries(MODES.map((m) => [m.id, evaluateDataset(dataset, { absenceRule: m.absenceRule })]));
    log.info("records", `Predicted ${dataset.records.length} real records of ${dataset.short} twice`, { ms: Math.round(performance.now() - started), marksOnly: share(r.marks.right, r.marks.n), withAbsenceRule: share(r.rule.right, r.rule.n) });
    return r;
  }, [dataset]);

  if (!dataset) return <div className="loading-screen">Loading the real records…</div>;
  const e = results[mode];
  const courses = [...new Map(dataset.records.map((r) => [`${r.course}|${r.scheme}`, `${r.course} ${r.courseName}${r.scheme === "lab" ? " (lab)" : ""}`]))].sort((a, b) => a[1].localeCompare(b[1]));
  const term = q.trim().toLowerCase();
  const rows = e.rows.filter((x) => (show === "all" || x.right === (show === "right")) && (!course || `${x.record.course}|${x.record.scheme}` === course) && (!term || recordLabel(dataset, x.record).toLowerCase() === term || String(x.record.no) === term));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const detail = open === null ? null : e.rows.find((x) => x.record.no === open);
  const reset = (fn) => (v) => { fn(v); setPage(0); };
  const measures = [
    ["Predicted the real band", (r) => [r.right, r.n]],
    ["Right or one band away", (r) => [r.near, r.n]],
    ["Ended below 70 and was flagged (Low or Fail)", (r) => [r.belowFlagged, r.below]],
    ["Ended at 70 or above but was flagged", (r) => [r.aboveFlagged, r.above]],
    [`Right when the certainty is ${CERTAIN.toFixed(2)} or more`, (r) => [r.sureRight, r.sure]],
    [`Right when the certainty is below ${CERTAIN.toFixed(2)}`, (r) => [r.unsureRight, r.unsure]],
  ];

  return (
    <div className="main real-records">
      <div className="section-title">
        <div><h2>Real student records</h2><p className="muted small">The predictions, tested on {loaded.datasets.reduce((a, d) => a + d.records.length, 0)} real, anonymous course records of two universities. Each record gives the engine only what was known before the final exam; the real result is used only for the comparison.</p></div>
        <button className="btn" onClick={onClose}>{closeLabel}</button>
      </div>
      <Tabs tabs={loaded.datasets.map((d) => ({ id: d.id, label: d.university, badge: d.records.length }))} active={dataset.id} onChange={(v) => { setId(v); setCourse(""); setQ(""); setPage(0); setOpen(null); }} />

      <div className="card source">
        <p><strong>{dataset.university}, {dataset.country}.</strong> {dataset.subject}.</p>
        <p className="small">Source: {dataset.authors} ({dataset.year}). <i>{dataset.title}</i> [Data set]. Zenodo. <a href={`https://doi.org/${dataset.doi}`} target="_blank" rel="noreferrer">https://doi.org/{dataset.doi}</a> · Licence: <a href={dataset.licenceUrl} target="_blank" rel="noreferrer">{dataset.licence}</a></p>
        <p className="muted small">Changes: {dataset.changes} Read from {loaded.from}.</p>
        {loaded.problem && <p className="warn">The database could not be used: {loaded.problem}.</p>}
      </div>

      <div className="two">
        <section className="card">
          <h3>How often the prediction was right</h3>
          <table className="measures">
            <thead><tr><th>Measure</th>{MODES.map((m) => <th key={m.id} className="num">{m.label}</th>)}</tr></thead>
            <tbody>{measures.map(([name, f]) => <tr key={name}><td>{name}</td>{MODES.map((m) => { const [a, b] = f(results[m.id]); return <td key={m.id} className="num"><strong>{share(a, b)}</strong><div className="muted mono">{a} of {b}</div></td>; })}</tr>)}</tbody>
          </table>
          <p className="muted small" style={{ marginTop: 8 }}>With the absence rule is how SPGP runs at AlMaarefa. Neither of these universities appears to bar students at 25% absence, so marks only is the fairer test here.</p>
        </section>
        <section className="card">
          <div className="section-title"><h3>Predicted and real bands</h3>
            <select value={mode} onChange={(x) => { setMode(x.target.value); setPage(0); }} aria-label="Predict with">{MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></div>
          <table className="matrix">
            <thead><tr><th>Real result ↓ · Predicted →</th>{BANDS.map((b) => <th key={b} className="num" style={{ color: catColor(b) }}>{b}</th>)}<th className="num">All</th></tr></thead>
            <tbody>{BANDS.map((real) => <tr key={real}><th style={{ color: catColor(real) }}>{real}</th>{BANDS.map((p) => <td key={p} className={`num mono ${real === p ? "hit" : ""}`}>{e.matrix[real][p]}</td>)}<td className="num mono muted">{BANDS.reduce((a, p) => a + e.matrix[real][p], 0)}</td></tr>)}</tbody>
          </table>
          <p className="muted small" style={{ marginTop: 8 }}>The marked cells are the right predictions. Bands of the real final mark: Fail below {DEFAULT_THRESHOLDS.low}, Low from {DEFAULT_THRESHOLDS.low}, Moderate from {DEFAULT_THRESHOLDS.moderate}, High from {DEFAULT_THRESHOLDS.high}, as in SPGP.</p>
        </section>
      </div>

      <div className="filters"><span className="muted small">Show:</span>
        {[["all", `All (${e.n})`], ["right", `Right (${e.right})`], ["wrong", `Wrong (${e.n - e.right})`]].map(([k, label]) => <button key={k} className={`f ${show === k ? "on" : ""}`} onClick={() => reset(setShow)(k)}>{label}</button>)}
        {courses.length > 1 && <select value={course} onChange={(x) => reset(setCourse)(x.target.value)} aria-label="Course"><option value="">all courses</option>{courses.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>}
        <input placeholder={`Record, e.g. ${dataset.prefix}1`} value={q} onChange={(x) => reset(setQ)(x.target.value)} style={{ width: 150 }} aria-label="Find a record" />
        <span className="muted small" style={{ marginLeft: "auto" }}>Click a record to see how the engine decided.</span>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="roster">
          <thead><tr><th>Record</th><th>Course</th>{courses.length > 1 && <th>Term</th>}<th className="num">Marks before the final</th><th className="num">Absence</th><th>Predicted</th><th className="num">Score</th><th className="num">Certainty</th><th>Real result</th><th className="num">Final mark</th><th>Match</th></tr></thead>
          <tbody>
            {rows.slice(at * PAGE, (at + 1) * PAGE).map(({ record: r, prediction: p, real, right }) => {
              const known = p.items.filter((i) => i.pct !== null);
              return (
                <tr key={r.no} className="clickable" onClick={() => setOpen(r.no)}>
                  <td className="mono">{recordLabel(dataset, r)}</td><td className="small">{r.course} {r.courseName}{r.scheme === "lab" ? " (lab)" : ""}</td>{courses.length > 1 && <td className="small">{r.term}</td>}
                  <td className="num mono">{fmtNum(known.reduce((a, i) => a + i.raw, 0))} / {known.reduce((a, i) => a + i.max, 0)}</td><td className="num mono">{(100 - r.attendance).toFixed(1)}%</td>
                  <td><Tag category={p.category} /></td><td className="num mono">{p.score}</td><td className="num mono">{p.fuzzy.certainty.toFixed(2)}</td>
                  <td><Tag category={real} /></td><td className="num mono">{fmtNum(r.total)}</td><td>{right ? <span className="ok">right</span> : <span className="warn">wrong</span>}</td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={11} className="muted" style={{ textAlign: "center" }}>No records match.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && <div className="actions pager"><button className="btn sm" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</button><span className="small">Page {at + 1} of {pages}</span><button className="btn sm" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</button></div>}

      {detail && <RecordDetail key={`${dataset.id}${open}${mode}`} dataset={dataset} row={detail} mode={MODES.find((m) => m.id === mode)} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RecordDetail({ dataset, row, mode, onClose }) {
  const { record: r, prediction: p, real, right } = row;
  const [plan, setPlan] = useState(null); // null | "working" | the plan
  const [debug, setDebug] = useState(false);
  useEffect(() => {
    const esc = (x) => x.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const config = { items: dataset.schemes[r.scheme], thresholds: DEFAULT_THRESHOLDS };
  const attendance = Math.round(r.attendance * 10) / 10;
  async function write() {
    setPlan("working");
    setPlan(await getRecommendation({ code: r.course, name: r.courseName }, p, attendance));
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal wide" onClick={(x) => x.stopPropagation()} role="dialog" aria-label={`Record ${recordLabel(dataset, r)}`}>
        <div className="section-title">
          <div><h3>Record <span className="mono">{recordLabel(dataset, r)}</span></h3><span className="muted small">{dataset.university} · {r.course} {r.courseName}{r.scheme === "lab" ? " (lab)" : ""}{r.term !== "Not stated" ? ` · ${r.term}` : ""} · row {r.row + 1} of the published file</span></div>
          <div className="hdr-actions"><span className="score-pill">score <strong>{p.score}</strong></span><Tag category={p.category} /><button className="btn ghost sm" onClick={onClose}>Close</button></div>
        </div>
        <div className={`risk verdict ${right ? "good" : ""}`}><strong>Real result: {fmtNum(r.total)} of 100, {real}. The prediction was {right ? "right" : "wrong"}.</strong>Predicted before the final exam ({mode.label.replace(/^(Marks|With)/, (m) => m.toLowerCase())}): {p.category}{p.fuzzy.runnerUp ? `, next most likely ${p.fuzzy.runnerUp.category}` : ""}, certainty {p.fuzzy.certainty.toFixed(2)}.</div>
        <h4 style={{ margin: "14px 0 4px" }}>What the engine saw</h4>
        <CourseBreakdown prediction={{ ...p, items: p.items.filter((i) => i.id !== "att") }} config={config} attendance={attendance} emptyText="not given to the engine" attendanceUsed={mode.absenceRule} />
        <FuzzyPanel prediction={p} thresholds={config.thresholds} />
        <section className="card rec">
          <div className="section-title"><h3>Study plan by the AI model</h3>{plan && plan !== "working" && <label className="toggle"><input type="checkbox" checked={debug} onChange={(x) => setDebug(x.target.checked)} />Show prompt & raw reply</label>}</div>
          {!plan ? <div className="actions"><button className="btn" onClick={write}>Write a study plan for this record</button></div>
            : plan === "working" ? <div className="typing">Writing the plan with the local model…</div>
            : <>
                <p className="summary">{plan.summary}</p>
                {plan.priorities.map((x, i) => <div key={i} className="prio"><span className={`p ${x.priority}`}>{x.priority}</span><span><strong>{x.area}.</strong> {x.action}</span></div>)}
                <SourceMeta source={plan.source} model={plan.model} latencyMs={plan.latencyMs} error={plan.error} />
                {debug && <DebugPanel debug={plan.debug} />}
              </>}
        </section>
      </div>
    </div>
  );
}
