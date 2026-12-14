// ---------------------------------------------------------------------------
// LLM integration layer.
// Talks to Ollama's native HTTP API (POST /api/chat, GET /api/tags) on the
// user's own machine. Never sends personally identifiable information: only
// the anonymized metrics, the fuzzy engine's output, and the user's question.
// Every call degrades gracefully to a rule-generated reply when Ollama is
// unreachable, so the UI always has something to show.
//
// Prompt structure (documented in Chapter 4, "Prompt structures"):
//   [system]    role + grounding rules + tone          (ADVISOR_SYSTEM)
//   [user]      "Course context" JSON block            (context from the engine)
//               + task instruction + output contract   (JSON shape or Markdown)
//   [assistant] "Understood..."                        (chat only; anchors the context)
//   [history]   last 6 turns                           (chat only)
//   [user]      the question                           (chat only)
// ---------------------------------------------------------------------------
import { LLM_DEFAULTS, STORAGE_KEYS } from "../config.js";
import { log } from "../log.js";

export function loadLlmSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.llm) || "null");
    return { ...LLM_DEFAULTS, ...(saved || {}) };
  } catch {
    return { ...LLM_DEFAULTS };
  }
}

export function saveLlmSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEYS.llm, JSON.stringify(settings));
    log.info("llm", "AI model settings saved", { baseUrl: settings.baseUrl, model: settings.model, temperature: settings.temperature, timeoutMs: settings.timeoutMs });
  } catch (e) {
    log.warn("llm", "AI model settings could not be saved (storage blocked)", { error: e });
  }
}

const base = (s) => s.baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");

const NS = 1e9; // Ollama reports durations in nanoseconds

async function chat(messages, opts = {}) {
  const s = { ...loadLlmSettings(), ...opts };
  const kind = opts.kind || "chat";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), s.timeoutMs);
  const started = performance.now();
  log.info("llm", `Request sent (${kind})`, { model: s.model, messages: messages.length, promptChars: messages.reduce((a, m) => a + m.content.length, 0), format: opts.format || "text" });
  try {
    const res = await fetch(`${base(s)}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: s.model,
        messages,
        stream: false,
        options: { temperature: s.temperature, num_predict: s.maxTokens },
        ...(opts.format ? { format: opts.format } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json())?.error || ""; } catch { /* body was not JSON */ }
      throw new Error(`HTTP ${res.status} ${res.statusText}${detail ? `: ${detail}` : ""}`);
    }
    const data = await res.json();
    const rawText = data?.message?.content ?? "";
    const { text, thinking } = splitThinking(rawText, data?.message?.thinking);
    const latencyMs = Math.round(performance.now() - started);
    // Ollama's own timings: model load, prompt processing and generation.
    const timing = {
      totalS: data.total_duration ? data.total_duration / NS : null,
      loadS: data.load_duration ? data.load_duration / NS : null,
      promptTokens: data.prompt_eval_count ?? null,
      promptS: data.prompt_eval_duration ? data.prompt_eval_duration / NS : null,
      outputTokens: data.eval_count ?? null,
      outputS: data.eval_duration ? data.eval_duration / NS : null,
    };
    timing.tokensPerS = timing.outputTokens && timing.outputS ? timing.outputTokens / timing.outputS : null;
    log.info("llm", `Reply received (${kind}) in ${(latencyMs / 1000).toFixed(1)} s`, { model: data.model || s.model, chars: rawText.length, ...timing });
    return { ok: true, text, thinking, raw: rawText, request: messages, latencyMs, model: data.model || s.model, timing };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const reason = err.name === "AbortError" ? `timed out after ${s.timeoutMs / 1000}s` : err.message;
    log.warn("llm", `Request failed (${kind}); falling back to the fuzzy engine's text`, { model: s.model, reason, latencyMs, url: base(s) });
    return { ok: false, text: "", raw: "", request: messages, latencyMs, model: s.model, error: reason };
  } finally {
    clearTimeout(timer);
  }
}

export function splitThinking(text, separateReasoning) {
  let thinking = separateReasoning ? String(separateReasoning) : "";
  let out = String(text);
  const m = out.match(/<think>([\s\S]*?)<\/think>/i);
  if (m) { thinking = (thinking ? thinking + "\n" : "") + m[1].trim(); out = out.replace(m[0], ""); }
  return { text: out.trim(), thinking: thinking.trim() };
}

function debugInfo(r) {
  return { request: r.request || [], raw: r.raw || "", thinking: r.thinking || "" };
}

// Reachability + installed-model check for the status badge (GET /api/tags).
export async function pingModel() {
  const s = loadLlmSettings();
  try {
    const res = await fetch(`${base(s)}/api/tags`);
    if (!res.ok) {
      log.warn("llm", "Ollama answered the model check with an error", { status: res.status, url: base(s) });
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const ids = (data.models || []).map((m) => m.name);
    const sizes = Object.fromEntries((data.models || []).map((m) => [m.name, m.details?.parameter_size]));
    const hasModel = ids.some((id) => id === s.model || id.split(":")[0] === s.model.split(":")[0]);
    if (!hasModel) log.warn("llm", `Ollama is running but model "${s.model}" is not pulled`, { installed: ids });
    else log.info("llm", "Ollama reachable", { model: s.model, parameterSize: sizes[s.model] || null, installed: ids.length });
    return { ok: true, models: ids, hasModel, parameterSize: sizes[s.model] || null };
  } catch (err) {
    log.info("llm", "Ollama not reachable; AI panels will use the fuzzy engine's text", { url: base(s), error: err.message });
    return { ok: false, error: err.message };
  }
}

// ---------- prompts ----------
export const ADVISOR_SYSTEM = `You are Taqaddumi, a supportive academic advisor at AlMaarefa University.
You receive anonymized course metrics and the output of a fuzzy-logic prediction engine
(category, performance score, Gaussian membership degrees, fired rules, risk factors).
Ground every statement in the numbers and rules given. Never invent scores.
Be specific, warm, and growth-oriented; never punitive. Use plain English.`;

export const PLAN_INSTRUCTION = `Write a personalized study recommendation for this student.
Respond with ONLY a JSON object, no prose, no markdown fences, with this exact shape:
{
  "summary": "2-3 sentences addressed to the student, referencing the actual numbers",
  "priorities": [
    { "area": "Attendance|Quizzes|Assignments|Project work|Lab work|Midterm exam|Final exam|Prerequisite knowledge|Consistency",
      "action": "one concrete action the student can start this week",
      "priority": "critical|high|medium|low" }
  ]
}
Include 2-4 priorities, most urgent first. Every priority must relate to a listed risk factor or, if there are none, to keeping the current standing.`;

/** Grade items as the model sees them: name, marks obtained, maximum, percentage (null = not marked yet). */
export function gradeLines(prediction) {
  return prediction.items.map((it) => ({ item: it.name, type: it.kind, obtained: it.raw, outOf: it.max, percent: it.pct === null ? null : Math.round(it.pct) }));
}

export function buildPlanContext(course, prediction, attendance) {
  return {
    course: `${course.code} ${course.name}`,
    predictedCategory: prediction.category,
    performanceScore: prediction.score,
    weightedStanding: prediction.standing,
    assessedMarksPercent: Math.round(prediction.coverage * 100),
    attendancePercent: attendance,
    grades: gradeLines(prediction),
    prerequisites: prediction.prerequisites.map((p) => ({ course: `${p.code} ${p.name}`, grade: p.grade })),
    fuzzy: {
      absenceMembership: prediction.fuzzy.memberships.absence,
      standingMembership: prediction.fuzzy.memberships.standing,
      categoryStrength: prediction.fuzzy.strength,
    },
    riskFactors: prediction.riskFactors.map((r) => `${r.id} ${r.area}: ${r.detail}`),
    rulesFired: prediction.firedRules,
  };
}

/** Student chat: one course of the signed-in student. Numbers and engine output only, never the name. */
export function buildStudentChatContext(course, prediction, attendance, week, otherCourses = []) {
  return {
    course: `${course.code} ${course.name}`,
    week,
    attendancePercent: attendance,
    grades: gradeLines(prediction),
    prerequisites: prediction.prerequisites.map((x) => ({ course: `${x.code} ${x.name}`, grade: x.grade })),
    prediction: {
      category: prediction.category,
      score: prediction.score,
      standing: prediction.standing,
      assessedPercent: Math.round(prediction.coverage * 100),
      fuzzyStrength: prediction.fuzzy.strength,
      riskFactors: prediction.riskFactors,
      firedRules: prediction.firedRules,
      advice: prediction.advice,
    },
    otherCourses,
  };
}

/** Instructor chat: the class as anonymous university IDs plus numbers; names are never included. */
export function buildClassContext(course, config, roster) {
  const RANK = { Fail: 0, Low: 1, Moderate: 2, High: 3 };
  const distribution = { High: 0, Moderate: 0, Low: 0, Fail: 0 };
  const riskCounts = {};
  for (const s of roster) {
    if (!s.prediction) continue;
    distribution[s.prediction.category]++;
    for (const r of s.prediction.riskFactors) riskCounts[r.area] = (riskCounts[r.area] || 0) + 1;
  }
  return {
    course: `${course.code} ${course.name}`,
    classSize: roster.length,
    distribution,
    commonRisks: Object.entries(riskCounts).map(([area, count]) => ({ area, count })).sort((a, b) => b.count - a.count),
    gradingScheme: config.items.map((i) => ({ item: i.name, type: i.kind, outOf: i.max })),
    thresholds: config.thresholds,
    atRiskStudents: roster
      .filter((s) => s.prediction && RANK[s.prediction.category] <= 1)
      .sort((a, b) => RANK[a.prediction.category] - RANK[b.prediction.category] || a.prediction.score - b.prediction.score)
      .map((s) => ({ anonymousId: s.id, category: s.prediction.category, score: s.prediction.score, standing: s.prediction.standing, attendance: s.enrollment.attendance, risks: s.prediction.riskFactors.map((r) => r.area) })),
  };
}

function stripCodeFences(text) { return text.replace(/```json|```/g, "").trim(); }

// Structured recommendation for one course.
export async function getRecommendation(course, prediction, attendance) {
  const context = buildPlanContext(course, prediction, attendance);
  const user = `Course context (anonymized):\n${JSON.stringify(context, null, 2)}\n\n${PLAN_INSTRUCTION}`;
  const r = await chat([{ role: "system", content: ADVISOR_SYSTEM }, { role: "user", content: user }], { format: "json", kind: "study plan" });

  const fallback = {
    summary: prediction.advice.summary, priorities: prediction.advice.priorities, confidence: prediction.confidence,
    citations: prediction.firedRules, latencyMs: r.latencyMs, source: "fallback", model: r.model, error: r.error, debug: debugInfo(r),
  };
  if (!r.ok) return fallback;
  try {
    const parsed = JSON.parse(stripCodeFences(r.text));
    const priorities = Array.isArray(parsed.priorities) ? parsed.priorities.filter((p) => p && p.action).slice(0, 4) : [];
    if (!parsed.summary || priorities.length === 0) throw new Error("incomplete JSON");
    return {
      summary: String(parsed.summary),
      priorities: priorities.map((p) => ({ area: String(p.area || "General"), action: String(p.action), priority: String(p.priority || "medium").toLowerCase() })),
      confidence: prediction.confidence, citations: prediction.firedRules, latencyMs: r.latencyMs, source: "live", model: r.model, timing: r.timing, debug: debugInfo(r),
    };
  } catch (err) {
    log.warn("llm", "Study plan reply was not valid JSON; showing the fuzzy engine's plan instead", { error: err.message, replyStart: r.text.slice(0, 200) });
    return { ...fallback, timing: r.timing, error: `model returned malformed JSON (${err.message})` };
  }
}

export function roleInstruction(role) {
  return role === "instructor"
    ? "The user is the course instructor looking at a class-wide, anonymized risk overview. Help them decide who to support and how."
    : "The user is the student whose metrics these are. Speak to them directly and supportively.";
}

// Free-form question from the chat panel. Returns Markdown text.
export async function askQuestion(role, context, history, question) {
  const messages = [
    { role: "system", content: `${ADVISOR_SYSTEM}\n${roleInstruction(role)}\nAnswer in concise Markdown (short paragraphs or bullets). If asked something outside the data, say what you do not know.` },
    { role: "user", content: `Context (anonymized):\n${JSON.stringify(context, null, 2)}` },
    { role: "assistant", content: "Understood. I will ground my answers in this context." },
    ...history.slice(-6).map((m) => ({ role: m.role === "ai" ? "assistant" : "user", content: m.content })),
    { role: "user", content: question },
  ];
  const r = await chat(messages, { kind: `${role} chat` });
  if (r.ok && r.text.trim()) return { content: r.text.trim(), latencyMs: r.latencyMs, source: "live", model: r.model, debug: debugInfo(r) };
  return { content: offlineAnswer(role, context, question), latencyMs: r.latencyMs, source: "fallback", model: r.model, error: r.error, debug: debugInfo(r) };
}

function offlineAnswer(role, context, question) {
  const lines = ["**The AI model is not reachable right now**, so this reply comes from the fuzzy engine only.", ""];
  if (role === "student" && context.prediction) {
    lines.push(`Predicted category: **${context.prediction.category}** (performance score ${context.prediction.score}, weighted standing ${context.prediction.standing}%).`);
    if (context.prediction.riskFactors.length) { lines.push("Risk factors:"); for (const r of context.prediction.riskFactors) lines.push(`- ${r.area}: ${r.detail}`); }
    else lines.push("No risk factors detected.");
    lines.push("", `Suggested focus: ${context.prediction.advice.priorities[0].action}`);
  } else if (role === "instructor" && context.distribution) {
    const d = context.distribution;
    lines.push(`Class distribution: High ${d.High}, Moderate ${d.Moderate}, Low ${d.Low}, Fail ${d.Fail}.`);
    if (context.commonRisks?.length) lines.push(`Most common risk factors: ${context.commonRisks.map((c) => `${c.area} (${c.count})`).join(", ")}.`);
  }
  lines.push("", `Start Ollama (see Settings) to get an answer to: _${question}_`);
  return lines.join("\n");
}

/**
 * Diagnostics: run the study-plan request `samples.length` times one after the
 * other and report what the local model actually achieved on this machine.
 * samples: [{ course, prediction, attendance }]. Returns per-run rows and a summary.
 */
export async function runBenchmark(samples, onProgress = () => {}) {
  const settings = loadLlmSettings();
  log.info("llm", "Benchmark started", { model: settings.model, runs: samples.length });
  const rows = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    onProgress(i, samples.length);
    const rec = await getRecommendation(s.course, s.prediction, s.attendance);
    rows.push({
      run: i + 1,
      course: s.course.code,
      sample: s.label || s.course.code,
      source: rec.source,
      reached: rec.source === "live" || Boolean(rec.timing), // the model answered (even if its JSON was unusable)
      jsonValid: rec.source === "live",
      latencyS: rec.latencyMs / 1000,
      loadS: rec.timing?.loadS ?? null,
      outputTokens: rec.timing?.outputTokens ?? null,
      tokensPerS: rec.timing?.tokensPerS ?? null,
      error: rec.error || "",
    });
  }
  onProgress(samples.length, samples.length);
  const live = rows.filter((r) => r.source === "live");
  const lat = live.map((r) => r.latencyS).sort((a, b) => a - b);
  const median = (a) => (a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null);
  const tps = live.map((r) => r.tokensPerS).filter((v) => v !== null);
  const summary = {
    model: settings.model,
    runs: rows.length,
    validJson: live.length,
    malformedJson: rows.filter((r) => r.reached && !r.jsonValid).length,
    unreachable: rows.filter((r) => !r.reached).length,
    medianLatencyS: median(lat),
    minLatencyS: lat.length ? lat[0] : null,
    maxLatencyS: lat.length ? lat[lat.length - 1] : null,
    firstRunLoadS: rows[0]?.loadS ?? null,
    medianTokensPerS: median(tps.sort((a, b) => a - b)),
    when: new Date().toISOString(),
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
  };
  log.info("llm", "Benchmark finished", summary);
  return { rows, summary };
}
