import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import {
  canonicalJson,
  parseDiagnostic,
  diagnosticToJson,
  validate,
} from "../src/index.js";

const diagnosticArb = fc.record({
  code: fc.constantFrom("ACME_PARSE_ERROR", "ACME_IO_ERROR", "ACME_TYPE_ERROR"),
  severity: fc.constantFrom("error", "warning", "info", "hint"),
  message: fc.string({ minLength: 1, maxLength: 120 }),
  source: fc.constantFrom("acme", "globex"),
  location: fc.option(
    fc.record({
      artifact: fc.constant("file:///tmp/input.json"),
      range: fc.record({
        start: fc.record({ line: fc.integer({ min: 1, max: 500 }) }),
        end: fc.record({ line: fc.integer({ min: 1, max: 500 }) }),
      }),
    }),
    { nil: undefined },
  ),
});

test("fast-check: valid diagnostics parse, validate and round-trip idempotently", async () => {
  await fc.assert(
    fc.property(diagnosticArb, (input) => {
      const payload = JSON.parse(JSON.stringify(input));
      assert.deepEqual(validate("diagnostic", payload), []);
      const parsed = parseDiagnostic(payload);
      const json = diagnosticToJson(parsed);
      assert.deepEqual(diagnosticToJson(parseDiagnostic(json)), json);
      assert.equal(canonicalJson(diagnosticToJson(parseDiagnostic(json))), canonicalJson(json));
    }),
    { numRuns: 100 },
  );
});
