// Logger: redaction, size limits, filtering.
import { test } from "node:test";
import assert from "node:assert/strict";
import { log, sanitize, formatEntry, MAX_ENTRIES } from "../src/log.js";

test("passwords, tokens and secrets are redacted at any depth", () => {
  const out = sanitize({ user: "a", password: "x", nested: { token: "t", apiKey: "k", pw: "p", keep: 1 }, list: [{ secret: "s" }] });
  assert.deepEqual(out, { user: "a", password: "[redacted]", nested: { token: "[redacted]", apiKey: "[redacted]", pw: "[redacted]", keep: 1 }, list: [{ secret: "[redacted]" }] });
});

test("errors keep name, message and stack; long strings and deep data are cut", () => {
  const e = sanitize(new TypeError("boom"));
  assert.equal(e.name, "TypeError");
  assert.equal(e.message, "boom");
  assert.match(sanitize("x".repeat(700)), /more chars\]$/);
  assert.equal(sanitize({ a: { b: { c: { d: 1 } } } }).a.b.c, "[…]");
  assert.equal(sanitize(Array.from({ length: 30 }, (_, i) => i)).length, 26);
});

test("the log is a ring buffer and can be filtered by level, category and text", () => {
  log.setConsoleLevel("error");
  log.clear();
  for (let i = 0; i < MAX_ENTRIES + 50; i++) log.debug("test", `entry ${i}`);
  assert.equal(log.entries().length, MAX_ENTRIES);
  log.warn("grades", "Something odd", { course: "COMP 341" });
  log.error("engine", "Prediction failed");
  assert.equal(log.entries({ minLevel: "warn" }).length, 2);
  assert.equal(log.entries({ cat: "grades" }).length, 1);
  assert.equal(log.entries({ text: "comp 341" }).length, 1);
  assert.deepEqual(log.counts(), { debug: MAX_ENTRIES - 2, info: 0, warn: 1, error: 1 });
  assert.match(formatEntry(log.entries({ cat: "engine" })[0]), /ERROR \[engine\] Prediction failed/);
  log.clear();
  assert.equal(log.entries().length, 1, "clearing leaves one entry saying so");
  log.setConsoleLevel("info");
});
