import React, { useEffect, useMemo, useState } from "react";
import { log, LEVELS, formatEntry } from "../log.js";

const LEVEL_CLASS = { debug: "lv-debug", info: "lv-info", warn: "lv-warn", error: "lv-error" };

// System log: everything the app recorded (sign-ins, grade changes, model calls, warnings, crashes).
export default function LogViewer() {
  const [tick, setTick] = useState(0);
  const [minLevel, setMinLevel] = useState("info");
  const [cat, setCat] = useState("");
  const [text, setText] = useState("");
  const [open, setOpen] = useState(null);
  useEffect(() => log.subscribe(() => setTick((t) => t + 1)), []);

  const list = useMemo(() => log.entries({ minLevel, cat: cat || null, text }).slice().reverse(), [tick, minLevel, cat, text]);
  const counts = log.counts();
  const cats = log.categories();

  return (
    <section className="card">
      <div className="section-title">
        <div>
          <h3>System log</h3>
          <p className="muted small">
            {counts.error} errors · {counts.warn} warnings · {counts.info} info · {counts.debug} debug — last {list.length} shown, newest first.{" "}
            {log.storageOk() ? "Saved on this device, so it survives a reload or a crash." : "Storage is blocked: the log is kept in memory only."}
          </p>
        </div>
        <div className="hdr-actions">
          <button className="btn sm" onClick={() => log.download()}>Download log</button>
          <button className="btn ghost sm" onClick={() => confirm("Clear the whole log?") && log.clear()}>Clear</button>
        </div>
      </div>
      <div className="filters" style={{ margin: "0 0 10px" }}>
        <select value={minLevel} onChange={(e) => setMinLevel(e.target.value)} aria-label="Minimum level">
          {LEVELS.map((l) => <option key={l} value={l}>{l} and above</option>)}
        </select>
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="">all categories</option>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input placeholder="Search messages and data…" value={text} onChange={(e) => setText(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
      </div>
      <div className="logtable">
        {list.length === 0 && <div className="empty">No entries match.</div>}
        {list.slice(0, 300).map((e, i) => (
          <div key={`${e.t}-${i}`} className={`logrow ${LEVEL_CLASS[e.level]}`} onClick={() => setOpen(open === i ? null : i)}>
            <span className="mono small">{e.t.slice(11, 19)}</span>
            <span className={`lv ${LEVEL_CLASS[e.level]}`}>{e.level}</span>
            <span className="mono small">{e.cat}</span>
            <span className="small">{e.msg}</span>
            {open === i && <pre className="mono">{formatEntry(e)}</pre>}
          </div>
        ))}
      </div>
    </section>
  );
}
