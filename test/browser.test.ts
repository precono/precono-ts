import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SCHEMA_VERSION,
  VERSION,
  applyFixes,
  canonicalJson,
  contentKey,
  evaluatePolicy,
  fromSarif,
  migrate,
  negotiateSchema,
  parseDiagnostic,
  profileTrust,
  sha256Hex,
  toAgentContext,
  toGithubAnnotations,
  toSarif,
  validate,
} from "../src/browser.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

function collectImports(file: string, seen: Set<string>): void {
  if (seen.has(file)) return;
  seen.add(file);
  const text = fs.readFileSync(file, "utf8");
  const regex = /(?:from\s+|import\s+)["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const specifier = match[1];
    if (specifier.startsWith(".")) {
      collectImports(path.resolve(path.dirname(file), specifier), seen);
    }
  }
}

test("browser entry validates and computes without filesystem schema access", () => {
  assert.equal(SCHEMA_VERSION, "0.3.0");
  assert.equal(typeof VERSION, "string");
  const diagnostic = {
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "Unexpected token",
    source: "acme",
  };
  assert.deepEqual(validate("diagnostic", diagnostic), []);
  assert.deepEqual(validate("diagnostic", { ...diagnostic, severity: "critical" }), [
    { pointer: "/severity", keyword: "enum" },
  ]);
  const parsed = parseDiagnostic(diagnostic);
  assert.equal(parsed.schema_version, "0.3.0");
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(
    contentKey({ ...diagnostic }),
    "41c877930afbf6823a452b7e64ab543075bef14595c4bf39b2799d5c76cc7529",
  );
});

test("browser entry evaluates policy and projects SARIF", () => {
  const decision = evaluatePolicy(
    { schema_version: "0.3.0", filter: "*=error", routing: "*=>otlp://" },
    {
      code: "ACME_PARSE_ERROR",
      severity: "warning",
      message: "m",
      source: "acme",
    },
    "2026-12-29T00:00:00Z",
  );
  assert.equal(decision.emit, false);
  assert.equal(decision.reason, "filter");
  assert.deepEqual(decision.sinks, ["otlp://"]);
  const sarif = toSarif({
    schema_version: "0.3.0",
    diagnostics: [
      {
        schema_version: "0.3.0",
        code: "ACME_PARSE_ERROR",
        severity: "error",
        message: "Unexpected token",
        source: "acme",
      },
    ],
  }) as { runs: Array<{ results: Array<{ ruleId: string }> }> };
  assert.equal(sarif.runs[0].results[0].ruleId, "ACME_PARSE_ERROR");
});

test("browser entry exposes federation, fix, agent, migration and CI helpers", () => {
  assert.equal(negotiateSchema(["0.3.0"], ["0.3.0"]), "0.3");
  assert.equal(profileTrust({}, {}, []), "unsigned");
  const fixed = applyFixes(
    { "a.txt": "abc" },
    [
      {
        code: "ACME_FIX",
        severity: "error",
        message: "m",
        source: "acme",
        fix: {
          applicability: "safe",
          edits: [
            {
              location: {
                artifact: "a.txt",
                range: { start: { offset: 0 }, end: { offset: 1 } },
              },
              replacement: "X",
            },
          ],
        },
      },
    ],
  );
  assert.equal(fixed.sources["a.txt"], "Xbc");
  assert.ok(toAgentContext([]).startsWith("precono diagnostics: 0 of 0"));
  assert.deepEqual(migrate({ document: "a.adoc", line: 1 }), {
    artifact: "a.adoc",
    range: { start: { line: 1 }, end: { line: 1 } },
  });
  assert.deepEqual(
    fromSarif({
      runs: [
        {
          tool: { driver: { name: "linter" } },
          results: [
            { ruleId: "r1", level: "note", message: { text: "note" } },
          ],
        },
      ],
    }),
    {
      schema_version: "0.3.0",
      diagnostics: [
        {
          code: "R1",
          severity: "info",
          message: "note",
          source: "linter",
          metadata: { sarif_rule_id: "r1" },
        },
      ],
    },
  );
  assert.equal(toGithubAnnotations([]), "");
});

test("browser entry module graph has no Node built-in imports", () => {
  const distBrowser = path.join(repoRoot, "dist", "browser.js");
  assert.ok(fs.existsSync(distBrowser), "dist/browser.js must exist (run npm run build)");
  const seen = new Set<string>();
  collectImports(distBrowser, seen);
  const nodeImports: string[] = [];
  for (const file of seen) {
    const text = fs.readFileSync(file, "utf8");
    const regex = /(?:from\s+|import\s+|require\()\s*["'](node:[^"']+)["']/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      nodeImports.push(`${path.relative(repoRoot, file)}: ${match[1]}`);
    }
  }
  assert.deepEqual(nodeImports, []);
});

test("pure SHA-256 matches known vectors", () => {
  assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(
    sha256Hex("héllo 😀"),
    "a53c56966616f0ec3ed9db7ea07a6034430149528bbaba8966c284f9373669c2",
  );
});
