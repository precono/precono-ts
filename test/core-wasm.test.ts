import test from "node:test";
import assert from "node:assert/strict";

import {
  coreCanonicalJson,
  coreEnumValues,
  coreSchemaDocument,
  coreSchemaTargets,
  coreValidate,
  coreValidateProfile,
  coreValidateWithRegistry,
  jsonText,
  wasmCoreSchemaVersion,
} from "../src/core-wasm.js";
import { SCHEMA_VERSION } from "../src/version.js";

test("wasm core reports the embedded Rust core schema version", () => {
  assert.equal(wasmCoreSchemaVersion(), SCHEMA_VERSION);
  assert.equal(wasmCoreSchemaVersion(), "0.3.0");
});

test("wasm core validates and canonicalizes through precono-rs", () => {
  const valid = {
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "m",
    source: "acme",
  };
  assert.deepEqual(coreValidate("diagnostic", JSON.stringify(valid)), []);
  const errors = coreValidate("diagnostic", JSON.stringify({ ...valid, severity: "critical" }));
  assert.deepEqual(errors, [{ pointer: "/severity", keyword: "enum" }]);
  assert.equal(
    coreCanonicalJson(JSON.stringify({ b: 6e86, a: 1.2345678901234567e100 })),
    '{"a":1.2345678901234567e+100,"b":6e+86}',
  );
});

test("wasm core exposes profile lint, registry strict mode, enums and schemas", () => {
  const profile = {
    profile: "example",
    source: "example",
    profile_version: "0.1.0",
    schema_version: "0.3.0",
  };
  assert.deepEqual(coreValidateProfile(JSON.stringify(profile)), []);
  const badProfile = { ...profile, codes: { OTHER_CODE: { source: "other", summary: "x" } } };
  assert.deepEqual(coreValidateProfile(JSON.stringify(badProfile)), [
    { pointer: "/codes/OTHER_CODE", keyword: "namespace" },
  ]);

  const lifecycle = {
    ...profile,
    codes: { EXAMPLE_OLD: { source: "example", summary: "Old", deprecated: true } },
  };
  const diagnostic = {
    code: "EXAMPLE_OLD",
    severity: "error",
    message: "m",
    source: "example",
  };
  assert.deepEqual(
    coreValidateWithRegistry(
      "diagnostic",
      JSON.stringify(diagnostic),
      JSON.stringify([lifecycle]),
      false,
    ),
    [],
  );
  assert.deepEqual(
    coreValidateWithRegistry(
      "diagnostic",
      JSON.stringify(diagnostic),
      JSON.stringify([lifecycle]),
      true,
    ),
    [{ pointer: "/code", keyword: "deprecated_code" }],
  );

  assert.deepEqual(coreEnumValues("severity"), ["error", "warning", "info", "hint"]);
  const targets = coreSchemaTargets();
  assert.ok(targets.includes("diagnostic"));
  assert.ok(targets.includes("profile"));
  const document = coreSchemaDocument("diagnostic") as { title?: string };
  assert.equal(typeof document, "object");
  assert.ok(document !== null);
});

test("jsonText only accepts plain JSON values for the native path", () => {
  assert.equal(jsonText({ a: [1, true, null, "x"] }), '{"a":[1,true,null,"x"]}');
  assert.equal(jsonText(Number.NaN), undefined);
  assert.equal(jsonText(Number.POSITIVE_INFINITY), undefined);
  assert.equal(jsonText(undefined), undefined);
  assert.equal(jsonText(new Date()), undefined);
  assert.equal(jsonText(new Map()), undefined);
  assert.equal(jsonText("\ud800"), undefined);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.equal(jsonText(cyclic), undefined);
});
