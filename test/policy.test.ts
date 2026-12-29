import test from "node:test";
import assert from "node:assert/strict";

import {
  PreconoValidationError,
  applyPolicy,
  evaluatePolicy,
  parseDiagnostic,
  parseFilter,
  parsePolicy,
  parseRouting,
  policyToJson,
} from "../src/index.js";

test("parseFilter parses selector=level rules with trimmed whitespace", () => {
  assert.deepEqual(parseFilter(" relaton.* = warn , metanorma.compile=debug "), [
    { selector: "relaton.*", level: "warn" },
    { selector: "metanorma.compile", level: "debug" },
  ]);
  assert.deepEqual(parseFilter("*=error"), [{ selector: "*", level: "error" }]);
});

test("parseFilter rejects invalid grammar", () => {
  for (const expression of ["", "acme", "acme=verbose", "bad-selector=warn", "acme=warn,"]) {
    assert.throws(
      () => parseFilter(expression),
      (error: unknown) =>
        error instanceof PreconoValidationError &&
        error.errors.some((item) => item.pointer === "/filter"),
      JSON.stringify(expression),
    );
  }
});

test("parseRouting parses selector=>sink rules and tolerates single =", () => {
  assert.deepEqual(parseRouting("metanorma.validate=>sarif://,*=>otlp://"), [
    { selector: "metanorma.validate", sink: "sarif://" },
    { selector: "*", sink: "otlp://" },
  ]);
  assert.deepEqual(parseRouting("metanorma.validate=>sarif://,*=otlp://"), [
    { selector: "metanorma.validate", sink: "sarif://" },
    { selector: "*", sink: "otlp://" },
  ]);
  assert.deepEqual(parseRouting("*=>jsonl:///tmp/out.jsonl"), [
    { selector: "*", sink: "jsonl:///tmp/out.jsonl" },
  ]);
});

test("parseRouting rejects invalid grammar", () => {
  for (const expression of ["", "acme", "acme=>notasink", "bad-name=>otlp://", "acme=>"]) {
    assert.throws(
      () => parseRouting(expression),
      (error: unknown) =>
        error instanceof PreconoValidationError &&
        error.errors.some((item) => item.pointer === "/routing"),
      JSON.stringify(expression),
    );
  }
});

test("parsePolicy validates schema and grammar", () => {
  const policy = parsePolicy({
    schema_version: "0.3.0",
    filter: "acme=warn",
    routing: "acme=>otlp://",
    escalations: [{ selector: "acme", severity: "error" }],
    suppressions: [
      { selector: "ACME_X", owner: "ronald", expires: "2027-01-01T00:00:00Z", reason: "Known." },
    ],
    sampling: { rate: 1 },
    budget: { max: 5 },
  });
  assert.deepEqual(policyToJson(policy), {
    schema_version: "0.3.0",
    filter: "acme=warn",
    routing: "acme=>otlp://",
    escalations: [{ selector: "acme", severity: "error" }],
    suppressions: [
      { selector: "ACME_X", owner: "ronald", expires: "2027-01-01T00:00:00Z", reason: "Known." },
    ],
    sampling: { rate: 1 },
    budget: { max: 5 },
  });
  assert.deepEqual(policyToJson(parsePolicy({ schema_version: "0.3.0" })), {
    schema_version: "0.3.0",
  });
});

test("parsePolicy rejects schema violations and bad grammar", () => {
  assert.throws(
    () => parsePolicy({ schema_version: "0.3.0", unknown: 1 }),
    PreconoValidationError,
  );
  assert.throws(
    () => parsePolicy({ schema_version: "0.3.0", filter: "acme=verbose" }),
    PreconoValidationError,
  );
  assert.throws(
    () => parsePolicy({ schema_version: "0.3.0", routing: "acme=>bad" }),
    PreconoValidationError,
  );
  assert.throws(
    () => parsePolicy({ schema_version: "0.3.0", escalations: [{ selector: "bad-name", severity: "error" }] }),
    PreconoValidationError,
  );
});

test("evaluatePolicy accepts a parsed Diagnostic model and returns the documented decision", () => {
  const diagnostic = parseDiagnostic({
    code: "ACME_OTHER",
    severity: "info",
    message: "Other",
    source: "acme",
  });
  const decision = evaluatePolicy(
    { schema_version: "0.3.0", filter: "acme=warn" },
    diagnostic,
    "2026-12-29T00:00:00Z",
  );
  assert.deepEqual(Object.keys(decision).sort(), ["emit", "reason", "severity", "sinks"]);
  assert.deepEqual(decision, {
    emit: false,
    sinks: [],
    severity: "info",
    reason: "filter",
  });
});

test("evaluatePolicy applies escalation before filtering and reports the effective severity", () => {
  const decision = evaluatePolicy(
    {
      schema_version: "0.3.0",
      filter: "acme=warn",
      escalations: [{ selector: "acme", severity: "error" }],
      routing: "acme=>otlp://",
    },
    { code: "ACME_OTHER", severity: "info", message: "Other", source: "acme" },
    "2026-12-29T00:00:00Z",
  );
  assert.deepEqual(decision, {
    emit: true,
    sinks: ["otlp://"],
    severity: "error",
    reason: null,
  });
});

test("evaluatePolicy suppression expiry uses instant comparison across offsets", () => {
  const policy = {
    schema_version: "0.3.0",
    suppressions: [
      { selector: "ACME_X", owner: "ronald", expires: "2027-01-01T08:00:00+08:00" },
    ],
  };
  const message = { code: "ACME_X", severity: "warning", message: "m", source: "acme" };
  assert.equal(
    evaluatePolicy(policy, message, "2027-01-01T00:00:00Z").reason,
    "suppression",
  );
  assert.equal(evaluatePolicy(policy, message, "2027-01-01T00:00:01Z").emit, true);
});

test("applyPolicy with an empty message list returns an empty decision list", () => {
  assert.deepEqual(
    applyPolicy({ schema_version: "0.3.0", budget: { max: 1 } }, [], "2026-12-29T00:00:00Z"),
    [],
  );
});
