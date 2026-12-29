import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  LEVELS,
  PreconoValidationError,
  Registry,
  SCHEMA_VERSION,
  SEVERITIES,
  STATUSES,
  canonicalJson,
  channelToJson,
  diagnosticToJson,
  diagnosticsToJson,
  enumValues,
  locationToJson,
  logEventToJson,
  parseChannel,
  parseDiagnostic,
  parseDiagnostics,
  parseLocation,
  parseLogEvent,
  validate,
  validateProfile,
  validateWithRegistry,
  type ValidationError,
} from "../src/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const suiteDir = path.resolve(here, "../../testsuite");
const schemaEnumsPath = path.resolve(here, "../../precono-schema/schema/enums.json");

function load(relative: string): any {
  return JSON.parse(fs.readFileSync(path.join(suiteDir, relative), "utf8"));
}

function errorPairs(errors: ValidationError[]): Array<[string, string]> {
  return errors.map((error) => [error.pointer, error.keyword]);
}

function assertExpected(id: string, errors: ValidationError[], expected: any[]): void {
  const pairs = errorPairs(errors);
  for (const item of expected) {
    assert.ok(
      pairs.some(([pointer, keyword]) => pointer === item.pointer && keyword === item.keyword),
      `${id}: expected ${JSON.stringify(item)} in ${JSON.stringify(pairs)}`,
    );
  }
  if (expected.length === 0) {
    assert.deepEqual(pairs, [], `${id}: expected no errors`);
  }
}

function parseTarget(target: string, input: unknown): unknown {
  switch (target) {
    case "diagnostic":
      return diagnosticToJson(parseDiagnostic(input));
    case "location":
      return locationToJson(parseLocation(input));
    case "channel":
      return channelToJson(parseChannel(input));
    case "log_event":
      return logEventToJson(parseLogEvent(input));
    case "diagnostics":
      return diagnosticsToJson(parseDiagnostics(input));
    default:
      throw new Error(`unknown target ${target}`);
  }
}

function parseAndUnmapped(target: string, input: unknown): [unknown, unknown] {
  switch (target) {
    case "diagnostic": {
      const model = parseDiagnostic(input);
      return [diagnosticToJson(model), model.unmapped];
    }
    case "location": {
      const model = parseLocation(input);
      return [locationToJson(model), model.unmapped];
    }
    case "channel": {
      const model = parseChannel(input);
      return [channelToJson(model), model.unmapped];
    }
    case "log_event": {
      const model = parseLogEvent(input);
      return [logEventToJson(model), model.unmapped];
    }
    case "diagnostics": {
      const model = parseDiagnostics(input);
      return [diagnosticsToJson(model), model.unmapped];
    }
    default:
      throw new Error(`target ${target} has no unmapped surface`);
  }
}

test("manifest matches schema version", () => {
  const manifest = load("manifest.json");
  assert.equal(manifest.schema_version, SCHEMA_VERSION);
});

test("valid vectors", () => {
  for (const vector of load("vectors/valid.json").cases) {
    const errors = validate(vector.target, vector.input);
    assert.deepEqual(errors, [], vector.id);
    assert.doesNotThrow(() => parseTarget(vector.target, vector.input), vector.id);
  }
});

test("invalid vectors", () => {
  for (const vector of load("vectors/invalid.json").cases) {
    const errors = validate(vector.target, vector.input);
    assert.ok(errors.length > 0, vector.id);
    assertExpected(vector.id, errors, vector.errors);
    assert.throws(() => parseTarget(vector.target, vector.input), PreconoValidationError, vector.id);
  }
});

test("roundtrip vectors", () => {
  for (const vector of load("vectors/roundtrip.json").cases) {
    const parsed = parseTarget(vector.target, vector.input);
    assert.deepEqual(parsed, vector.output, vector.id);
    const again = parseTarget(vector.target, vector.output);
    assert.deepEqual(again, vector.output, `${vector.id} (idempotent)`);
  }
});

test("unmapped vectors", () => {
  for (const vector of load("vectors/unmapped.json").cases) {
    const [serialized, unmapped] = parseAndUnmapped(vector.target, vector.input);
    assert.deepEqual(unmapped, vector.unmapped, vector.id);
    assert.deepEqual(serialized, vector.output, vector.id);
  }
});

test("jsonld vectors", () => {
  for (const vector of load("vectors/jsonld.json").cases) {
    const parsed = parseTarget(vector.target, vector.input);
    assert.deepEqual(parsed, vector.output, vector.id);
    const model = vector.target === "diagnostic" ? parseDiagnostic(vector.input) : undefined;
    if (model !== undefined) {
      assert.deepEqual(model.unmapped, {}, vector.id);
    }
    const again = parseTarget(vector.target, vector.output);
    assert.deepEqual(again, vector.output, `${vector.id} (idempotent)`);
  }
});

test("canonical vectors", () => {
  for (const vector of load("vectors/canonical.json").cases) {
    assert.equal(canonicalJson(vector.input), vector.output, vector.id);
  }
});

test("enum vectors and schema parity", () => {
  const doc = load("vectors/enums.json");
  const vocabularies: Record<string, readonly string[]> = {
    severity: SEVERITIES,
    level: LEVELS,
    status: STATUSES,
  };
  const schemaEnums = JSON.parse(fs.readFileSync(schemaEnumsPath, "utf8")).enums;

  for (const [name, entry] of Object.entries<any>(doc.enums)) {
    assert.deepEqual([...vocabularies[name]], entry.accepted, name);
    assert.deepEqual(enumValues(name), entry.accepted, `${name} vs schema`);
    assert.deepEqual(schemaEnums[name].values, entry.accepted, `${name} vs enums.json`);

    for (const rejected of entry.rejected as string[]) {
      let target: string;
      let input: Record<string, unknown>;
      let pointer: string;
      if (name === "severity") {
        target = "diagnostic";
        input = { code: "ACME_PARSE_ERROR", severity: rejected, message: "m", source: "acme" };
        pointer = "/severity";
      } else if (name === "status") {
        target = "diagnostic";
        input = {
          code: "ACME_PARSE_ERROR",
          severity: "error",
          message: "m",
          source: "acme",
          status: rejected,
        };
        pointer = "/status";
      } else {
        target = "channel";
        input = { name: "globex.compile", level: rejected, source: "globex" };
        pointer = "/level";
      }
      const pairs = errorPairs(validate(target, input));
      assert.ok(
        pairs.some(([p, k]) => p === pointer && k === "enum"),
        `${name} rejected value ${JSON.stringify(rejected)}`,
      );
    }
  }
});

test("profile vectors", () => {
  const doc = load("vectors/profiles.json");
  for (const vector of doc.cases) {
    let errors: ValidationError[];
    if (vector.validate === "profile") {
      const profile =
        typeof vector.profile === "string" ? doc.profiles[vector.profile] : vector.profile;
      errors = validateProfile(profile);
    } else {
      const registered = vector.profile_refs.map((ref: string) => doc.profiles[ref]);
      errors = validateWithRegistry(vector.target, vector.input, registered);
    }
    assertExpected(vector.id, errors, vector.errors);
  }
});

test("registry aggregates profiles", () => {
  const doc = load("vectors/profiles.json");
  const registry = new Registry([doc.profiles.acme, doc.profiles.globex]);
  assert.deepEqual(registry.sources(), ["acme", "globex"]);
  assert.ok("ACME_PARSE_ERROR" in registry.codes());
  assert.ok("acme.record_id" in registry.extensions());
  assert.equal(registry.channels().length, 2);
  assert.deepEqual(
    registry.validate("diagnostic", {
      code: "ACME_PARSE_ERROR",
      severity: "error",
      message: "Parse failed.",
      source: "acme",
    }),
    [],
  );
});

test("registry leaves plain location fields free-form", () => {
  const doc = load("vectors/profiles.json");
  const errors = validateWithRegistry(
    "diagnostic",
    {
      code: "EXAMPLE_NOTICE",
      severity: "info",
      message: "Workflow step completed.",
      source: "example",
      location: { artifact: "doc.adoc", custom_note: "free-form" },
    },
    [doc.profiles.example],
  );
  assert.deepEqual(errors, []);
});
