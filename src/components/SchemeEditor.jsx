import React, { useEffect, useMemo, useState } from "react";
import { KINDS, defaultItems, finalProjectItems, defaultCourseConfig, defaultSchemeKind, SCHEME_LABELS, validateItems, totalMarks, diffItems, newItemId, countMarks, THRESHOLD_INFO, DEFAULT_THRESHOLDS, validateThresholds, describeItems } from "../data/grades.js";
import { FINAL_30, FINAL_PROJECT_40 } from "../data/courses.js";
import { absenceSets, standingSets } from "../rules/fuzzy.js";
import { summarizeClass, CATEGORIES } from "../rules/ruleEngine.js";
import { predictEnrollment } from "../data/predictions.js";
import { MembershipPlot, PLOT_COLORS } from "./FuzzyPanel.jsx";
import { catColor } from "./ui.jsx";

const QUICK_MAX = [10, 15, 20];
const ADDABLE = ["quiz", "assignment", "project", "lab", "activity", "other"];
const toDraft = (items) => items.map((i) => ({ ...i, max: String(i.max) }));
const normalize = (items) => items.map((i) => ({ id: i.id, name: String(i.name).trim(), kind: i.kind, max: Number(i.max) }));
const tDraft = (t) => Object.fromEntries(Object.keys(DEFAULT_THRESHOLDS).map((k) => [k, String(t[k])]));
const tNumbers = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v === "" ? NaN : Number(v)]));

function Distribution({ counts, total }) {
  return (
    <span className="dist">
      {CATEGORIES.map((c) => <span key={c} style={{ color: catColor(c) }} title={`${counts[c]} of ${total}`}>{c} {counts[c]}</span>)}
    </span>
  );
}

// "Grading & rules" tab: the instructor decides what the course is marked out of
// (items, their types and maximums) and the thresholds of the prediction engine.
export default function SchemeEditor({ course, config, roster, onSaveScheme, onSaveThresholds }) {
  const [items, setItems] = useState(() => toDraft(config.items));
  const [reason, setReason] = useState("");
  const [thr, setThr] = useState(() => tDraft(config.thresholds));
  const [failed, setFailed] = useState(null); // { where: "scheme" | "thresholds", error }
  const [busy, setBusy] = useState(false);
  useEffect(() => { setItems(toDraft(config.items)); setReason(""); }, [course, config.items]);
  useEffect(() => { setThr(tDraft(config.thresholds)); }, [course, config.thresholds]);

  const norm = normalize(items);
  const errors = validateItems(norm);
  const total = totalMarks(norm);
  const diff = diffItems(config.items, norm);
  const enrollments = roster.map((r) => r.enrollment);
  const marked = (id) => countMarks(enrollments, id);
  const deleted = diff.removed.reduce((a, i) => a + marked(i.id), 0);

  const now = summarizeClass(roster);
  const normKey = JSON.stringify(norm);
  const preview = useMemo(() => {
    if (errors.length || !diff.changed) return null;
    const cfg = { items: norm, thresholds: config.thresholds };
    const removed = new Set(diff.removed.map((i) => i.id));
    return summarizeClass(roster.map((r) => {
      const marks = Object.fromEntries(Object.entries(r.enrollment.marks || {}).filter(([k]) => !removed.has(k)));
      return { prediction: predictEnrollment(r.student, course, cfg, { ...r.enrollment, marks }) };
    }));
  }, [normKey, roster, config.thresholds]);

  const upd = (idx, patch) => setItems((list) => list.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  const remove = (idx) => setItems((list) => list.filter((_, i) => i !== idx));
  function add(kind) {
    const base = KINDS[kind].label;
    const names = new Set(items.map((i) => i.name.trim().toLowerCase()));
    let n = items.filter((i) => i.kind === kind).length + 1;
    let name = n > 1 ? `${base} ${n}` : base;
    while (names.has(name.toLowerCase())) name = `${base} ${++n}`;
    const left = Math.round((100 - total) * 100) / 100;
    setItems([...items, { id: newItemId(), name, kind, max: String(left > 0 ? left : 5) }]);
  }

  async function run(where, fn) {
    if (busy) return;
    setBusy(true);
    const r = await fn();
    setBusy(false);
    setFailed(r?.error ? { where, error: r.error } : null);
  }
  function save() {
    if (errors.length || !diff.changed) return;
    if (deleted > 0 && !confirm(`Removing ${diff.removed.map((i) => i.name).join(", ")} deletes ${deleted} mark${deleted === 1 ? "" : "s"} already entered. Each deleted mark is kept in the change history. Continue?`)) return;
    run("scheme", () => onSaveScheme(norm, reason.trim()));
  }

  const tNum = tNumbers(thr);
  const tErrors = validateThresholds(tNum);
  const tChanged = Object.keys(DEFAULT_THRESHOLDS).some((k) => tNum[k] !== config.thresholds[k]);

  return (
    <div className="stack">
      <section className="card settings">
        <div className="section-title">
          <div>
            <h3>What {course} is marked out of</h3>
            <p className="muted small">Rename, re-weight, add or remove grade items; they must add up to 100. University defaults: midterm out of 20; final exam out of 40, or 30 for {[...FINAL_30].join(", ")}; {[...FINAL_PROJECT_40].join(", ")} has a final project out of 40 instead of a final exam. This course's default: {SCHEME_LABELS[defaultSchemeKind(course)].toLowerCase()}. Marks already entered keep their percentage when you change an item's maximum: 8 / 10 becomes 12 / 15.</p>
          </div>
        </div>
        <div className="scheme-head small muted"><span>Item</span><span>Type (decides the risk rule)</span><span>Out of</span><span /><span>Marked</span><span /></div>
        {items.map((it, idx) => (
          <div key={it.id} className="scheme-row">
            <input value={it.name} onChange={(e) => upd(idx, { name: e.target.value })} aria-label="Item name" />
            <select value={it.kind} onChange={(e) => upd(idx, { kind: e.target.value })} aria-label="Item type">
              {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}{v.rule ? ` — ${v.rule}` : " — standing only"}</option>)}
            </select>
            <input className="max" type="number" min={0} max={100} step={0.5} value={it.max} onChange={(e) => upd(idx, { max: e.target.value })} aria-label={`${it.name} out of`} />
            <span className="quick">{QUICK_MAX.map((v) => <button key={v} type="button" className={`q ${Number(it.max) === v ? "on" : ""}`} onClick={() => upd(idx, { max: String(v) })}>{v}</button>)}</span>
            <span className="small muted">{config.items.some((x) => x.id === it.id) ? `${marked(it.id)} / ${roster.length}` : "new"}</span>
            <button className="btn ghost sm" onClick={() => remove(idx)} aria-label={`Remove ${it.name}`}>Remove</button>
          </div>
        ))}
        <div className="actions">
          <span className="small muted">Add:</span>
          {ADDABLE.map((k) => <button key={k} className="btn ghost sm" onClick={() => add(k)}>+ {KINDS[k].label}</button>)}
        </div>
        <div className="actions">
          <span className="small muted">Presets:</span>
          <button className="btn ghost sm" onClick={() => setItems(toDraft(defaultCourseConfig(course).items))} title={describeItems(defaultCourseConfig(course).items)}>Course default</button>
          <button className="btn ghost sm" onClick={() => setItems(toDraft(defaultItems(40)))} title={describeItems(defaultItems(40))}>Final exam 40</button>
          <button className="btn ghost sm" onClick={() => setItems(toDraft(defaultItems(30)))} title={describeItems(defaultItems(30))}>Final exam 30</button>
          <button className="btn ghost sm" onClick={() => setItems(toDraft(finalProjectItems()))} title={describeItems(finalProjectItems())}>Final project 40</button>
          <button className="btn ghost sm" disabled={!diff.changed} onClick={() => setItems(toDraft(config.items))}>Undo edits</button>
        </div>
        <p className={Math.abs(total - 100) < 1e-9 ? "ok" : "warn"} style={{ marginTop: 10 }}>
          Total {total} / 100{total < 100 ? ` — ${Math.round((100 - total) * 100) / 100} marks left to place` : total > 100 ? ` — ${Math.round((total - 100) * 100) / 100} marks too many` : ""}
        </p>
        {errors.filter((e) => !e.startsWith("The items add up")).map((e) => <p key={e} className="warn">{e}</p>)}
        {diff.changed && !errors.length && (
          <div className="impact small">
            <div>Current predictions: <Distribution counts={now} total={roster.length} /></div>
            <div>With this scheme: {preview ? <Distribution counts={preview} total={roster.length} /> : "—"}</div>
            {deleted > 0 && <div className="warn">Saving deletes {deleted} mark{deleted === 1 ? "" : "s"} of the removed item{diff.removed.length === 1 ? "" : "s"}.</div>}
          </div>
        )}
        <div className="actions">
          <input placeholder="Reason (optional), recorded in the change history" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1, minWidth: 220 }} disabled={!diff.changed} />
          <button className="btn primary" disabled={!!errors.length || !diff.changed || busy} onClick={save}>Save grading scheme</button>
        </div>
        {failed?.where === "scheme" && <div className="form-error" role="alert" style={{ marginTop: 10 }}>Not saved: {failed.error}</div>}
      </section>

      <section className="card settings">
        <h3>Prediction thresholds</h3>
        <p className="muted small">The anchors place the Gaussian membership functions: neighbouring sets cross at exactly 0.5 at each anchor, so a student exactly on a threshold is half in each set. The risk limits flag weak coursework, exams and prerequisites.</p>
        <div className="fields">
          {Object.keys(THRESHOLD_INFO).map((k) => (
            <div className="field" key={k}>
              <label title={THRESHOLD_INFO[k].help}>{THRESHOLD_INFO[k].label}</label>
              <input type="number" min={0} max={100} value={thr[k]} onChange={(e) => setThr({ ...thr, [k]: e.target.value })} />
              <span className="hint">{THRESHOLD_INFO[k].help}</span>
            </div>
          ))}
        </div>
        {tErrors.map((e) => <p key={e} className="warn">{e}</p>)}
        {!tErrors.length && (
          <div className="fz-grid">
            <MembershipPlot title="Absence sets" sets={absenceSets(tNum)} colors={PLOT_COLORS.absence} />
            <MembershipPlot title="Standing sets" sets={standingSets(tNum)} colors={PLOT_COLORS.standing} />
          </div>
        )}
        <div className="actions">
          <button className="btn primary" disabled={!!tErrors.length || !tChanged || busy} onClick={() => run("thresholds", () => onSaveThresholds(tNum))}>Save thresholds</button>
          <button className="btn" onClick={() => setThr(tDraft(DEFAULT_THRESHOLDS))}>Defaults</button>
          <button className="btn ghost" disabled={!tChanged} onClick={() => setThr(tDraft(config.thresholds))}>Undo edits</button>
        </div>
        {failed?.where === "thresholds" && <div className="form-error" role="alert" style={{ marginTop: 10 }}>Not saved: {failed.error}</div>}
      </section>
    </div>
  );
}
