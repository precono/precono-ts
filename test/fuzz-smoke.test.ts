import test from "node:test";
import assert from "node:assert/strict";

import {
  PreconoValidationError,
  applyFixes,
  canonicalJson,
  migrate,
  decodeStream,
  parseChannel,
  parseDiagnostic,
  parseDiagnostics,
  parseLogEvent,
  parsePolicy,
  validate,
} from "../src/index.js";

const SEED = 20261230;
const ALPHABET = "abcXYZ 0123_-.:/é😀\"\\\n\t\u0001";

function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randInt(rng: () => number, max: number): number {
  return Math.floor(rng() * (max + 1));
}

function randString(rng: () => number, maxLen = 10): string {
  let out = "";
  const length = randInt(rng, maxLen);
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[randInt(rng, ALPHABET.length - 1)];
  }
  return out;
}

function randomJson(rng: () => number, depth = 0): unknown {
  if (depth > 5) {
    return [null, true, false, 0, -1, 1.5, 1e21, randString(rng)][randInt(rng, 7)];
  }
  switch (randInt(rng, 6)) {
    case 0: {
      const out: Record<string, unknown> = {};
      const size = randInt(rng, 4);
      for (let i = 0; i < size; i += 1) out[randString(rng)] = randomJson(rng, depth + 1);
      return out;
    }
    case 1: {
      const out: unknown[] = [];
      const size = randInt(rng, 4);
      for (let i = 0; i < size; i += 1) out.push(randomJson(rng, depth + 1));
      return out;
    }
    case 2:
      return [0, -0, 1, -1, 1.5, 1e21, 1e-7, 2 ** 53][randInt(rng, 7)];
    case 3:
      return [null, true, false][randInt(rng, 2)];
    default:
      return randString(rng);
  }
}

const TARGETS = [
  "diagnostic",
  "location",
  "channel",
  "log_event",
  "diagnostics",
  "provenance",
  "stream_envelope",
  "policy",
];

test("validate never throws on random JSON", () => {
  const rng = makeRng(SEED);
  for (let i = 0; i < 150; i += 1) {
    const value = randomJson(rng);
    const target = TARGETS[randInt(rng, TARGETS.length - 1)];
    const errors = validate(target, value);
    assert.ok(Array.isArray(errors));
    for (const error of errors) {
      assert.equal(typeof error.pointer, "string");
      assert.equal(typeof error.keyword, "string");
    }
  }
});

test("model parsers throw only PreconoValidationError on random mappings", () => {
  const rng = makeRng(SEED + 1);
  const parsers = [parseDiagnostic, parseChannel, parseLogEvent, parseDiagnostics];
  for (let i = 0; i < 150; i += 1) {
    const value = randomJson(rng);
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
    for (const parser of parsers) {
      try {
        parser(value as Record<string, unknown>);
      } catch (error) {
        assert.ok(error instanceof PreconoValidationError);
      }
    }
  }
});

test("policy parser and stream decoder reject garbage with typed errors only", () => {
  const rng = makeRng(SEED + 2);
  for (let i = 0; i < 80; i += 1) {
    const value = randomJson(rng);
    try {
      parsePolicy(value as never);
    } catch (error) {
      assert.ok(error instanceof PreconoValidationError);
    }
    const text = randString(rng, 30);
    try {
      decodeStream(text);
    } catch (error) {
      assert.ok(error instanceof PreconoValidationError || error instanceof SyntaxError);
    }
  }
});

test("canonical JSON is deterministic and idempotent for random values", () => {
  const rng = makeRng(SEED + 3);
  for (let i = 0; i < 100; i += 1) {
    const value = randomJson(rng);
    const first = canonicalJson(value);
    const second = canonicalJson(value);
    assert.equal(first, second);
    assert.equal(canonicalJson(JSON.parse(first)), first);
  }
});

test("random valid diagnostics round-trip idempotently", () => {
  const rng = makeRng(SEED + 4);
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ_";
  for (let i = 0; i < 50; i += 1) {
    let code = "ACME_";
    for (let j = 0; j < 6; j += 1) code += letters[randInt(rng, letters.length - 1)];
    const document = {
      code,
      severity: ["error", "warning", "info", "hint"][randInt(rng, 3)],
      message: randString(rng, 20),
      source: "acme",
    };
    const parsed = parseDiagnostic(document);
    const serialized = JSON.parse(JSON.stringify(parsed)) as Record<string, unknown>;
    assert.deepEqual(serialized, parsed);
  }
});

test("wave-3 property invariants on random documents", () => {
  const rng = makeRng(SEED + 5);
  const targets = [
    "diagnostic",
    "location",
    "channel",
    "log_event",
    "diagnostics",
    "provenance",
    "stream_envelope",
    "policy",
  ];
  const sources = { "a.txt": "hello 😀 world" };
  for (let i = 0; i < 80; i += 1) {
    const value = randomJson(rng);
    for (const target of targets) {
      assert.ok(Array.isArray(validate(target, value)));
    }
    const canonical = canonicalJson(value);
    assert.equal(canonicalJson(JSON.parse(canonical)), canonical);
    const migrated = migrate(value);
    assert.deepEqual(migrate(migrated), migrated);
    const items = Array.isArray(value) ? value : [value];
    const diagnostics = items.filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null && !Array.isArray(item),
    );
    try {
      const result = applyFixes(sources, diagnostics as never, true);
      assert.equal(typeof result.applied, "number");
      assert.equal(typeof result.skipped, "number");
      assert.equal(result.sources["a.txt"] !== undefined, true);
    } catch (error) {
      assert.ok(error instanceof PreconoValidationError);
    }
  }
});
