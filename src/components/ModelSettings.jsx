import React, { useState } from "react";
import { MODEL_OPTIONS, LLM_DEFAULTS } from "../config.js";
import { loadLlmSettings, saveLlmSettings, pingModel } from "../llm/client.js";

// Which local Ollama model answers, and how. Stored per device (localStorage).
export default function ModelSettings({ onLlmChange }) {
  const [llm, setLlm] = useState(loadLlmSettings());
  const [ping, setPing] = useState(null);
  const set = (k, v) => setLlm((x) => ({ ...x, [k]: v }));

  async function testModel() {
    setPing({ checking: true });
    saveLlmSettings(llm);
    const r = await pingModel();
    setPing(r);
    onLlmChange?.();
  }

  return (
    <section className="card settings">
      <h3>AI model (Ollama, on this computer)</h3>
      <p className="muted small">
        Ollama runs locally at <code className="mono">http://localhost:11434</code>; nothing is sent to the internet. Larger models (more parameters) reason better but need more memory and answer more slowly. Install one with{" "}
        <code className="mono">ollama pull &lt;model&gt;</code>. The prediction itself never depends on the model: it comes from the fuzzy engine.
      </p>
      <div className="fields">
        <div className="field" style={{ gridColumn: "span 2" }}><label>Ollama URL</label><input value={llm.baseUrl} onChange={(e) => set("baseUrl", e.target.value)} /></div>
        <div className="field" style={{ gridColumn: "span 2" }}>
          <label>Model</label>
          <select value={MODEL_OPTIONS.some((m) => m.id === llm.model) ? llm.model : "custom"} onChange={(e) => e.target.value !== "custom" && set("model", e.target.value)}>
            {MODEL_OPTIONS.map((m) => <option key={m.id} value={m.id}>{m.id} — {m.params} parameters, {m.size} download — {m.note}</option>)}
            <option value="custom">other (type the name below)</option>
          </select>
          <input style={{ marginTop: 6 }} value={llm.model} onChange={(e) => set("model", e.target.value)} placeholder="any name from: ollama list" />
        </div>
        <div className="field"><label>Temperature</label><input type="number" min={0} max={2} step={0.1} value={llm.temperature} onChange={(e) => set("temperature", Number(e.target.value))} /></div>
        <div className="field"><label>Max reply tokens</label><input type="number" min={64} max={4096} step={50} value={llm.maxTokens} onChange={(e) => set("maxTokens", Number(e.target.value))} /></div>
        <div className="field"><label>Timeout (s)</label><input type="number" min={5} value={Math.round(llm.timeoutMs / 1000)} onChange={(e) => set("timeoutMs", Number(e.target.value) * 1000)} /></div>
      </div>
      <div className="actions">
        <button className="btn primary" onClick={testModel}>Save & test connection</button>
        <button className="btn ghost" onClick={() => setLlm({ ...LLM_DEFAULTS })}>Defaults</button>
        {ping?.checking && <span className="muted small">checking…</span>}
        {ping && !ping.checking && (ping.ok
          ? <span className={ping.hasModel ? "ok" : "warn"}>{ping.hasModel ? `Connected — ${llm.model}${ping.parameterSize ? ` (${ping.parameterSize} parameters)` : ""} is ready.` : `Ollama is running, but "${llm.model}" is not installed. Run: ollama pull ${llm.model}`}</span>
          : <span className="warn">Not reachable ({ping.error}). Is Ollama running? If the page is opened from a file, set OLLAMA_ORIGINS=* and restart Ollama.</span>)}
      </div>
    </section>
  );
}
