import React, { useEffect, useRef, useState } from "react";
import { askQuestion } from "../llm/client.js";
import { md, SourceMeta, DebugPanel } from "./ui.jsx";
import { STORAGE_KEYS } from "../config.js";
import { log } from "../log.js";

function load(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(list) ? list : [];
  } catch (e) {
    log.warn("chat", "Saved conversation was unreadable and has been reset", { key, error: e });
    return [];
  }
}

// `storageKey` makes the conversation persist across refreshes (one history per course/role).
export default function ChatPanel({ role, context, chips = [], accent = "var(--blue)", title = "Ask the advisor", storageKey }) {
  const key = storageKey ? `${STORAGE_KEYS.chat}.${storageKey}` : null;
  const [messages, setMessages] = useState(() => (key ? load(key) : []));
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const logRef = useRef(null);
  const loadedKey = useRef(key);

  // Switching course/role loads that conversation.
  useEffect(() => {
    if (loadedKey.current === key) return;
    loadedKey.current = key;
    setMessages(key ? load(key) : []);
  }, [key]);
  // Persist every change, but only once the messages belong to the current key.
  useEffect(() => {
    if (!key || loadedKey.current !== key) return;
    try { localStorage.setItem(key, JSON.stringify(messages)); } catch (e) { log.warn("chat", "Conversation could not be saved (storage full or blocked)", { key, error: e }); }
  }, [key, messages]);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages, loading]);

  async function send(text) {
    const q = (text ?? input).trim();
    if (!q || loading) return;
    setInput("");
    const history = messages;
    setMessages((m) => [...m, { role: "user", content: q, at: Date.now() }]);
    setLoading(true);
    const reply = await askQuestion(role, context, history, q);
    setMessages((m) => [...m, { role: "ai", at: Date.now(), ...reply }]);
    setLoading(false);
  }

  function clear() {
    log.info("chat", "Conversation cleared", { key });
    setMessages([]);
    if (key) { try { localStorage.removeItem(key); } catch { /* ignore */ } }
  }

  return (
    <section className="card chat">
      <div className="section-title">
        <h3>{title}</h3>
        <div className="hdr-actions">
          <label className="toggle"><input type="checkbox" checked={showDebug} onChange={(e) => setShowDebug(e.target.checked)} />Show prompt & raw reply</label>
          {messages.length > 0 && <button className="btn ghost sm" onClick={clear}>Clear</button>}
        </div>
      </div>
      <div className="log" ref={logRef}>
        {messages.length === 0 && <div className="empty">Ask anything about this data. Answers are grounded in the fuzzy engine's output{key ? " and saved on this device" : ""}.</div>}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="msg user">{m.content}</div>
          ) : (
            <div key={i} className="msg ai">
              <div dangerouslySetInnerHTML={md(m.content)} />
              <SourceMeta source={m.source} model={m.model} latencyMs={m.latencyMs} error={m.error} />
              {showDebug && <DebugPanel debug={m.debug} />}
            </div>
          )
        )}
        {loading && <div className="typing">Thinking with the local Ollama model…</div>}
      </div>
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((c) => (
            <button key={c} className="chip" onClick={() => send(c)} disabled={loading}>{c}</button>
          ))}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a question…" aria-label="Question" />
        <button className="btn primary" style={{ background: accent }} disabled={loading || !input.trim()}>Send</button>
      </form>
    </section>
  );
}
