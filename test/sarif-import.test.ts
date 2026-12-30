import test from "node:test";
import assert from "node:assert/strict";

import { fromSarif } from "../src/index.js";

const empty = { schema_version: "0.3.0", diagnostics: [] };

test("fromSarif ignores non-object inputs and logs without runs", () => {
  assert.deepEqual(fromSarif(null), empty);
  assert.deepEqual(fromSarif("sarif"), empty);
  assert.deepEqual(fromSarif(42), empty);
  assert.deepEqual(fromSarif({}), empty);
  assert.deepEqual(fromSarif({ runs: "not-an-array" }), empty);
  assert.deepEqual(fromSarif([null, "x", { runs: [] }, { runs: [null, 5] }]), empty);
  assert.deepEqual(
    fromSarif({ runs: [{ results: "not-an-array" }, { results: [null, 5] }] }),
    empty,
  );
});

test("fromSarif resolves out-of-range rule indexes and non-object entries to the fallback code", () => {
  const payload = fromSarif({
    runs: [
      {
        tool: { driver: { name: "linter", rules: [{ id: "R1" }] } },
        results: [
          { ruleIndex: 9, message: { text: "out of range" } },
          { ruleIndex: -1, message: { text: "negative" } },
          { ruleIndex: "0", message: { text: "string index" } },
        ],
      },
    ],
  });
  assert.deepEqual(payload, {
    schema_version: "0.3.0",
    diagnostics: [
      {
        code: "SARIF_UNKNOWN",
        severity: "warning",
        message: "out of range",
        source: "linter",
      },
      {
        code: "SARIF_UNKNOWN",
        severity: "warning",
        message: "negative",
        source: "linter",
      },
      {
        code: "SARIF_UNKNOWN",
        severity: "warning",
        message: "string index",
        source: "linter",
      },
    ],
  });
});
