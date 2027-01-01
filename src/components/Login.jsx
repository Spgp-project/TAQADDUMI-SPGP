import React, { useState } from "react";
import { DEMO_ACCOUNTS } from "../data/accounts.js";

export default function Login({ onLogin, mode, notice, onShowRecords }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await onLogin(identifier, password);
    if (r?.error) { setError(r.error); setBusy(false); } // on success this screen is replaced
  }
  function useDemo(a) { setIdentifier(a.email); setPassword(a.password); setError(""); }

  return (
    <div className="login">
      <div className="login-card">
        <p className="muted small">AlMaarefa University · Computer Science graduation project</p>
        <h1>Student Performance & Grade Prediction</h1>
        <p className="muted">Sign in with your university account. Your role (student, instructor or registrar) is detected automatically.</p>
        {notice && <div className="form-error" role="status" style={{ marginTop: 12 }}>{notice}</div>}
        <form className="login-form" onSubmit={submit}>
          <label className="field"><span>University ID, username, or email</span>
            <input autoFocus autoComplete="username" value={identifier} onChange={(e) => { setIdentifier(e.target.value); setError(""); }} placeholder="e.g. 4410123 · abdulaziz · abdulaziz@um.edu.sa" /></label>
          <label className="field"><span>Password</span>
            <div className="pw">
              <input type={showPw ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} />
              <button type="button" className="btn ghost sm" onClick={() => setShowPw((v) => !v)}>{showPw ? "Hide" : "Show"}</button>
            </div></label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="btn primary wide" disabled={!identifier || !password || busy}>Sign in</button>
        </form>
        <details className="demo-accounts">
          <summary>Demo accounts (prototype only)</summary>
          <table>
            <thead><tr><th>Role</th><th>Name</th><th>ID</th><th>Username</th><th>Email</th><th>Password</th><th></th></tr></thead>
            <tbody>
              {DEMO_ACCOUNTS.map((a) => (
                <tr key={a.id}>
                  <td className="small" style={{ textTransform: "capitalize" }}>{a.role}</td>
                  <td className="small">{a.name}<div className="muted" style={{ fontSize: 11 }}>{a.note}</div></td>
                  <td className="mono">{a.id}</td><td className="mono">{a.username}</td><td className="mono">{a.email}</td><td className="mono">{a.password}</td>
                  <td><button type="button" className="btn sm" onClick={() => useDemo(a)}>Use</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <div className="notice real-notice">
          <span aria-hidden="true">📊</span>
          <span><strong>Fictional people, real records, kept apart.</strong> Everybody you can sign in as is fictional. The predictions are tested on 871 real, anonymous course records from two universities, shown by record number only.{" "}
            <button type="button" className="btn sm" onClick={onShowRecords}>Open the real records</button></span>
        </div>
        <div className="notice" style={{ marginTop: 10 }}>
          <span aria-hidden="true">🔒</span>
          <span>{mode === "server"
            ? "Prototype sign-in: the server checks the password against a stored hash; a deployed system would sign in through the university's identity provider."
            : "Prototype sign-in: the course codes are real, and passwords are checked inside the browser in plain text, only to demonstrate the workflow; a deployed system would sign in through the university's identity provider."} Only anonymized numbers are sent to the AI model, which runs on this computer through Ollama.</span>
        </div>
      </div>
    </div>
  );
}
