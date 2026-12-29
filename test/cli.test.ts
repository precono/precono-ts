import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runCli, detectDocumentTarget } from "../src/cli.js";
import {
  VERSION,
  canonicalJson,
  diagnosticsToJson,
  encodeStream,
  parseDiagnostics,
} from "../src/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const suiteDir = path.resolve(here, "../../testsuite");
const distCli = path.resolve(here, "../../dist/cli.js");

const diagnostic = {
  code: "ACME_PARSE_ERROR",
  severity: "error",
  message: "Unexpected token at line 1",
  source: "acme",
};
const logEvent = {
  timestamp: "2026-12-29T02:00:00Z",
  channel: "acme.parse",
  level: "info",
  message: "Parsing started",
};
const channel = { name: "acme.parse", level: "info", source: "acme" };
const profilesDoc = JSON.parse(
  fs.readFileSync(path.join(suiteDir, "vectors/profiles.json"), "utf8"),
) as { profiles: Record<string, unknown> };

function run(args: string[]): { code: number; out: string; err: string } {
  let out = "";
  let err = "";
  const code = runCli(args, {
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
  });
  return { code, out, err };
}

function withTemp(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "precono-cli-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeJson(dir: string, name: string, document: unknown): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(document), "utf8");
  return file;
}

function writeRaw(dir: string, name: string, text: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text, "utf8");
  return file;
}

test("detectDocumentTarget dispatches on document fields", () => {
  assert.equal(detectDocumentTarget({ diagnostics: [] }), "diagnostics");
  assert.equal(
    detectDocumentTarget({ channel: "acme.parse", timestamp: "2026-12-29T02:00:00Z" }),
    "log_event",
  );
  assert.equal(detectDocumentTarget({ severity: "error", code: "X" }), "diagnostic");
  assert.equal(
    detectDocumentTarget({ name: "acme.parse", level: "info", source: "acme" }),
    "channel",
  );
  assert.equal(
    detectDocumentTarget({ message: diagnostic }),
    "stream_envelope",
  );
  assert.equal(detectDocumentTarget({ other: true }), null);
  assert.equal(detectDocumentTarget([]), null);
});

test("validate accepts valid Diagnostic, Diagnostics, LogEvent, Channel and StreamEnvelope files", () => {
  withTemp((dir) => {
    const diagnosticsPath = writeJson(dir, "diagnostics.json", { diagnostics: [diagnostic] });
    const files = [
      writeJson(dir, "diagnostic.json", diagnostic),
      diagnosticsPath,
      writeJson(dir, "event.json", logEvent),
      writeJson(dir, "channel.json", channel),
      writeJson(dir, "envelope.json", { message: diagnostic }),
    ];
    const result = run(["validate", ...files]);
    assert.equal(result.code, 0);
    assert.equal(result.out, "");
    assert.equal(result.err, "");
  });
});

test("validate reports one line per violation and exits 1", () => {
  withTemp((dir) => {
    const bad = writeJson(dir, "bad.json", { ...diagnostic, severity: "critical" });
    const result = run(["validate", bad]);
    assert.equal(result.code, 1);
    assert.equal(result.out, `${bad}: /severity [enum]\n`);
    assert.equal(result.err, "");

    const badMany = writeJson(dir, "bad-many.json", {
      ...diagnostic,
      severity: "critical",
      code: "acme lowercase",
    });
    const many = run(["validate", badMany]);
    assert.equal(many.code, 1);
    const lines = many.out.trimEnd().split("\n").sort();
    assert.deepEqual(lines, [
      `${badMany}: /code [pattern]`,
      `${badMany}: /severity [enum]`,
    ]);
  });
});

test("validate reports Diagnostics item violations with indexed pointers", () => {
  withTemp((dir) => {
    const file = writeJson(dir, "diagnostics.json", {
      diagnostics: [diagnostic, { ...diagnostic, code: "acme lowercase" }],
    });
    const result = run(["validate", file]);
    assert.equal(result.code, 1);
    assert.equal(result.out, `${file}: /diagnostics/1/code [pattern]\n`);
  });
});

test("validate reports invalid JSON, unknown document type and missing files", () => {
  withTemp((dir) => {
    const badJson = writeRaw(dir, "broken.json", "{not json");
    const unknown = writeJson(dir, "unknown.json", { hello: "world" });
    const result = run(["validate", badJson, unknown]);
    assert.equal(result.code, 1);
    assert.equal(result.out, "");
    assert.ok(result.err.includes(`${badJson}: invalid JSON`));
    assert.ok(result.err.includes(`${unknown}: cannot determine Precono message type`));

    const missing = path.join(dir, "missing.json");
    const missingResult = run(["validate", missing]);
    assert.equal(missingResult.code, 2);
    assert.ok(missingResult.err.includes(`cannot read ${missing}`));
  });
});

test("validate exits 2 with usage when no files are given or an option is unknown", () => {
  const none = run(["validate"]);
  assert.equal(none.code, 2);
  assert.ok(none.err.includes("Usage: precono validate"));

  const unknown = run(["validate", "--frobnicate"]);
  assert.equal(unknown.code, 2);
  assert.ok(unknown.err.includes("unknown option: --frobnicate"));
});

test("validate --help documents --profile and --registry", () => {
  const result = run(["validate", "--help"]);
  assert.equal(result.code, 0);
  assert.ok(result.out.includes("--profile FILE"));
  assert.ok(result.out.includes("--registry FILE"));
  assert.ok(result.out.includes("Usage: precono validate"));
});

test("validate --profile and --registry enforce the registry and lint profiles", () => {
  withTemp((dir) => {
    const acmeProfile = writeJson(dir, "acme.json", profilesDoc.profiles.acme);
    const registry = writeJson(dir, "profiles.json", { profiles: profilesDoc.profiles });

    const valid = writeJson(dir, "message.json", {
      ...diagnostic,
      metadata: { "acme.record_id": "REC-12345" },
    });
    assert.equal(run(["validate", "--profile", acmeProfile, valid]).code, 0);

    const globex = writeJson(dir, "globex.json", {
      ...diagnostic,
      code: "GLOBEX_COMPILE_ERROR",
      source: "globex",
      metadata: { "globex.document_type": "article" },
    });
    assert.equal(run(["validate", "--registry", registry, globex]).code, 0);
    assert.equal(run(["validate", "--profile", acmeProfile, "--registry", registry, globex]).code, 0);

    const badSource = writeJson(dir, "source.json", {
      ...diagnostic,
      code: "UNREGISTERED_CODE",
      source: "unregistered",
    });
    const badCode = writeJson(dir, "code.json", { ...diagnostic, code: "GLOBEX_COMPILE_ERROR" });
    const badExt = writeJson(dir, "ext.json", {
      ...diagnostic,
      metadata: { "acme.unknown_extension": "x" },
    });
    const violations = run([
      "validate",
      "--profile",
      acmeProfile,
      badSource,
      badCode,
      badExt,
    ]);
    assert.equal(violations.code, 1);
    assert.deepEqual(violations.out.trimEnd().split("\n"), [
      `${badSource}: /source [unregistered_source]`,
      `${badCode}: /code [namespace]`,
      `${badExt}: /metadata/acme.unknown_extension [undeclared_extension]`,
    ]);

    const badType = writeJson(dir, "type.json", {
      ...diagnostic,
      metadata: { "acme.record_id": 42 },
    });
    assert.equal(
      run(["validate", "--profile", acmeProfile, badType]).out,
      `${badType}: /metadata/acme.record_id [type]\n`,
    );

    const collection = writeJson(dir, "collection.json", {
      diagnostics: [diagnostic, { ...diagnostic, source: "globex" }],
    });
    const collectionResult = run(["validate", "--profile", acmeProfile, collection]);
    assert.equal(collectionResult.code, 1);
    assert.equal(
      collectionResult.out,
      `${collection}: /diagnostics/1/source [unregistered_source]\n`,
    );

    // Profile-only invocation lints the profile.
    assert.equal(run(["validate", "--profile", acmeProfile]).code, 0);
    const badProfile = writeJson(dir, "bad-profile.json", {
      ...(profilesDoc.profiles.acme as Record<string, unknown>),
      codes: { WRONG_PREFIX_CODE: { source: "acme", summary: "Wrong." } },
    });
    const lint = run(["validate", "--profile", badProfile]);
    assert.equal(lint.code, 1);
    assert.equal(lint.out, `${badProfile}: /codes/WRONG_PREFIX_CODE [namespace]\n`);

    const brokenProfile = writeRaw(dir, "broken-profile.json", "{");
    const brokenResult = run(["validate", "--profile", brokenProfile]);
    assert.equal(brokenResult.code, 1);
    assert.ok(brokenResult.err.includes(`${brokenProfile}: invalid JSON`));
  });
});

test("validate --strict runs code-lifecycle checks through the registry", () => {
  withTemp((dir) => {
    const lifecycle = writeJson(dir, "lifecycle.json", profilesDoc.profiles.lifecycle);
    const newCode = writeJson(dir, "new.json", {
      ...diagnostic,
      code: "LIFECYCLE_NEW",
      source: "lifecycle",
      severity: "warning",
    });
    const alias = writeJson(dir, "alias.json", {
      ...diagnostic,
      code: "LIFECYCLE_LEGACY",
      source: "lifecycle",
      severity: "warning",
    });
    const deprecated = writeJson(dir, "old.json", {
      ...diagnostic,
      code: "LIFECYCLE_OLD",
      source: "lifecycle",
      severity: "warning",
    });
    const unknown = writeJson(dir, "unknown.json", {
      ...diagnostic,
      code: "LIFECYCLE_OTHER",
      source: "lifecycle",
      severity: "warning",
    });
    assert.equal(run(["validate", "--profile", lifecycle, "--strict", newCode]).code, 0);
    assert.equal(run(["validate", "--profile", lifecycle, "--strict", alias]).code, 0);
    const deprecatedResult = run(["validate", "--profile", lifecycle, "--strict", deprecated]);
    assert.equal(deprecatedResult.code, 1);
    assert.equal(deprecatedResult.out, `${deprecated}: /code [deprecated_code]\n`);
    const unknownResult = run(["validate", "--profile", lifecycle, "--strict", unknown]);
    assert.equal(unknownResult.code, 1);
    assert.equal(unknownResult.out, `${unknown}: /code [unknown_code]\n`);
    assert.equal(run(["validate", "--profile", lifecycle, unknown]).code, 0);
  });
});

test("canonicalize prints RFC 8785 canonical JSON", () => {
  withTemp((dir) => {
    const file = writeRaw(dir, "doc.json", '{ "b": 1, "a": "x", "n": 1.0 }');
    const result = run(["canonicalize", file]);
    assert.equal(result.code, 0);
    assert.equal(result.out, '{"a":"x","b":1,"n":1}\n');
    assert.equal(result.err, "");

    const broken = writeRaw(dir, "broken.json", "{");
    const brokenResult = run(["canonicalize", broken]);
    assert.equal(brokenResult.code, 1);
    assert.ok(brokenResult.err.includes(`${broken}: invalid JSON`));

    const usage = run(["canonicalize"]);
    assert.equal(usage.code, 2);
    assert.ok(usage.err.includes("Usage: precono canonicalize FILE"));
  });
});

test("collect --merge gathers diagnostics in input order from JSON and JSONL inputs", () => {
  withTemp((dir) => {
    const second = {
      code: "ACME_NOTICE",
      severity: "info",
      message: "Second",
      source: "acme",
    };
    const stream = encodeStream(
      [
        { ...diagnostic, message: "From stream" },
        logEvent,
      ],
      { timestamp: "2026-12-29T02:00:00Z" },
    );
    const files = [
      writeJson(dir, "one.json", diagnostic),
      writeJson(dir, "collection.json", { diagnostics: [second] }),
      writeRaw(dir, "stream.jsonl", stream),
      writeJson(dir, "ignored.json", logEvent),
    ];
    const result = run(["collect", "--merge", ...files]);
    assert.equal(result.code, 0);
    assert.equal(result.err, "");
    const payload = JSON.parse(result.out);
    const expected = diagnosticsToJson(
      parseDiagnostics({
        schema_version: "0.3.0",
        diagnostics: [diagnostic, second, { ...diagnostic, message: "From stream" }],
      }),
    );
    assert.deepEqual(payload, expected);

    const output = path.join(dir, "out.json");
    const written = run(["collect", "--merge", "--output", output, ...files]);
    assert.equal(written.code, 0);
    assert.equal(written.out, "");
    assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")), expected);
  });
});

test("collect validates inputs and exits 1 on violations", () => {
  withTemp((dir) => {
    const bad = writeJson(dir, "bad.json", { ...diagnostic, severity: "critical" });
    const good = writeJson(dir, "good.json", diagnostic);
    const result = run(["collect", "--merge", good, bad]);
    assert.equal(result.code, 1);
    assert.equal(result.out, `${bad}: /severity [enum]\n`);
    const payload = JSON.parse(run(["collect", "--merge", good]).out);
    assert.equal(payload.diagnostics.length, 1);
  });
});

test("collect requires --merge and at least one file", () => {
  assert.equal(run(["collect"]).code, 2);
  assert.ok(run(["collect"]).err.includes("Usage: precono collect --merge"));
  assert.equal(run(["collect", "--merge"]).code, 2);
  assert.equal(run(["collect", "--bogus", "--merge", "x"]).code, 2);
});

test("command dispatch handles help, version and unknown commands", () => {
  const help = run(["--help"]);
  assert.equal(help.code, 0);
  assert.ok(help.out.includes("validate"));
  assert.ok(help.out.includes("canonicalize"));
  assert.ok(help.out.includes("collect"));

  const version = run(["--version"]);
  assert.equal(version.code, 0);
  assert.equal(version.out.trim(), VERSION);

  const none = run([]);
  assert.equal(none.code, 0);
  assert.ok(none.out.includes("Usage: precono COMMAND"));

  const unknown = run(["frobnicate"]);
  assert.equal(unknown.code, 2);
  assert.ok(unknown.err.includes("unknown command: frobnicate"));
});

test("the compiled dist/cli.js executable runs from the command line", () => {
  withTemp((dir) => {
    const file = writeJson(dir, "doc.json", { b: 1, a: 2 });
    const stdout = execFileSync(process.execPath, [distCli, "canonicalize", file], {
      encoding: "utf8",
    });
    assert.equal(stdout, `${canonicalJson({ b: 1, a: 2 })}\n`);
    const version = execFileSync(process.execPath, [distCli, "--version"], {
      encoding: "utf8",
    });
    assert.equal(version.trim(), VERSION);
  });
});

test("schema lists targets and prints embedded documents", () => {
  const list = run(["schema"]);
  assert.equal(list.code, 0);
  const names = list.out.split("\n").filter(Boolean);
  for (const expected of ["diagnostic", "stream_envelope", "policy", "enums", "dictionary_data", "manifest"]) {
    assert.ok(names.includes(expected), `missing schema target ${expected}`);
  }
  const diagnostic = run(["schema", "diagnostic"]);
  assert.equal(diagnostic.code, 0);
  const document = JSON.parse(diagnostic.out) as { $id: string };
  assert.ok(document.$id.endsWith("/schema/0.3/diagnostic.schema.json"));
  const manifest = run(["schema", "manifest"]);
  assert.equal(manifest.code, 0);
  assert.equal((JSON.parse(manifest.out) as { schema_version: string }).schema_version, "0.3.0");
  const unknown = run(["schema", "nope"]);
  assert.equal(unknown.code, 2);
  assert.ok(unknown.err.includes("unknown schema target"));
});

test("version command and --version print the version", () => {
  assert.equal(run(["version"]).out.trim(), VERSION);
  assert.equal(run(["--version"]).out.trim(), VERSION);
});

test("detectDocumentTarget follows the canonical dispatch rule", () => {
  assert.equal(detectDocumentTarget({ diagnostics: [] }), "diagnostics");
  assert.equal(detectDocumentTarget({ severity: "error" }), "diagnostic");
  assert.equal(detectDocumentTarget({ code: "X" }), "diagnostic");
  assert.equal(detectDocumentTarget({ channel: "acme.parse" }), "log_event");
  assert.equal(detectDocumentTarget({ timestamp: "2026-12-29T02:00:00Z" }), "log_event");
  assert.equal(detectDocumentTarget({ name: "acme.parse" }), "channel");
  assert.equal(detectDocumentTarget({ level: "info", source: "acme" }), "channel");
  assert.equal(
    detectDocumentTarget({
      message: { code: "ACME_X", severity: "error", source: "acme" },
      timestamp: "2026-12-29T02:00:00Z",
    }),
    "stream_envelope",
  );
  assert.equal(detectDocumentTarget({ tool: { name: "acme" } }), "provenance");
  assert.equal(detectDocumentTarget({ input_digest: {} }), "provenance");
  assert.equal(detectDocumentTarget({ sampling: { rate: 0.5 } }), "policy");
  assert.equal(detectDocumentTarget({ other: true }), null);
});
