import test from "node:test";
import assert from "node:assert/strict";

import {
  REDACTED,
  classificationRank,
  classificationWithin,
  diagnosticToJson,
  logEventToJson,
  mostRestrictiveClassification,
  parseChannel,
  parseDiagnostic,
  parseLogEvent,
  redactChannel,
  redactDiagnostic,
  redactLogEvent,
  redactMessage,
  resolveMessageClassification,
  restrictSinks,
  sinkAllowsClassification,
  sinkScheme,
  validate,
} from "../src/index.js";

const profile = {
  profile: "acme",
  profile_version: "0.3.0",
  schema_version: "0.3.0",
  source: "acme",
  extensions: {
    "acme.record_id": { type: "string", classification: "private" },
    "acme.trace": { type: "string", classification: "public" },
  },
  channels: [
    { name: "acme.parse", level: "info", source: "acme", classification: "internal" },
    { name: "acme.audit", level: "info", source: "acme", classification: "secret" },
  ],
};

test("classificationRank and ordering", () => {
  assert.equal(classificationRank("public"), 0);
  assert.equal(classificationRank("internal"), 1);
  assert.equal(classificationRank("private"), 2);
  assert.equal(classificationRank("secret"), 3);
  assert.throws(
    () => classificationRank("confidential" as any),
    TypeError,
  );
});

test("mostRestrictiveClassification returns the most restrictive label", () => {
  assert.equal(mostRestrictiveClassification("public", "internal", "private"), "private");
  assert.equal(mostRestrictiveClassification("secret", "public"), "secret");
  assert.equal(mostRestrictiveClassification(undefined, "internal", null), "internal");
  assert.equal(mostRestrictiveClassification(), undefined);
  assert.equal(mostRestrictiveClassification(undefined, undefined), undefined);
});

test("classificationWithin compares rank", () => {
  assert.equal(classificationWithin(undefined, "public"), true);
  assert.equal(classificationWithin("public", "public"), true);
  assert.equal(classificationWithin("internal", "public"), false);
  assert.equal(classificationWithin("secret", "secret"), true);
});

test("resolveMessageClassification combines message and profile labels", () => {
  const diagnostic = {
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "Bad record",
    source: "acme",
    classification: "public",
    metadata: { "acme.record_id": "REC-1" },
  };
  assert.equal(resolveMessageClassification(diagnostic, [profile]), "private");
  assert.equal(
    resolveMessageClassification(
      { ...diagnostic, classification: "secret" },
      [profile],
    ),
    "secret",
  );
  assert.equal(
    resolveMessageClassification(
      { ...diagnostic, metadata: { "acme.trace": "t" } },
      [profile],
    ),
    "public",
  );
  assert.equal(resolveMessageClassification(diagnostic), "public");
});

test("resolveMessageClassification uses channel declarations for channels and log events", () => {
  const channel = { name: "acme.parse", level: "info", source: "acme" };
  assert.equal(resolveMessageClassification(channel, [profile]), "internal");
  const auditChannel = { name: "acme.audit", level: "info", source: "acme" };
  assert.equal(resolveMessageClassification(auditChannel, [profile]), "secret");
  const event = {
    timestamp: "2026-12-29T02:00:00Z",
    channel: "acme.parse",
    level: "info",
    classification: "public",
  };
  assert.equal(resolveMessageClassification(event, [profile]), "internal");
});

test("resolveMessageClassification combines diagnostics in a collection", () => {
  const payload = {
    diagnostics: [
      {
        code: "ACME_PARSE_ERROR",
        severity: "error",
        message: "m",
        source: "acme",
        classification: "internal",
      },
      {
        code: "ACME_PARSE_ERROR",
        severity: "error",
        message: "m",
        source: "acme",
        classification: "secret",
      },
    ],
  };
  assert.equal(resolveMessageClassification(payload, [profile]), "secret");
});

test("redactDiagnostic replaces values above the max label", () => {
  const diagnostic = parseDiagnostic({
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "secret payload",
    source: "acme",
    classification: "secret",
    notes: ["note one", "note two"],
    metadata: { "acme.record_id": "REC-1", plain: 42 },
    location: { artifact: "doc.adoc", context: "secret snippet" },
    related: [{ code: "ACME_NOTICE", message: "related secret" }],
    fix: {
      applicability: "safe",
      rationale: "secret rationale",
      edits: [{ location: { artifact: "doc.adoc" }, replacement: "x" }],
    },
  });

  const redacted = redactDiagnostic(diagnostic, "internal");
  assert.equal(redacted.message, REDACTED);
  assert.deepEqual(redacted.notes, [REDACTED, REDACTED]);
  assert.deepEqual(redacted.metadata, { "acme.record_id": REDACTED, plain: REDACTED });
  assert.equal(redacted.location?.context, REDACTED);
  assert.equal(redacted.location?.artifact, "doc.adoc");
  assert.equal(redacted.related?.[0].message, REDACTED);
  assert.equal(redacted.fix?.rationale, REDACTED);
  assert.equal(redacted.fix?.applicability, "safe");
  assert.equal(redacted.classification, "secret");
  assert.equal(redacted.code, "ACME_PARSE_ERROR");
  // The redacted model stays schema-valid.
  assert.deepEqual(validate("diagnostic", diagnosticToJson(redacted)), []);
  // Original model is untouched.
  assert.equal(diagnostic.message, "secret payload");
});

test("redactDiagnostic leaves messages at or below the max label untouched", () => {
  const diagnostic = parseDiagnostic({
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "internal payload",
    source: "acme",
    classification: "internal",
  });
  assert.equal(redactDiagnostic(diagnostic, "internal").message, "internal payload");
  assert.equal(redactDiagnostic(diagnostic, "secret").message, "internal payload");
  const unlabelled = parseDiagnostic({
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "public payload",
    source: "acme",
  });
  assert.equal(redactDiagnostic(unlabelled, "public").message, "public payload");
});

test("redactLogEvent and redactChannel redact values above the max label", () => {
  const event = parseLogEvent({
    timestamp: "2026-12-29T02:00:00Z",
    channel: "acme.parse",
    level: "warn",
    message: "slow step",
    attributes: { duration_ms: 1200, detail: "secret" },
    classification: "private",
  });
  const redactedEvent = redactLogEvent(event, "internal");
  assert.equal(redactedEvent.message, REDACTED);
  assert.deepEqual(redactedEvent.attributes, { duration_ms: REDACTED, detail: REDACTED });
  assert.equal(redactedEvent.level, "warn");
  assert.deepEqual(validate("log_event", logEventToJson(redactedEvent)), []);
  assert.equal(redactLogEvent(event, "private").message, "slow step");

  const channel = parseChannel({
    name: "acme.parse",
    level: "info",
    source: "acme",
    description: "internal channel",
    classification: "private",
  });
  assert.equal(redactChannel(channel, "internal").description, REDACTED);
  assert.equal(redactChannel(channel, "private").description, "internal channel");
});

test("redactMessage dispatches over diagnostics payloads", () => {
  const payload = {
    schema_version: "0.3.0",
    diagnostics: [
      {
        code: "ACME_PARSE_ERROR",
        severity: "error",
        message: "secret message",
        source: "acme",
        classification: "secret",
      },
      {
        code: "ACME_NOTICE",
        severity: "info",
        message: "public message",
        source: "acme",
        classification: "public",
      },
    ],
  };
  const redacted = redactMessage(payload, "internal") as {
    diagnostics: Array<{ message: string }>;
  };
  assert.equal(redacted.diagnostics[0].message, REDACTED);
  assert.equal(redacted.diagnostics[1].message, "public message");
});

test("sink restriction helpers", () => {
  assert.equal(sinkScheme("otlp://collector:4318/logs"), "otlp");
  assert.equal(sinkScheme("sarif://"), "sarif");
  assert.equal(sinkScheme("plain"), "plain");

  const limits = { otlp: "internal" as const, "sarif://code": "private" as const };
  assert.equal(sinkAllowsClassification("otlp://collector", "internal", limits), true);
  assert.equal(sinkAllowsClassification("otlp://collector", "private", limits), false);
  assert.equal(sinkAllowsClassification("sarif://code", "private", limits), true);
  assert.equal(sinkAllowsClassification("sarif://other", "internal", limits), false);
  assert.equal(sinkAllowsClassification("jsonl://stdout", "public", limits), true);
  assert.equal(
    sinkAllowsClassification("jsonl://stdout", "internal", limits, "internal"),
    true,
  );

  assert.deepEqual(
    restrictSinks(
      ["otlp://collector", "sarif://code", "sarif://other", "jsonl://stdout"],
      "internal",
      limits,
    ),
    ["otlp://collector", "sarif://code"],
  );
  assert.deepEqual(
    restrictSinks(["jsonl://stdout"], "internal", {}, "internal"),
    ["jsonl://stdout"],
  );
});
