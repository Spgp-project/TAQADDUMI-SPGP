import React, { useEffect, useState } from "react";
import { toRaw } from "../data/grades.js";
import { fmtNum } from "./ui.jsx";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TYPE = { quiz: "quiz", assign: "assignment", manual: "entered by hand", category: "category total", course: "course total" };

// Marks from Moodle for one course: match the grade items once, then fetch, check and confirm.
// The page never sees the address or the token: it asks SPGP's server, and the server asks Moodle.
export default function MoodlePanel({ course, config, sources }) {
  const [info, setInfo] = useState(null); // { configured, site, courses, link } or { error }
  const [editing, setEditing] = useState(null); // { moodleCourseId, items, map }
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState("");
  const server = sources.mode === "server";

  async function load() {
    setBusy("Connecting to Moodle…");
    setInfo(await sources.moodleStatus(course));
    setBusy("");
  }
  useEffect(() => { if (server) load(); }, [server, course]);

  const courseName = (id) => { const c = info?.courses?.find((x) => x.id === Number(id)); return c ? `${c.shortName} · ${c.name}` : ""; };

  async function chooseCourse(id) {
    setMessage(null);
    if (!id) return setEditing({ moodleCourseId: "", items: [], map: {} });
    setBusy("Reading the grade items…");
    const r = await sources.moodleItems(course, id);
    setBusy("");
    if (r.error) return setMessage({ error: r.error });
    const before = info.link?.moodleCourseId === Number(id) ? Object.fromEntries(info.link.items.map((i) => [i.moodleItemId, i.itemId])) : null;
    setEditing({ moodleCourseId: Number(id), items: r.items, map: Object.fromEntries(r.items.map((i) => [i.id, before ? before[i.id] || "" : i.suggested])) });
  }
  async function saveLink() {
    setBusy("Saving…");
    const r = await sources.saveMoodleLink(course, {
      moodleCourseId: editing.moodleCourseId, moodleCourseName: courseName(editing.moodleCourseId),
      items: editing.items.filter((i) => editing.map[i.id]).map((i) => ({ moodleItemId: i.id, name: i.name, itemId: editing.map[i.id] })),
    });
    setBusy("");
    if (r.error) return setMessage({ error: r.error });
    setInfo({ ...info, link: r.link });
    setEditing(null);
    setMessage({ ok: "The matching is saved. Use “Update from Moodle” to fetch the marks." });
  }
  async function update() {
    setMessage(null);
    setPreview(null);
    setBusy("Fetching the marks from Moodle…");
    const r = await sources.previewMoodle(course);
    setBusy("");
    if (r.error) return setMessage({ error: r.error });
    setPreview(r);
  }
  async function confirmUpdate() {
    setBusy("Saving…");
    const r = await sources.confirm(preview.id);
    setBusy("");
    if (r.error) return setMessage({ error: `Not saved: ${r.error}` });
    setPreview(null);
    setMessage({ ok: `Saved: ${plural(r.changed, "mark")} changed. The predictions are updated, and every change is in the change history.${r.rejected ? ` ${r.rejected} could not be saved, because the course was changed in the meantime.` : ""}` });
    setInfo((i) => ({ ...i, link: { ...i.link, lastUpdate: new Date().toISOString() } }));
  }
  function cancel() {
    if (preview.id) sources.cancel(preview.id);
    setPreview(null);
    setMessage({ ok: preview.id ? "Cancelled. Nothing was saved." : null });
  }

  const link = info?.link;
  const gone = link ? link.items.filter((i) => !config.items.some((x) => x.id === i.itemId)) : [];
  const nameOf = (id) => config.items.find((i) => i.id === id)?.name || id;
  const used = editing ? Object.values(editing.map).filter(Boolean).length : 0;

  return (
    <section className="card settings moodle">
      <div className="section-title">
        <div>
          <h3>Marks from Moodle — {course}</h3>
          <p className="muted small">SPGP only reads from Moodle; it cannot change anything there. You see what would change before anything is saved.</p>
        </div>
        {info?.site && <span className="badge live" title={`Moodle ${info.site.release}`}>connected to {info.site.name}</span>}
      </div>

      {!server && <div className="empty">Moodle needs SPGP's server, because the access token must not be on the page. Start it with <code className="mono">npm run server</code> and open the address that it shows. You can still type marks in the Gradebook.</div>}
      {busy && <p className="muted small" role="status">{busy}</p>}
      {info?.error && <><div className="form-error" role="alert">{info.error}</div><div className="actions"><button className="btn" onClick={load} disabled={Boolean(busy)}>Try again</button></div></>}
      {info && !info.error && !info.configured && <div className="empty">Moodle is not set up yet. Enter <code className="mono">MOODLE_URL</code> and <code className="mono">MOODLE_TOKEN</code> in the file <code className="mono">.env</code> and start the server again. The token comes from the Moodle administrator.</div>}
      {message?.error && <div className="form-error" role="alert" style={{ marginTop: 10 }}>{message.error}</div>}
      {message?.ok && <div className="ok" role="status" style={{ marginTop: 10 }}>{message.ok}</div>}

      {info?.configured && !editing && !preview && (link ? (
        <>
          <p className="small" style={{ marginTop: 8 }}>Matched to the Moodle course <b>{link.moodleCourseName || link.moodleCourseId}</b>. {link.lastUpdate ? `Last update: ${new Date(link.lastUpdate).toLocaleString()}.` : "No marks fetched yet."}</p>
          <div className="matches">{config.items.map((it) => { const from = link.items.filter((i) => i.itemId === it.id); return <span key={it.id} className="pill">{it.name} ← {from.length ? from.map((i) => i.name).join(" + ") : "not from Moodle"}</span>; })}</div>
          {gone.length > 0 && <p className="warn">{gone.map((i) => i.name).join(", ")} fed a grade item that no longer exists. Change the matching.</p>}
          <div className="actions">
            <button className="btn primary" onClick={update} disabled={Boolean(busy)}>Update from Moodle</button>
            <button className="btn" onClick={() => chooseCourse(link.moodleCourseId)} disabled={Boolean(busy)}>Change the matching</button>
          </div>
        </>
      ) : (
        <div className="actions"><button className="btn primary" onClick={() => setEditing({ moodleCourseId: "", items: [], map: {} })} disabled={Boolean(busy)}>Match this course to Moodle</button></div>
      ))}

      {editing && (
        <div className="preview">
          <div className="field"><label htmlFor="moodle-course">Moodle course</label>
            <select id="moodle-course" value={editing.moodleCourseId} onChange={(e) => chooseCourse(e.target.value)} disabled={Boolean(busy)}>
              <option value="">Choose the course in Moodle…</option>
              {info.courses.map((c) => <option key={c.id} value={c.id}>{c.shortName} · {c.name}</option>)}
            </select></div>
          {info.courses.length === 0 && <p className="warn">SPGP's Moodle account is in no course yet. The Moodle administrator must add it to your courses as a non-editing teacher.</p>}
          {editing.items.length > 0 && (
            <>
              <p className="muted small" style={{ marginTop: 10 }}>Say once which Moodle item belongs to which grade item of SPGP. Several Moodle items can feed one: their marks are added and divided by the sum of their maxima.</p>
              <div className="table-box">
                <table>
                  <thead><tr><th>In Moodle</th><th className="num">Out of</th><th className="num">Marked</th><th>In SPGP</th></tr></thead>
                  <tbody>
                    {editing.items.map((i) => (
                      <tr key={i.id}>
                        <td>{i.name} <span className="muted small">{TYPE[i.type] || i.type}</span></td><td className="num mono">{i.max ?? "—"}</td><td className="num mono">{i.marks}</td>
                        <td>{i.unusable ? <span className="muted small">{i.unusable}: cannot be used</span> : (
                          <select value={editing.map[i.id]} onChange={(e) => setEditing({ ...editing, map: { ...editing.map, [i.id]: e.target.value } })} aria-label={`${i.name} in SPGP`}>
                            <option value="">do not use</option>
                            {config.items.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.max})</option>)}
                          </select>)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="actions">
            <button className="btn primary" onClick={saveLink} disabled={Boolean(busy) || !used}>Save the matching</button>
            <button className="btn" onClick={() => setEditing(null)} disabled={Boolean(busy)}>Cancel</button>
          </div>
        </div>
      )}

      {preview && (
        <div className="preview">
          <h4>{preview.changes.length ? `${plural(preview.changes.length, "mark")} would change` : "SPGP already has the same marks as Moodle"}</h4>
          <p className="small">{plural(preview.people, "student")} found in both · {plural(preview.unchanged, "mark")} already the same{preview.hidden > 0 && <> · <span className="warn">{plural(preview.hidden, "mark")} hidden from the student in Moodle, not used</span></>}{preview.capped > 0 && <> · {plural(preview.capped, "mark")} above the maximum, counted as full marks</>}</p>
          {preview.changes.length > 0 && (
            <div className="table-box">
              <table>
                <thead><tr><th>Student</th><th>Grade item</th><th className="num">In SPGP</th><th className="num">In Moodle</th><th>From</th></tr></thead>
                <tbody>
                  {preview.changes.map((c) => (
                    <tr key={`${c.studentId}-${c.itemId}`}><td>{c.studentName} <span className="mono muted">{c.studentId}</span></td><td>{nameOf(c.itemId)}</td>
                      <td className="num mono">{c.from === null ? "—" : fmtNum(toRaw(c.from, c.max))} / {c.max}</td><td className="num mono"><b>{fmtNum(toRaw(c.to, c.max))}</b> / {c.max}</td><td className="muted small">{c.note.replace(/^from Moodle: /, "")}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(preview.notes.length > 0 || preview.absent.length > 0) && (
            <details className="small" open={preview.notes.length + preview.absent.length <= 6}>
              <summary className="warn">Please check: {plural(preview.notes.length + preview.absent.length, "student")}</summary>
              <ul>
                {preview.notes.map((n, i) => <li key={i}><b>{n.person}</b> {n.text}.</li>)}
                {preview.absent.map((s) => <li key={s.id}><b>{s.name}</b> ({s.id}) is enrolled in SPGP but was not found in the Moodle course; the marks stay as they are.</li>)}
              </ul>
            </details>
          )}
          <div className="actions">
            {preview.changes.length > 0 && <button className="btn primary" onClick={confirmUpdate} disabled={Boolean(busy)}>Save {plural(preview.changes.length, "change")}</button>}
            <button className="btn" onClick={cancel} disabled={Boolean(busy)}>{preview.changes.length ? "Cancel" : "Close"}</button>
          </div>
        </div>
      )}
    </section>
  );
}
