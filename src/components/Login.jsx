import React, { useState } from "react";
import { DEMO_ACCOUNTS } from "../data/accounts.js";

export default function Login({ onLogin }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");

  function submit(e) {
    e?.preventDefault();
    const r = onLogin(identifier, password);
    if (r?.error) setError(r.error);
  }
  function useDemo(a) { setIdentifier(a.email); setPassword(a.password); setError(""); }

  return (
    <div className="login">
      <div className="login-card">
        <p className="muted small">AlMaarefa University · Computer Science graduation project</p>
        <h1>Student Performance & Grade Prediction</h1>
        <p className="muted">Sign in with your university account. Your role (student, instructor or registrar) is detected automatically.</p>
        <form className="login-form" onSubmit={submit}>
          <label className="field"><span>University ID, username, or email</span>
            <input autoFocus autoComplete="username" value={identifier} onChange={(e) => { setIdentifier(e.target.value); setError(""); }} placeholder="e.g. 4410123 · abdulaziz · abdulaziz@um.edu.sa" /></label>
          <label className="field"><span>Password</span>
            <div className="pw">
              <input type={showPw ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} />
              <button type="button" className="btn ghost sm" onClick={() => setShowPw((v) => !v)}>{showPw ? "Hide" : "Show"}</button>
            </div></label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="btn primary wide" disabled={!identifier || !password}>Sign in</button>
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
        <div className="notice">
          <span aria-hidden="true">🔒</span>
          <span>Prototype sign-in: the people are fictional (the course codes are real) and passwords are checked inside the browser in plain text, only to demonstrate the workflow; a deployed system would sign in through the university's identity provider. Only anonymized numbers are sent to the AI model, which runs on this computer through Ollama.</span>
        </div>
      </div>
    </div>
  );
}
