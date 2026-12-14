import React, { useState } from "react";
import { runBenchmark, loadLlmSettings } from "../llm/client.js";

const f = (v, d = 1) => (v === null || v === undefined ? "—" : Number(v).toFixed(d));

// Measures what the local model really does on this computer (for Chapter 5).
// Each run is the real study-plan request for one student/course, one after the other.
export default function Benchmark({ samples }) {
  const [runs, setRuns] = useState(5);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);

  async function start() {
    setBusy(true);
    setResult(null);
    setCopied(false);
    const pool = samples.slice(0, runs);
    const r = await runBenchmark(pool, (i, n) => setProgress({ i, n }));
    setResult(r);
    setBusy(false);
  }

  function asText() {
    const s = result.summary;
    const lines = [
      `TAQADDUMI (SPGP) model benchmark — ${s.when}`,
      `Model: ${s.model} · runs: ${s.runs} · valid JSON: ${s.validJson} · malformed JSON: ${s.malformedJson} · unreachable: ${s.unreachable}`,
      `Latency (s): median ${f(s.medianLatencyS)} · min ${f(s.minLatencyS)} · max ${f(s.maxLatencyS)} · first-run load ${f(s.firstRunLoadS)}`,
      `Generation speed: median ${f(s.medianTokensPerS)} tokens/s`,
      `Browser: ${s.userAgent}`,
      "",
      "run\tsample\tresult\tlatency_s\tload_s\toutput_tokens\ttokens_per_s",
      ...result.rows.map((r) => [r.run, r.sample, r.jsonValid ? "valid JSON" : r.reached ? "malformed JSON" : "unreachable", f(r.latencyS, 2), f(r.loadS, 2), r.outputTokens ?? "—", f(r.tokensPerS)].join("\t")),
    ];
    return lines.join("\n");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(asText());
      setCopied(true);
    } catch {
      const blob = new Blob([asText()], { type: "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "taqaddumi-benchmark.txt";
      a.click();
    }
  }

  return (
    <section className="card settings">
      <h3>Model benchmark</h3>
      <p className="muted small">
        Sends the real study-plan request {runs} times, one after the other, to <span className="mono">{loadLlmSettings().model}</span> and records Ollama's own timings
        (model load, tokens generated, tokens per second) and whether the reply was valid JSON. The samples are spread from the lowest to the highest predicted score. Run it on the computer used for the demonstration and copy the results into the report.
      </p>
      <div className="actions">
        <label className="field" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span className="small muted">Runs</span>
          <select value={runs} onChange={(e) => setRuns(Number(e.target.value))} disabled={busy}>
            {[3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button className="btn primary" onClick={start} disabled={busy || !samples.length}>{busy ? "Running…" : "Run benchmark"}</button>
        {busy && progress && <span className="muted small">request {Math.min(progress.i + 1, progress.n)} of {progress.n} (the first one includes loading the model)</span>}
        {result && <button className="btn" onClick={copy}>{copied ? "Copied" : "Copy results"}</button>}
      </div>
      {result && (
        <>
          <div className="grid4" style={{ marginTop: 12 }}>
            <div className="card stat"><div className="label">Valid JSON replies</div><div className="value">{result.summary.validJson}/{result.summary.runs}</div></div>
            <div className="card stat"><div className="label">Median latency</div><div className="value">{f(result.summary.medianLatencyS)} s</div></div>
            <div className="card stat"><div className="label">First-run model load</div><div className="value">{f(result.summary.firstRunLoadS)} s</div></div>
            <div className="card stat"><div className="label">Median speed</div><div className="value">{f(result.summary.medianTokensPerS)} <span className="small muted">tok/s</span></div></div>
          </div>
          {result.summary.unreachable > 0 && <p className="warn" style={{ marginTop: 8 }}>{result.summary.unreachable} request(s) did not reach the model; check that Ollama is running and the model is installed.</p>}
          <div style={{ overflowX: "auto", marginTop: 10 }}>
            <table>
              <thead><tr><th>Run</th><th>Sample</th><th>Result</th><th>Latency (s)</th><th>Load (s)</th><th>Output tokens</th><th>Tokens/s</th></tr></thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.run}>
                    <td className="mono">{r.run}</td><td className="small">{r.sample}</td>
                    <td className="small">{r.jsonValid ? <span className="ok">valid JSON</span> : r.reached ? <span className="warn">malformed JSON</span> : <span className="warn" title={r.error}>unreachable</span>}</td>
                    <td className="mono">{f(r.latencyS, 2)}</td><td className="mono">{f(r.loadS, 2)}</td><td className="mono">{r.outputTokens ?? "—"}</td><td className="mono">{f(r.tokensPerS)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
