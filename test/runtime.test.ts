import test from "node:test";
import assert from "node:assert/strict";

import {
  Baseline,
  PreconoValidationError,
  Registry,
  SCHEMA_VERSION,
  attestation,
  contentKey,
  correlationIdFromEnv,
  decodeStream,
  describeProfile,
  diagnosticToJson,
  diagnosticsToJson,
  encodeStream,
  escalateMultiplicity,
  parseChannel,
  parseDiagnostic,
  parseDiagnostics,
  parseLogEvent,
  parseProvenance,
  parseStreamEnvelope,
  profileDigest,
  provenanceToJson,
  sinkFromEnv,
  streamEnvelopeToJson,
  validate,
  type Diagnostic,
} from "../src/index.js";

function sampleDiagnostic(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "Unexpected token",
    source: "acme",
    ...overrides,
  };
}

test("contentKey accepts models and plain JSON and omits null input digests", () => {
  const plain = sampleDiagnostic();
  const model = parseDiagnostic(plain);
  assert.equal(contentKey(model), contentKey(plain));
  assert.equal(contentKey(model, null), contentKey(plain));
  assert.notEqual(contentKey(model, "a".repeat(64)), contentKey(model));
});

test("Baseline JSON round-trip, diff and update", () => {
  const diagnostics = [
    sampleDiagnostic(),
    sampleDiagnostic({ message: "Other token", location: { artifact: "b.adoc" } }),
  ];
  const empty = new Baseline();
  assert.deepEqual(empty.toObject(), { schema_version: SCHEMA_VERSION, keys: {} });
  const updated = empty.update(diagnostics);
  const restored = Baseline.fromJson(updated.toJson());
  assert.deepEqual(restored.toObject(), updated.toObject());

  const diff = restored.diff([sampleDiagnostic()]);
  assert.deepEqual(diff.unchanged, [contentKey(sampleDiagnostic())]);
  assert.deepEqual(diff.counts, { [contentKey(sampleDiagnostic())]: 1 });
  assert.equal(diff.resolved.length, 1);
  assert.deepEqual(diff.new, []);

  const digestDiff = empty.diff(diagnostics, "a".repeat(64));
  assert.equal(digestDiff.new.length, 2);
  assert.deepEqual(digestDiff.counts[contentKey(parseDiagnostic(diagnostics[0]), "a".repeat(64))], 1);
});

test("Baseline rejects invalid JSON and malformed objects", () => {
  assert.throws(() => Baseline.fromJson("{not json"), PreconoValidationError);
  assert.throws(() => Baseline.fromObject({ schema_version: "0.3.0" }), PreconoValidationError);
  assert.throws(() => Baseline.fromObject([]), PreconoValidationError);
});

test("escalateMultiplicity does not mutate the input diagnostics", () => {
  const first = parseDiagnostic(sampleDiagnostic({ code: "ACME_NOTICE", severity: "info", message: "m" }));
  const second = parseDiagnostic(sampleDiagnostic({ code: "ACME_NOTICE", severity: "info", message: "m" }));
  const escalated = escalateMultiplicity([first, second]);
  assert.equal(first.severity, "info");
  assert.deepEqual(
    escalated.map((diagnostic) => diagnostic.severity),
    ["warning", "warning"],
  );
});

test("attestation accepts a Diagnostics model and matches its plain payload", () => {
  const payload = { schema_version: "0.3.0", diagnostics: [sampleDiagnostic()] };
  const model = parseDiagnostics(payload);
  const tool = { name: "acme", version: "1.2.3" };
  const digest = "a".repeat(64);
  assert.deepEqual(
    attestation(model, tool, digest),
    attestation(payload, tool, digest),
  );
});

test("profileDigest ignores signature and changes when the profile changes", () => {
  const base = {
    profile: "acme",
    schema_version: "0.3.0",
    source: "acme",
    codes: { ACME_PARSE_ERROR: { source: "acme", summary: "Parse error." } },
  };
  const signed = {
    ...base,
    signature: { algorithm: "ed25519", keyid: "k1", value: "c2ln" },
  };
  assert.equal(profileDigest(base), profileDigest(signed));
  assert.notEqual(
    profileDigest(base),
    profileDigest({ ...base, description: "changed" }),
  );
});

test("Registry.resolveCode and describeProfile", () => {
  const profile = {
    profile: "lifecycle",
    schema_version: "0.3.0",
    source: "lifecycle",
    codes: {
      LIFECYCLE_NEW: {
        source: "lifecycle",
        summary: "Current code.",
        aliases: ["LIFECYCLE_LEGACY"],
      },
      LIFECYCLE_OLD: {
        source: "lifecycle",
        summary: "Deprecated.",
        deprecated: true,
        replacement: "LIFECYCLE_NEW",
      },
    },
  };
  const registry = new Registry([profile]);
  assert.equal(registry.resolveCode("LIFECYCLE_NEW"), "LIFECYCLE_NEW");
  assert.equal(registry.resolveCode("LIFECYCLE_LEGACY"), "LIFECYCLE_NEW");
  assert.equal(registry.resolveCode("LIFECYCLE_UNKNOWN"), null);

  assert.deepEqual(describeProfile(profile), {
    profile: "lifecycle",
    profile_version: "0.3.0",
    source: "lifecycle",
    schema_version: "0.3.0",
    codes: ["LIFECYCLE_NEW", "LIFECYCLE_OLD"],
    channels: [],
    extensions: [],
    code_prefixes: [],
  });
  assert.deepEqual(registry.describeProfile(profile), describeProfile(profile));
});

test("Registry.validate strict mode reports deprecated and unknown codes", () => {
  const profile = {
    profile: "lifecycle",
    schema_version: "0.3.0",
    source: "lifecycle",
    codes: {
      LIFECYCLE_OLD: {
        source: "lifecycle",
        summary: "Deprecated.",
        deprecated: true,
      },
    },
  };
  const registry = new Registry([profile]);
  const deprecated = sampleDiagnostic({ code: "LIFECYCLE_OLD", source: "lifecycle" });
  const unknown = sampleDiagnostic({ code: "LIFECYCLE_OTHER", source: "lifecycle" });
  assert.deepEqual(registry.validate("diagnostic", deprecated, { strict: true }), [
    { pointer: "/code", keyword: "deprecated_code" },
  ]);
  assert.deepEqual(registry.validate("diagnostic", unknown, { strict: true }), [
    { pointer: "/code", keyword: "unknown_code" },
  ]);
  assert.deepEqual(registry.validate("diagnostic", deprecated), []);
  assert.deepEqual(registry.validate("diagnostic", unknown), []);
});

test("parseProvenance preserves unknown fields inside provenance and tool", () => {
  const input = {
    tool: { name: "acme", version: "1.2.3", extra_tool_field: true },
    schema_version: "0.3.0",
    input_digest: {
      algorithm: "sha256",
      value: "a".repeat(64),
    },
    future_provenance_field: 1,
  };
  const provenance = parseProvenance(input);
  assert.deepEqual(provenance.unmapped, { future_provenance_field: 1 });
  assert.deepEqual(provenanceToJson(provenance), input);
});

test("parseStreamEnvelope parses message models and preserves JSON-LD keywords", () => {
  const envelope = parseStreamEnvelope({
    "@context": "https://precono.org/ns/0.3/context.jsonld",
    "@type": "precono:StreamEnvelope",
    seq: 2,
    process: { pid: 42, runtime: "node", extra: "x" },
    message: {
      timestamp: "2026-12-29T02:00:00Z",
      channel: "acme.compile",
      level: "info",
    },
  });
  assert.equal(envelope.schema_version, "0.3.0");
  assert.equal(envelope.message.schema_version, "0.3.0");
  assert.equal((envelope.message as { channel: string }).channel, "acme.compile");
  assert.deepEqual(envelope.process, { pid: 42, runtime: "node", extra: "x" });
  assert.deepEqual(streamEnvelopeToJson(envelope), {
    schema_version: "0.3.0",
    seq: 2,
    message: {
      schema_version: "0.3.0",
      timestamp: "2026-12-29T02:00:00Z",
      channel: "acme.compile",
      level: "info",
    },
    process: { pid: 42, runtime: "node", extra: "x" },
    "@context": "https://precono.org/ns/0.3/context.jsonld",
    "@type": "precono:StreamEnvelope",
  });
});

test("parseStreamEnvelope accepts Channel and Diagnostics messages", () => {
  const channelEnvelope = parseStreamEnvelope({
    message: { name: "acme.compile", level: "info", source: "acme" },
  });
  assert.equal((channelEnvelope.message as { name: string }).name, "acme.compile");

  const diagnosticsEnvelope = parseStreamEnvelope({
    message: { diagnostics: [sampleDiagnostic()] },
  });
  const diagnosticsModel = diagnosticsEnvelope.message as unknown as { diagnostics: Diagnostic[] };
  assert.equal(diagnosticsModel.diagnostics.length, 1);
  assert.equal(diagnosticsModel.diagnostics[0].schema_version, "0.3.0");
});

test("encodeStream and decodeStream round-trip with default timestamp", () => {
  const encoded = encodeStream([sampleDiagnostic()]);
  assert.ok(encoded.endsWith("\n"));
  const decoded = decodeStream(encoded);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].schema_version, "0.3.0");
  const timestamp = decoded[0].timestamp as string;
  assert.match(timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  const reencoded = encodeStream([sampleDiagnostic()], { timestamp, start_seq: 0 });
  assert.equal(reencoded, encoded);
});

test("encodeStream applies model parse and serialization semantics", () => {
  const encoded = encodeStream([
    parseDiagnostic(sampleDiagnostic({ future_field: true })),
    parseChannel({ name: "acme.compile", level: "info", source: "acme" }),
  ]);
  const lines = encoded.trimEnd().split("\n");
  assert.equal(lines.length, 2);
  const first = JSON.parse(lines[0]);
  assert.equal(first.seq, 0);
  assert.equal(first.message.future_field, true);
  assert.equal(first.message.schema_version, "0.3.0");
  const second = JSON.parse(lines[1]);
  assert.equal(second.seq, 1);
  assert.equal(second.message.name, "acme.compile");
  assert.equal(second.message.schema_version, "0.3.0");
});

test("encodeStream preserves JSON-LD keywords on model messages", () => {
  const diagnostic = parseDiagnostic({
    ...sampleDiagnostic(),
    "@context": "https://precono.org/ns/0.3/context.jsonld",
    "@type": "precono:Diagnostic",
  });
  const encoded = encodeStream([diagnostic], { timestamp: "2026-12-29T02:00:00Z" });
  const message = JSON.parse(encoded).message;
  assert.equal(message["@context"], "https://precono.org/ns/0.3/context.jsonld");
  assert.equal(message["@type"], "precono:Diagnostic");
  assert.equal("jsonld_context" in message, false);
});

test("decodeStream ignores blank lines and rejects invalid lines", () => {
  const envelope = JSON.stringify({
    message: { code: "ACME_PARSE_ERROR", severity: "error", message: "m", source: "acme" },
  });
  assert.deepEqual(decodeStream(`\n${envelope}\n\n`)[0].message, {
    schema_version: "0.3.0",
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "m",
    source: "acme",
  });
  assert.deepEqual(decodeStream(""), []);
  assert.throws(() => decodeStream('{"message":{}}'), PreconoValidationError);
  assert.throws(() => decodeStream("{not json}\n"), SyntaxError);
});

test("sinkFromEnv and correlationIdFromEnv", () => {
  assert.equal(sinkFromEnv({}), "jsonl://stdout");
  assert.equal(sinkFromEnv({ PRECONO_ENDPOINT: "", PRECONO_SINK: "text://x" }), "text://x");
  assert.equal(
    sinkFromEnv({ PRECONO_ENDPOINT: "unix:///s.sock", PRECONO_SINK: "text://x" }),
    "unix:///s.sock",
  );
  assert.equal(correlationIdFromEnv({}), null);
  assert.equal(
    correlationIdFromEnv({ PRECONO_CORRELATION_ID: "cid" }),
    "cid",
  );
  assert.equal(
    correlationIdFromEnv({
      TRACEPARENT: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    }),
    "4bf92f3577b34da6a3ce929d0e0e4736",
  );
  assert.equal(correlationIdFromEnv({ TRACEPARENT: "bad" }), null);
});

test("Diagnostics payload carries provenance as a first-class attribute", () => {
  const payload = parseDiagnostics({
    diagnostics: [sampleDiagnostic()],
    provenance: {
      tool: { name: "acme" },
      schema_version: "0.3.0",
      input_digest: { algorithm: "sha256", value: "b".repeat(64) },
    },
  });
  assert.deepEqual(payload.unmapped, {});
  assert.equal(payload.provenance?.tool.name, "acme");
  assert.deepEqual(
    validate("diagnostics", diagnosticsToJson(payload)),
    [],
  );
});

test("Diagnostic fix is a first-class attribute and keeps unknown subfields", () => {
  const diagnostic = parseDiagnostic(
    sampleDiagnostic({
      fix: {
        applicability: "safe",
        edits: [{ location: { artifact: "doc.adoc" }, replacement: "x", future_edit: 1 }],
        future_fix: { a: 1 },
      },
    }),
  );
  assert.deepEqual(diagnostic.unmapped, {});
  assert.deepEqual(diagnosticToJson(diagnostic).fix, {
    applicability: "safe",
    edits: [{ location: { artifact: "doc.adoc" }, replacement: "x", future_edit: 1 }],
    future_fix: { a: 1 },
  });
});
