import React, { useEffect, useRef, useState } from "react";
import { absenceSets, standingSets, outputSets, OUTPUT_ORDER } from "../rules/fuzzy.js";
import { catColor } from "./ui.jsx";
import { log } from "../log.js";

const PAD = { l: 28, r: 6, t: 8, b: 22 };

/**
 * Width to draw a plot at. The SVG is scaled to fit its box, so on a phone an 860-wide plot
 * shrinks to about a third and its labels to 3-4 px. When the box is much narrower than the
 * default drawing width, the plot is drawn at the box's own width instead, so text keeps its
 * size; wider screens (desktop) keep the default drawing unchanged.
 */
function useFitWidth(width) {
  const box = useRef(null);
  const [w, setW] = useState(width);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    if (typeof ResizeObserver === "undefined") {
      log.debug("ui", "ResizeObserver is not available; plots keep their default width");
      return undefined;
    }
    const ro = new ResizeObserver((entries) => {
      const cw = Math.floor(entries[0]?.contentRect.width || 0);
      setW(cw > 0 && cw < width * 0.8 ? Math.max(240, cw) : width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  return [box, w];
}

function Axes({ width, height, X, Y }) {
  return (
    <>
      <line x1={PAD.l} y1={Y(0)} x2={width - PAD.r} y2={Y(0)} stroke="var(--line)" />
      <line x1={PAD.l} y1={Y(1)} x2={PAD.l} y2={Y(0)} stroke="var(--line)" />
      <text x={PAD.l - 4} y={Y(1) + 4} fontSize="9" fill="var(--muted)" textAnchor="end">1</text>
      <text x={PAD.l - 4} y={Y(0.5) + 3} fontSize="9" fill="var(--muted)" textAnchor="end">.5</text>
      <text x={PAD.l - 4} y={Y(0) + 3} fontSize="9" fill="var(--muted)" textAnchor="end">0</text>
      <line x1={PAD.l} y1={Y(0.5)} x2={width - PAD.r} y2={Y(0.5)} stroke="var(--line)" strokeDasharray="2 4" />
      {[0, 25, 50, 75, 100].map((v) => <text key={v} x={X(v)} y={height - 6} fontSize="9" fill="var(--muted)" textAnchor="middle">{v}</text>)}
    </>
  );
}

function frame(width, height) {
  const w = width - PAD.l - PAD.r, h = height - PAD.t - PAD.b;
  return { X: (v) => PAD.l + (v / 100) * w, Y: (mu) => PAD.t + (1 - mu) * h };
}

const curve = (f, X, Y) => {
  let d = "";
  for (let v = 0; v <= 100; v += 1) d += `${v === 0 ? "M" : "L"}${X(v).toFixed(1)},${Y(f(v)).toFixed(1)} `;
  return d;
};

/**
 * One input variable: its Gaussian membership curves and, if `x` is given, the crisp input.
 * `degrees` are the engine's own memberships. Without them the legend would be worked out from `x`,
 * which is rounded to one decimal, and could differ from the fired rules below it by 0.01.
 */
export function MembershipPlot({ title, sets, colors, x = null, degrees = null, xLabel = "", width: baseWidth = 420, height = 120 }) {
  const [box, width] = useFitWidth(baseWidth);
  const { X, Y } = frame(width, height);
  const paths = Object.entries(sets).map(([name, f]) => ({ name, d: curve(f, X, Y), mu: x === null ? null : degrees?.[name] ?? f(x) }));
  const active = (p) => p.mu === null || p.mu >= 0.005;
  return (
    <div className="fz-plot" ref={box}>
      <div className="fz-title">{title}{xLabel && <span className="muted small"> — input {xLabel}</span>}</div>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title} membership functions`} style={width !== baseWidth ? { overflow: "visible" } : undefined}>
        <Axes width={width} height={height} X={X} Y={Y} />
        {paths.map((p) => <path key={p.name} d={p.d} fill="none" stroke={colors[p.name]} strokeWidth="2" opacity={active(p) ? 1 : 0.35} />)}
        {x !== null && <line x1={X(x)} y1={Y(1)} x2={X(x)} y2={Y(0)} stroke="var(--text)" strokeDasharray="3 3" />}
        {x !== null && paths.filter((p) => p.mu >= 0.005).map((p) => <circle key={p.name} cx={X(x)} cy={Y(p.mu)} r="4" fill={colors[p.name]} stroke="var(--bg)" strokeWidth="1.5" />)}
      </svg>
      <div className="fz-legend">
        {paths.map((p) => <span key={p.name} style={{ color: colors[p.name], opacity: active(p) ? 1 : 0.5 }}>■ {p.name}{p.mu !== null && <> <span className="mono">{p.mu.toFixed(2)}</span></>}</span>)}
      </div>
    </div>
  );
}

/** Output variable: each Gaussian clipped at its rule strength, their union (shaded) and the centroid. */
function OutputPlot({ thresholds, strength, score, width: baseWidth = 860, height = 140 }) {
  const [box, width] = useFitWidth(baseWidth);
  const { X, Y } = frame(width, height);
  const sets = outputSets(thresholds);
  const union = (v) => Math.max(...OUTPUT_ORDER.map((c) => Math.min(strength[c], sets[c].mf(v))));
  let area = `M${X(0)},${Y(0)} `;
  for (let v = 0; v <= 100; v += 0.5) area += `L${X(v).toFixed(1)},${Y(union(v)).toFixed(1)} `;
  area += `L${X(100)},${Y(0)} Z`;
  return (
    <div className="fz-plot" ref={box}>
      <div className="fz-title">Output: performance <span className="muted small">— each set clipped at its strength, union shaded, centroid = score</span></div>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Output sets and centroid" style={width !== baseWidth ? { overflow: "visible" } : undefined}>
        <Axes width={width} height={height} X={X} Y={Y} />
        {OUTPUT_ORDER.map((c) => <path key={c} d={curve(sets[c].mf, X, Y)} fill="none" stroke={catColor(c)} strokeWidth="1.5" strokeDasharray="4 3" opacity="0.6" />)}
        <path d={area} fill="var(--blue)" opacity="0.28" stroke="var(--blue)" strokeWidth="1.5" />
        <line x1={X(score)} y1={Y(1)} x2={X(score)} y2={Y(0)} stroke="var(--text)" strokeWidth="2" />
        {/* on a narrow (phone) drawing, a high score's label goes left of the line so it stays inside the plot */}
        {width !== baseWidth && X(score) > width - 64
          ? <text x={X(score) - 5} y={Y(0.92)} fontSize="11" fill="var(--text)" textAnchor="end">score {score}</text>
          : <text x={X(score) + 5} y={Y(0.92)} fontSize="11" fill="var(--text)">score {score}</text>}
      </svg>
      <div className="fz-legend">
        {OUTPUT_ORDER.map((c) => <span key={c} style={{ color: catColor(c) }}>┅ {c} (centre {Math.round(sets[c].centre * 10) / 10})</span>)}
      </div>
    </div>
  );
}

const ABS_COLORS = { Safe: "var(--high)", Warning: "var(--moderate)", Critical: "var(--fail)" };
const ST_COLORS = { VeryLow: "var(--fail)", Low: "var(--low)", Medium: "var(--moderate)", High: "var(--high)" };
export const PLOT_COLORS = { absence: ABS_COLORS, standing: ST_COLORS };

export default function FuzzyPanel({ prediction, thresholds, open = false }) {
  const fz = prediction.fuzzy;
  return (
    <details className="card fz" open={open}>
      <summary><strong>How the fuzzy engine decided</strong> <span className="muted small">— Gaussian memberships, fired rules, defuzzified score</span></summary>
      <div className="fz-grid">
        <MembershipPlot title="Absence" sets={absenceSets(thresholds)} colors={ABS_COLORS} x={fz.absence} degrees={fz.memberships.absence} xLabel={`${fz.absence}%`} />
        <MembershipPlot title="Standing (marks so far)" sets={standingSets(thresholds)} colors={ST_COLORS} x={prediction.standing} degrees={fz.memberships.standing} xLabel={`${prediction.standing}%`} />
      </div>
      <div className="fz-rules">
        <div className="fz-title">Fired rules (AND = min, OR = max)</div>
        {fz.fired.map((r) => (
          <div key={r.id} className="fz-rule">
            <span className="mono">{r.id}</span>
            <span>IF absence is <b>{r.absence}</b> AND standing is <b>{r.standing === "*" ? "any" : r.standing}</b> THEN <b style={{ color: catColor(r.then) }}>{r.then}</b></span>
            <span className="fz-strength"><span style={{ width: `${r.strength * 100}%`, background: catColor(r.then) }} /><em className="mono">{r.strength.toFixed(2)}</em></span>
          </div>
        ))}
      </div>
      <div className="fz-out">
        <OutputPlot thresholds={thresholds} strength={fz.strength} score={prediction.score} />
        <div className="fz-bars" style={{ marginTop: 10 }}>
          {OUTPUT_ORDER.map((c) => (
            <div key={c} className="fz-bar"><span className="small" style={{ color: catColor(c) }}>{c}</span><div className="bar"><span style={{ width: `${fz.strength[c] * 100}%`, background: catColor(c) }} /></div><span className="mono">{fz.strength[c].toFixed(2)}</span></div>
          ))}
        </div>
        <p className="small" style={{ marginTop: 8 }}>
          Centroid of the clipped output sets = <strong className="mono">{prediction.score}</strong> / 100. Strongest output set: <strong style={{ color: catColor(fz.fuzzyCategory) }}>{fz.fuzzyCategory}</strong> (certainty {fz.certainty}
          {fz.runnerUp && <>, leaning <span style={{ color: catColor(fz.runnerUp.category) }}>{fz.runnerUp.category}</span> {fz.runnerUp.degree}</>}).
          {fz.fuzzyCategory !== prediction.category && <> Then R8 lowered it to <strong style={{ color: catColor(prediction.category) }}>{prediction.category}</strong> because three or more risk factors are open.</>}
        </p>
      </div>
    </details>
  );
}
