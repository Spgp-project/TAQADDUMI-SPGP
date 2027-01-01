// ---------------------------------------------------------------------------
// Taqaddumi configuration
//
// Everything a developer normally needs to change lives in this file
// (grading defaults live in src/data/grades.js, the course list in
// src/data/courses.js). The LLM section targets Ollama's native HTTP API.
// Values can be overridden (in priority order) by:
//   1. the in-app "AI model" settings (stored in the browser's localStorage)
//   2. a .env file (VITE_LLM_BASE_URL, VITE_LLM_MODEL)
//   3. the defaults below
// ---------------------------------------------------------------------------

const env = (typeof import.meta !== "undefined" && import.meta.env) || {};

// Version 1.0 was developed and tested under the working number 0.7 (builds 0.7.0 to 0.7.2).
// 1.1.0 (January 2027, after the committee's review): MySQL with a small server, real student records,
// marks from Moodle, attendance from the university portal's file, and a check of the AI model's numbers.
export const APP_VERSION = "1.1.0";
// Version of the demo data and default grading schemes. When it changes, the
// saved demo accounts, schemes and change history are reset once at start-up
// (0.7.1: the department's final-exam marks: PHYS 102, COMP 470, COMP 444 out
// of 30; ENTR 101 has a final project out of 40.
// 0.7.2: demo instructor 1001 renamed Dr. Mohammed Al-Gabri, sign-in "mohammed".
// 1.0.0 keeps data version 0.7.2: its demo data is unchanged, so data saved by 0.7.2 is kept).
export const DATA_VERSION = "0.7.2";
// Why the saved demo data was reset; written to the log when the reset happens.
export const DATA_VERSION_NOTE = "demo instructor 1001 renamed Dr. Mohammed Al-Gabri (sign-in: mohammed)";
// Set by vite.config.js at build time; "development" under the dev server and in Node tests.
export const BUILD_TIME = typeof __BUILD_TIME__ !== "undefined" ? __BUILD_TIME__ : "development"; // eslint-disable-line no-undef
export const DEMO_WEEK = 9; // week 9 of 15: midterm marked, final not yet

export const LLM_DEFAULTS = {
  baseUrl: env.VITE_LLM_BASE_URL || "http://localhost:11434",
  model: env.VITE_LLM_MODEL || "llama3.1:8b", // 8-billion-parameter model; see MODEL_OPTIONS
  temperature: 0.3,
  maxTokens: 700,
  timeoutMs: 120000,
};

// Models the Settings panel offers. Parameters in billions; `size` is the
// download size of the tag in the Ollama library (checked 5-6 Dec 2026).
// Reply speed depends on the laptop: measure it with the benchmark in
// Diagnostics rather than assuming it.
export const MODEL_OPTIONS = [
  { id: "llama3.2:3b", params: "3B", size: "2.0 GB", note: "smallest; for 8 GB laptops" },
  { id: "llama3.1:8b", params: "8B", size: "4.9 GB", note: "default" },
  { id: "qwen2.5:7b", params: "7B", size: "4.7 GB", note: "alternative of similar size" },
  { id: "qwen2.5:14b", params: "14B", size: "9.0 GB", note: "largest offered; needs the most memory" },
];

export const CATEGORY_COLORS = { High: "#3ecf8e", Moderate: "#f3b13f", Low: "#f27d3a", Fail: "#e5484d" };

// Version 1.0 (developed as 0.7) uses new keys: the v0.6 demo data (fictional CS301-style courses) is not
// compatible with the real course catalogue, so it is removed on first start.
export const STORAGE_KEYS = {
  llm: "spgp.llmSettings", // kept from v0.6: the chosen model carries over
  courseConfigs: "spgp.v7.courseConfigs",
  chat: "spgp.v7.chat", // one saved conversation per user + course
  accounts: "spgp.v7.accounts", // dummy account directory (admin and instructor edits)
  session: "spgp.v7.session", // signed-in user
  audit: "spgp.v7.audit", // change history for marks and grading schemes
  dataVersion: "spgp.dataVersion", // DATA_VERSION of the saved demo data
};
export const LEGACY_KEYS = ["spgp.accounts", "spgp.courseConfigs", "spgp.session"];
export const LEGACY_PREFIXES = ["spgp.chat."];
