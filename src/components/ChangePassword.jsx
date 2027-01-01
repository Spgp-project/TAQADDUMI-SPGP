import React, { useState } from "react";

export default function ChangePassword({ onChange, onClose }) {
  const [cur, setCur] = useState(""); const [next, setNext] = useState(""); const [again, setAgain] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (next !== again) return setMsg({ err: "New passwords do not match." });
    if (next.length < 8) return setMsg({ err: "New password must be at least 8 characters." });
    setBusy(true);
    const r = await onChange(cur, next);
    setBusy(false);
    if (r?.error) return setMsg({ err: r.error });
    setMsg({ ok: "Password changed." }); setCur(""); setNext(""); setAgain("");
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Change password</h3>
        <form className="login-form" onSubmit={submit}>
          <label className="field"><span>Current password</span><input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></label>
          <label className="field"><span>New password (8+ characters)</span><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
          <label className="field"><span>Repeat new password</span><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
          {msg?.err && <div className="form-error">{msg.err}</div>}
          {msg?.ok && <div className="ok">{msg.ok}</div>}
          <div style={{ display: "flex", gap: 8 }}><button className="btn primary" disabled={!cur || next.length < 8 || busy}>Save</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
        </form>
      </div>
    </div>
  );
}
