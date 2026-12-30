import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  APPLICABILITIES,
  Baseline,
  CLASSIFICATIONS,
  LEVELS,
  PreconoValidationError,
  Registry,
  SCHEMA_VERSION,
  SEVERITIES,
  STATUSES,
  applyPolicy,
  applyFixes,
  attestation,
  canonicalJson,
  channelToJson,
  contentKey,
  correlationIdFromEnv,
  decodeStream,
  describeProfile,
  diagnosticToJson,
  diagnosticsToJson,
  encodeStream,
  enumValues,
  escalateMultiplicity,
  evaluatePolicy,
  filterByArtifacts,
  fromSarif,
  locationToJson,
  logEventToJson,
  migrate,
  negotiateSchema,
  parseChannel,
  parseDiagnostic,
  parseDiagnostics,
  parseLocation,
  parseLogEvent,
  parsePolicy,
  parseProvenance,
  parseStreamEnvelope,
  policyToJson,
  profileDigest,
  profileTrust,
  provenanceToJson,
  sinkFromEnv,
  streamEnvelopeToJson,
  toAgentContext,
  toCheckstyle,
  toCodeclimate,
  toGithubAnnotations,
  toJunit,
  toLsp,
  toLspCodeActions,
  toOtlp,
  toSarif,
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
    case "provenance":
      return provenanceToJson(parseProvenance(input));
    case "stream_envelope":
      return streamEnvelopeToJson(parseStreamEnvelope(input));
    case "policy":
      return policyToJson(parsePolicy(input));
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
    case "stream_envelope": {
      const model = parseStreamEnvelope(input);
      return [streamEnvelopeToJson(model), model.unmapped];
    }
    default:
      throw new Error(`target ${target} has no unmapped surface`);
  }
}

test("manifest matches schema version", () => {
  const manifest = load("manifest.json");
  assert.equal(manifest.schema_version, SCHEMA_VERSION);
});

test("manifest lists existing vector files", () => {
  const manifest = load("manifest.json");
  const files = Object.values<string>(manifest.files);
  assert.equal(files.length, 18);
  for (const file of files) {
    assert.ok(fs.existsSync(path.join(suiteDir, file)), file);
  }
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
    classification: CLASSIFICATIONS,
    applicability: APPLICABILITIES,
  };
  const schemaEnums = JSON.parse(fs.readFileSync(schemaEnumsPath, "utf8")).enums;

  const placements: Record<
    string,
    (rejected: string) => Array<{ target: string; input: Record<string, unknown>; pointer: string }>
  > = {
    severity: (rejected) => [
      {
        target: "diagnostic",
        input: { code: "ACME_PARSE_ERROR", severity: rejected, message: "m", source: "acme" },
        pointer: "/severity",
      },
    ],
    level: (rejected) => [
      {
        target: "channel",
        input: { name: "globex.compile", level: rejected, source: "globex" },
        pointer: "/level",
      },
      {
        target: "log_event",
        input: {
          timestamp: "2026-12-29T02:00:00Z",
          channel: "globex.compile",
          level: rejected,
        },
        pointer: "/level",
      },
    ],
    status: (rejected) => [
      {
        target: "diagnostic",
        input: {
          code: "ACME_PARSE_ERROR",
          severity: "error",
          message: "m",
          source: "acme",
          status: rejected,
        },
        pointer: "/status",
      },
    ],
    classification: (rejected) => [
      {
        target: "diagnostic",
        input: {
          code: "ACME_PARSE_ERROR",
          severity: "error",
          message: "m",
          source: "acme",
          classification: rejected,
        },
        pointer: "/classification",
      },
      {
        target: "channel",
        input: { name: "globex.compile", level: "info", source: "globex", classification: rejected },
        pointer: "/classification",
      },
      {
        target: "log_event",
        input: {
          timestamp: "2026-12-29T02:00:00Z",
          channel: "globex.compile",
          level: "info",
          classification: rejected,
        },
        pointer: "/classification",
      },
    ],
    applicability: (rejected) => [
      {
        target: "diagnostic",
        input: {
          code: "ACME_PARSE_ERROR",
          severity: "error",
          message: "m",
          source: "acme",
          fix: { applicability: rejected, edits: [] },
        },
        pointer: "/fix/applicability",
      },
    ],
  };

  for (const [name, entry] of Object.entries<any>(doc.enums)) {
    assert.deepEqual([...vocabularies[name]], entry.accepted, name);
    assert.deepEqual(enumValues(name), entry.accepted, `${name} vs schema`);
    assert.deepEqual(schemaEnums[name].values, entry.accepted, `${name} vs enums.json`);

    for (const rejected of entry.rejected as string[]) {
      for (const placement of placements[name](rejected)) {
        const pairs = errorPairs(validate(placement.target, placement.input));
        assert.ok(
          pairs.some(([p, k]) => p === placement.pointer && k === "enum"),
          `${name} rejected value ${JSON.stringify(rejected)} on ${placement.target}`,
        );
      }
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
      errors = validateWithRegistry(vector.target, vector.input, registered, {
        strict: vector.strict === true,
      });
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

test("projection vectors", () => {
  for (const vector of load("vectors/projections.json").cases) {
    let output: unknown;
    switch (vector.target) {
      case "sarif":
        output = toSarif(vector.input);
        break;
      case "lsp":
        output = toLsp(vector.input, vector.documents ?? {});
        break;
      case "lsp_code_actions":
        output = toLspCodeActions(vector.input, vector.documents ?? {});
        break;
      case "otlp":
        output = toOtlp(vector.input);
        break;
      default:
        throw new Error(`${vector.id}: unknown projection target ${vector.target}`);
    }
    assert.deepEqual(output, vector.output, vector.id);
  }
});

test("derived vectors", () => {
  for (const vector of load("vectors/derived.json").cases) {
    switch (vector.operation) {
      case "content_key":
        assert.equal(contentKey(vector.input, vector.input_digest), vector.output, vector.id);
        break;
      case "filter_by_artifacts": {
        const filtered = filterByArtifacts(vector.input, vector.artifacts).map(diagnosticToJson);
        assert.deepEqual(filtered, vector.output, vector.id);
        break;
      }
      case "baseline_diff": {
        const baseline = Baseline.fromObject(vector.baseline);
        const diff = baseline.diff(vector.input, vector.input_digest);
        assert.deepEqual(diff, vector.output, vector.id);
        break;
      }
      case "baseline_update": {
        const baseline = Baseline.fromObject(vector.baseline ?? { schema_version: "0.3.0", keys: {} });
        const updated = baseline.update(vector.input, vector.input_digest);
        assert.deepEqual(updated.toObject(), vector.output, vector.id);
        break;
      }
      case "escalate_multiplicity": {
        const escalated = escalateMultiplicity(vector.input, vector.input_digest).map(
          diagnosticToJson,
        );
        assert.deepEqual(escalated, vector.output, vector.id);
        break;
      }
      case "profile_digest":
        assert.equal(profileDigest(vector.input), vector.output, vector.id);
        break;
      case "attestation":
        assert.deepEqual(
          attestation(vector.input, vector.tool, vector.input_digest),
          vector.output,
          vector.id,
        );
        break;
      case "resolve_code": {
        const registry = new Registry(vector.profiles);
        assert.equal(registry.resolveCode(vector.code), vector.output, vector.id);
        break;
      }
      case "describe_profile":
        assert.deepEqual(describeProfile(vector.input), vector.output, vector.id);
        break;
      default:
        throw new Error(`${vector.id}: unknown derived operation ${vector.operation}`);
    }
  }
});

test("policy vectors", () => {
  for (const vector of load("vectors/policy.json").cases) {
    switch (vector.operation) {
      case "evaluate_policy":
        assert.deepEqual(
          evaluatePolicy(vector.policy, vector.message, vector.now),
          vector.output,
          vector.id,
        );
        break;
      case "apply_policy":
        assert.deepEqual(
          applyPolicy(vector.policy, vector.messages, vector.now),
          vector.output,
          vector.id,
        );
        break;
      default:
        throw new Error(`${vector.id}: unknown policy operation ${vector.operation}`);
    }
  }
});

test("stream vectors", () => {
  for (const vector of load("vectors/stream.json").cases) {
    switch (vector.operation) {
      case "encode_stream": {
        const options = vector.options ?? {};
        const encoded = encodeStream(vector.input, {
          process: options.process,
          correlation_id: options.correlation_id,
          timestamp: options.timestamp,
          start_seq: options.start_seq,
        });
        assert.equal(encoded, vector.output, vector.id);
        break;
      }
      case "decode_stream":
        assert.deepEqual(decodeStream(vector.input), vector.output, vector.id);
        break;
      case "sink_from_env":
        assert.equal(sinkFromEnv(vector.env), vector.output, vector.id);
        break;
      case "correlation_id_from_env":
        assert.equal(correlationIdFromEnv(vector.env), vector.output, vector.id);
        break;
      default:
        throw new Error(`${vector.id}: unknown stream operation ${vector.operation}`);
    }
  }
});

test("federation vectors", () => {
  for (const vector of load("vectors/federation.json").cases) {
    switch (vector.operation) {
      case "negotiate_schema":
        assert.equal(
          negotiateSchema(vector.offered, vector.supported),
          vector.output,
          vector.id,
        );
        break;
      case "profile_trust":
        assert.equal(
          profileTrust(vector.profile, vector.trusted_keys, vector.revoked_keyids),
          vector.output,
          vector.id,
        );
        break;
      default:
        throw new Error(`${vector.id}: unknown federation operation ${vector.operation}`);
    }
  }
});

test("fix applier vectors", () => {
  for (const vector of load("vectors/fixes.json").cases) {
    assert.deepEqual(
      applyFixes(vector.sources, vector.diagnostics, vector.unsafe === true),
      vector.output,
      vector.id,
    );
  }
});

test("agent context vectors", () => {
  for (const vector of load("vectors/agent.json").cases) {
    assert.equal(
      toAgentContext(vector.diagnostics, vector.budget),
      vector.output,
      vector.id,
    );
  }
});

test("migration vectors", () => {
  for (const vector of load("vectors/migrate.json").cases) {
    assert.deepEqual(migrate(vector.input), vector.output, vector.id);
  }
});

test("SARIF import vectors", () => {
  for (const vector of load("vectors/sarif_import.json").cases) {
    assert.deepEqual(fromSarif(vector.input), vector.output, vector.id);
  }
});

test("CI output vectors", () => {
  for (const vector of load("vectors/ci_outputs.json").cases) {
    let output: string;
    switch (vector.operation) {
      case "github_annotations":
        output = toGithubAnnotations(vector.diagnostics);
        break;
      case "junit":
        output = toJunit(vector.diagnostics);
        break;
      case "checkstyle":
        output = toCheckstyle(vector.diagnostics);
        break;
      case "codeclimate":
        output = toCodeclimate(vector.diagnostics);
        break;
      default:
        throw new Error(`${vector.id}: unknown CI output operation ${vector.operation}`);
    }
    assert.equal(output, vector.output, vector.id);
  }
});
