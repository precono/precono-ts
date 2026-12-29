import test from "node:test";
import assert from "node:assert/strict";

import {
  PreconoValidationError,
  canonicalJson,
  diagnosticToJson,
  diagnosticsToJsonl,
  logEventToJson,
  logEventToJsonl,
  parseDiagnostic,
  parseDiagnostics,
  parseDiagnosticsJsonl,
  parseLogEvent,
  parseLogEventJsonl,
} from "../src/index.js";

function diagnosticOne() {
  return parseDiagnostic({
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "Unexpected token at line 1",
    source: "acme",
  });
}

function diagnosticTwo() {
  return parseDiagnostic({
    code: "ACME_ITEM_NOT_FOUND",
    severity: "warning",
    message: "Item not found.",
    source: "acme",
  });
}

function eventOne() {
  return parseLogEvent({
    timestamp: "2026-12-29T02:00:00Z",
    channel: "acme.parse",
    level: "info",
    message: "Parsing started",
    attributes: { duration_ms: 1200 },
  });
}

function eventTwo() {
  return parseLogEvent({
    timestamp: "2026-12-29T02:00:01Z",
    channel: "acme.parse",
    level: "warn",
    message: "Parsing slow",
  });
}

test("diagnosticsToJsonl emits one canonical JSON diagnostic per LF-terminated line", () => {
  const jsonl = diagnosticsToJsonl([diagnosticOne(), diagnosticTwo()]);
  assert.ok(jsonl.endsWith("\n"));
  const lines = jsonl.split("\n").slice(0, -1);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], canonicalJson(diagnosticToJson(diagnosticOne())));
  assert.equal(lines[1], canonicalJson(diagnosticToJson(diagnosticTwo())));
});

test("diagnosticsToJsonl canonicalizes each line with schema_version present", () => {
  const line = diagnosticsToJsonl([diagnosticOne()]).trimEnd();
  assert.ok(line.startsWith('{"code":"ACME_PARSE_ERROR"'));
  assert.ok(line.includes('"schema_version":"0.3.0"'));
  assert.equal(canonicalJson(JSON.parse(line)), line);
});

test("diagnosticsToJsonl accepts a collection, array of hashes, or a single diagnostic", () => {
  const expected = diagnosticsToJsonl([diagnosticOne()]);
  const collection = parseDiagnostics({ diagnostics: [diagnosticToJson(diagnosticOne())] });

  assert.equal(diagnosticsToJsonl(collection), expected);
  assert.equal(diagnosticsToJsonl([diagnosticToJson(diagnosticOne())]), expected);
  assert.equal(diagnosticsToJsonl(diagnosticOne()), expected);
  assert.equal(diagnosticsToJsonl(diagnosticToJson(diagnosticOne())), expected);
});

test("diagnosticsToJsonl emits an empty string for an empty collection", () => {
  assert.equal(diagnosticsToJsonl([]), "");
  assert.equal(diagnosticsToJsonl(parseDiagnostics({ diagnostics: [] })), "");
});

test("diagnostics round-trip through JSONL", () => {
  const jsonl = diagnosticsToJsonl([diagnosticOne(), diagnosticTwo()]);
  assert.deepEqual(parseDiagnosticsJsonl(jsonl), [diagnosticOne(), diagnosticTwo()]);
});

test("parseDiagnosticsJsonl ignores blank lines and accepts input without a trailing newline", () => {
  const stream = `\n  \n${JSON.stringify(diagnosticToJson(diagnosticOne()))}\n\t\n${JSON.stringify(diagnosticToJson(diagnosticTwo()))}`;
  assert.deepEqual(parseDiagnosticsJsonl(stream), [diagnosticOne(), diagnosticTwo()]);
  assert.deepEqual(parseDiagnosticsJsonl(`${JSON.stringify(diagnosticToJson(diagnosticOne()))}\r\n\r\n`), [diagnosticOne()]);
  assert.deepEqual(parseDiagnosticsJsonl(""), []);
  assert.deepEqual(parseDiagnosticsJsonl("\n \n"), []);
});

test("parseDiagnosticsJsonl applies Diagnostic parse semantics per line", () => {
  const raw =
    '{"code":"ACME_PARSE_ERROR","severity":"error","message":"m","source":"acme","future_flag":true}';
  const parsed = parseDiagnosticsJsonl(raw)[0];
  assert.equal(parsed.schema_version, "0.3.0");
  assert.deepEqual(parsed.unmapped, { future_flag: true });
  assert.deepEqual(
    JSON.parse(diagnosticsToJsonl([parsed]).trimEnd()),
    { ...JSON.parse(raw), schema_version: "0.3.0" },
  );
});

test("parseDiagnosticsJsonl rejects invalid and malformed lines", () => {
  assert.throws(() => parseDiagnosticsJsonl('{"code":"ACME_PARSE_ERROR"}'), PreconoValidationError);
  assert.throws(() => parseDiagnosticsJsonl("{not json}\n"), SyntaxError);
});

test("diagnosticsToJsonl preserves nested location models", () => {
  const diagnostic = parseDiagnostic({
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "Bad record",
    source: "acme",
    location: {
      artifact: "doc.adoc",
      range: { start: { line: 1 }, end: { line: 2 } },
      "acme.anchor": "_sec1",
    },
    related: [{ code: "ACME_RELATED", location: { artifact: "doc.adoc" } }],
  });
  const line = diagnosticsToJsonl([diagnostic]).trimEnd();
  assert.equal(line, canonicalJson(diagnosticToJson(diagnostic)));
  assert.deepEqual(parseDiagnosticsJsonl(`${line}\n`), [diagnostic]);
});

test("logEventToJsonl emits one canonical JSON event per LF-terminated line", () => {
  const jsonl = logEventToJsonl([eventOne(), eventTwo()]);
  const lines = jsonl.split("\n").slice(0, -1);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], canonicalJson(logEventToJson(eventOne())));
  assert.equal(lines[1], canonicalJson(logEventToJson(eventTwo())));
});

test("logEventToJsonl accepts a single event, an array, or hashes", () => {
  const expected = logEventToJsonl([eventOne()]);
  assert.equal(logEventToJsonl(eventOne()), expected);
  assert.equal(logEventToJsonl([logEventToJson(eventOne())]), expected);
  assert.equal(logEventToJsonl(logEventToJson(eventOne())), expected);
  assert.equal(logEventToJsonl([]), "");
});

test("log events round-trip through JSONL", () => {
  const jsonl = logEventToJsonl([eventOne(), eventTwo()]);
  assert.deepEqual(parseLogEventJsonl(jsonl), [eventOne(), eventTwo()]);
});

test("parseLogEventJsonl ignores blank lines and applies parse semantics", () => {
  const raw =
    '{"timestamp":"2026-12-29T02:00:00Z","channel":"acme.parse","level":"info","extra":1}';
  const parsed = parseLogEventJsonl(`\n${raw}\n \n`)[0];
  assert.equal(parsed.schema_version, "0.3.0");
  assert.deepEqual(parsed.unmapped, { extra: 1 });
  assert.deepEqual(parseLogEventJsonl(""), []);
});

test("parseLogEventJsonl rejects invalid and malformed lines", () => {
  assert.throws(() => parseLogEventJsonl('{"channel":"acme.parse"}'), PreconoValidationError);
  assert.throws(() => parseLogEventJsonl("{not json}\n"), SyntaxError);
});
