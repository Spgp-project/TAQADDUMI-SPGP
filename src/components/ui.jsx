import React from "react";
import { CATEGORY_COLORS } from "../config.js";
import { log } from "../log.js";

export const catColor = (c) => CATEGORY_COLORS[c] || "#94a0b8";

/**
 * Phones show the list and its detail panel in one column, so the panel for the item just
 * tapped opens below the list, out of sight, and the tap seems to do nothing. This scrolls
 * the panel into view; on wider screens (side-by-side layout) it does nothing.
 */
export function revealOnNarrow(el) {
  if (!el || typeof window === "undefined" || !window.matchMedia?.("(max-width: 900px)").matches) return;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => {
    try {
      el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    } catch (e) {
      log.warn("ui", "Could not scroll the opened panel into view", { error: e });
    }
  });
}

export function Tag({ category }) {
  return <span className="tag" style={{ background: catColor(category) }}>{category}</span>;
}

export function Bar({ value, color }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="bar" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${v}%`, background: color }} />
    </div>
  );
}

export function MetRow({ label, value, threshold, color }) {
  const below = typeof threshold === "number" && value < threshold;
  return (
    <div className="metrow">
      <span>{label}</span>
      <Bar value={value} color={below ? "var(--low)" : color} />
      <span className="mono" style={{ textAlign: "right", color: below ? "var(--low)" : "inherit" }}>{value == null ? "-" : `${value}%`}</span>
    </div>
  );
}

export function DonutRing({ value, size = 120, stroke = 12, color = "var(--blue)", label = "attendance" }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="donut" style={{ position: "relative", width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`${label} ${v}%`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--bg)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <div className="center"><strong>{v}%</strong>{label}</div>
    </div>
  );
}

// Tiny Markdown renderer: paragraphs, bullets, **bold**, _italic_, `code`.
export function md(text) {
  const inline = (s) =>
    s
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\s)_(.+?)_(?=\s|$|[.,;:!?])/g, "$1<em>$2</em>")
      .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/`(.+?)`/g, "<code>$1</code>");
  const blocks = [];
  let list = [];
  const flush = () => { if (list.length) { blocks.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join("")}</ul>`); list = []; } };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (/^([-*•]|\d+[.)])\s+/.test(line)) list.push(line.replace(/^([-*•]|\d+[.)])\s+/, ""));
    else { flush(); if (line) blocks.push(`<p>${inline(line.replace(/^#+\s*/, ""))}</p>`); }
  }
  flush();
  return { __html: blocks.join("") };
}

export function SourceMeta({ source, model, latencyMs, error }) {
  return (
    <div className="meta">
      <span className={`badge ${source}`}>{source === "live" ? "live model" : "fuzzy-engine fallback"}</span>
      <span className="badge mono">{model}</span>
      {latencyMs != null && <span>{(latencyMs / 1000).toFixed(1)}s</span>}
      {error && <span className="warn">({error})</span>}
    </div>
  );
}

// Shows exactly what was sent to the model and what came back, unparsed.
export function DebugPanel({ debug }) {
  if (!debug) return null;
  return (
    <div className="debug">
      {debug.thinking && (
        <details open><summary>Model reasoning</summary><pre>{debug.thinking}</pre></details>
      )}
      <details><summary>Prompt sent ({debug.request.length} messages)</summary>
        {debug.request.map((m, i) => (
          <div key={i} className="dmsg"><span className={`drole ${m.role}`}>{m.role}</span><pre>{m.content}</pre></div>
        ))}
      </details>
      <details><summary>Raw reply</summary><pre>{debug.raw || "(no reply — model unreachable)"}</pre></details>
    </div>
  );
}

/** One grade item: bar of the percentage, raw marks "14 / 20", red when below its risk threshold. */
export function ItemRow({ item, threshold, emptyText = "not marked yet" }) {
  const pct = item.pct;
  const below = pct !== null && typeof threshold === "number" && pct < threshold;
  return (
    <div className="metrow">
      <span title={item.kind}>{item.name}</span>
      {pct === null ? <span className="muted small">{emptyText}</span> : <Bar value={pct} color={below ? "var(--low)" : "var(--blue)"} />}
      <span className="mono" style={{ textAlign: "right", color: below ? "var(--low)" : "inherit", whiteSpace: "nowrap" }}>
        {pct === null ? `— / ${item.max}` : `${fmtNum(item.raw)} / ${item.max}`}
      </span>
    </div>
  );
}

export const fmtNum = (v) => (v === null || v === undefined ? "—" : Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100));

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={active === t.id} className={`tab ${active === t.id ? "on" : ""}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.badge ? <span className="tab-badge">{t.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}
