import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { runCli } from "../src/cli.js";
import {
  applyFixes,
  canonicalJson,
  contentKey,
  migrate,
  negotiateSchema,
  profileDigest,
  profileTrust,
  toAgentContext,
  toCheckstyle,
  toCodeclimate,
  toGithubAnnotations,
  toJunit,
} from "../src/index.js";

const baseDiagnostic = {
  schema_version: "0.3.0",
  code: "ACME_NOTICE",
  severity: "warning",
  message: "Notice",
  source: "acme",
};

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "precono-wave3-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("negotiateSchema compares major.minor numerically and ignores malformed versions", () => {
  assert.equal(negotiateSchema(["0.9.0", "0.10.0"], ["0.10.0", "0.9.0"]), "0.10");
  assert.equal(negotiateSchema(["2.1.0", "1.9.0"], ["1.9.0", "2.1.0"]), "2.1");
  assert.equal(negotiateSchema(["0.3.0", "bad", "0.3", "0.3.0.0"], ["0.3.7"]), "0.3");
  assert.equal(negotiateSchema(["1.0.0"], ["0.3.0"]), null);
  assert.equal(negotiateSchema([], ["0.3.0"]), null);
  assert.equal(negotiateSchema(["1.2.3"], []), null);
});

test("profileTrust checks unsigned, revoked, key, digest precedence", () => {
  const unsigned = { profile: "acme", source: "acme", schema_version: "0.3.0" };
  assert.equal(profileTrust(unsigned, {}, ["key-1"]), "unsigned");

  const signed = {
    profile: "acme",
    source: "acme",
    schema_version: "0.3.0",
    signature: { algorithm: "ed25519", keyid: "key-1", value: "c2ln" },
  };
  const digest = profileDigest(signed);
  assert.equal(profileTrust(signed, { "key-1": digest.toUpperCase() }, []), "trusted");
  assert.equal(profileTrust(signed, { "key-1": digest }, ["key-1"]), "revoked");
  assert.equal(profileTrust(signed, {}, ["key-9"]), "unknown_key");
  assert.equal(profileTrust(signed, { "key-1": "0".repeat(64) }, []), "digest_mismatch");

  const noKeyid = {
    profile: "acme",
    source: "acme",
    schema_version: "0.3.0",
    signature: { algorithm: "ed25519", value: "c2ln" },
  };
  assert.equal(profileTrust(noKeyid, {}, []), "unknown_key");
});

test("applyFixes uses Unicode scalar offsets, skips conflicts and preserves inputs", () => {
  const sources = { "a.txt": "a😀b", "b.txt": "keep" };
  const diagnostics = [
    {
      ...baseDiagnostic,
      severity: "error",
      code: "ACME_FIX",
      fix: {
        applicability: "safe",
        edits: [
          {
            location: {
              artifact: "a.txt",
              range: { start: { offset: 1 }, end: { offset: 2 } },
            },
            replacement: "X",
          },
          {
            location: {
              artifact: "a.txt",
              range: { start: { offset: 2 }, end: { offset: 3 } },
            },
            replacement: "Y",
          },
          {
            location: {
              artifact: "a.txt",
              range: { start: { offset: 1 }, end: { offset: 2 } },
            },
            replacement: "Z",
          },
        ],
      },
    },
    {
      ...baseDiagnostic,
      severity: "error",
      code: "ACME_UNSAFE",
      fix: {
        applicability: "unsafe",
        edits: [
          {
            location: {
              artifact: "a.txt",
              range: { start: { offset: 0 }, end: { offset: 1 } },
            },
            replacement: "Q",
          },
        ],
      },
    },
    {
      ...baseDiagnostic,
      severity: "error",
      code: "ACME_MANUAL",
      fix: {
        applicability: "manual",
        edits: [
          {
            location: {
              artifact: "a.txt",
              range: { start: { offset: 0 }, end: { offset: 1 } },
            },
            replacement: "M",
          },
        ],
      },
    },
  ];

  const result = applyFixes(sources, diagnostics);
  assert.equal(result.applied, 2);
  assert.equal(result.skipped, 3);
  assert.equal(result.sources["a.txt"], "aXY");
  assert.equal(result.sources["b.txt"], "keep");
  assert.deepEqual(sources, { "a.txt": "a😀b", "b.txt": "keep" });

  const unsafeResult = applyFixes(sources, diagnostics, true);
  assert.equal(unsafeResult.sources["a.txt"], "QXY");
  assert.equal(unsafeResult.applied, 3);
  assert.equal(unsafeResult.skipped, 2);
});

test("applyFixes skips line-only ranges, unknown artifacts and out-of-range offsets", () => {
  const diagnostics = [
    {
      ...baseDiagnostic,
      severity: "error",
      code: "ACME_FIX",
      fix: {
        applicability: "safe",
        edits: [
          {
            location: {
              artifact: "a.txt",
              range: { start: { line: 1 }, end: { line: 1 } },
            },
            replacement: "X",
          },
          {
            location: {
              artifact: "missing.txt",
              range: { start: { offset: 0 }, end: { offset: 1 } },
            },
            replacement: "X",
          },
          {
            location: {
              artifact: "a.txt",
              range: { start: { offset: 0 }, end: { offset: 99 } },
            },
            replacement: "X",
          },
          {
            location: {
              artifact: "a.txt",
              range: { start: { offset: 3 }, end: { offset: 1 } },
            },
            replacement: "X",
          },
        ],
      },
    },
  ];
  const result = applyFixes({ "a.txt": "abc" }, diagnostics);
  assert.equal(result.applied, 0);
  assert.equal(result.skipped, 4);
  assert.equal(result.sources["a.txt"], "abc");
});

test("toAgentContext normalizes CR/LF, renders optional lines and honors budgets", () => {
  const diagnostics = [
    {
      ...baseDiagnostic,
      severity: "info",
      code: "ACME_INFO",
      message: "one\rtwo\nthree",
      location: { artifact: "", range: { start: { offset: 4 }, end: { offset: 5 } } },
      fix: { applicability: "manual", edits: [], rationale: "" },
    },
    {
      ...baseDiagnostic,
      severity: "error",
      code: "ACME_ERR",
      message: "boom",
      location: { range: { start: { line: 3, column: 2 }, end: { line: 3, column: 4 } } },
    },
  ];
  const text = toAgentContext(diagnostics as any);
  assert.equal(
    text,
    "precono diagnostics: 2 of 2\n" +
      "- [info] ACME_INFO: one two three\n" +
      "  at <unknown>+4\n" +
      "  fix(manual)\n" +
      "- [error] ACME_ERR: boom\n" +
      "  at <unknown>:3:2\n",
  );

  // The header alone is 7 tokens ("precono diagnostics: 0 of 2\n" is 28 scalars).
  assert.equal(toAgentContext(diagnostics as any, 7), "precono diagnostics: 0 of 2\n");
  assert.equal(toAgentContext(diagnostics as any, 1000), text);
  const firstOnly = toAgentContext(diagnostics as any, 24);
  assert.ok(firstOnly.startsWith("precono diagnostics: 1 of 2\n"));
  assert.ok(!firstOnly.includes("ACME_ERR"));
});

test("migrate deep-copies and rewrites only Location objects", () => {
  const input = {
    schema_version: "0.1.0",
    code: "ACME_PARSE_ERROR",
    severity: "error",
    message: "Bad token",
    source: "acme",
    location: { document: "a.adoc", line: 4, column: 2 },
    metadata: { document: "keep", line: 9, schema_version: "0.1.0" },
  };
  const output = migrate(input) as any;
  assert.deepEqual(output.location, {
    artifact: "a.adoc",
    range: {
      start: { line: 4, column: 2 },
      end: { line: 4, column: 2 },
    },
  });
  assert.equal(output.schema_version, "0.3.0");
  assert.deepEqual(output.metadata, {
    document: "keep",
    line: 9,
    schema_version: "0.3.0",
  });
  assert.deepEqual(input.location, { document: "a.adoc", line: 4, column: 2 });
  assert.notEqual(output, input);

  const both = migrate({
    location: {
      artifact: "kept.adoc",
      document: "ignored.adoc",
      pointer: "/kept",
      element_id: "ignored-id",
      span: { start: 2, end: 5 },
      line: 9,
      column: 1,
    },
  }) as any;
  assert.deepEqual(both.location, {
    artifact: "kept.adoc",
    pointer: "/kept",
    range: { start: { offset: 2 }, end: { offset: 5 } },
  });

  const elementId = migrate({
    location: { document: "a.adoc", element_id: "clause-5" },
  }) as any;
  assert.deepEqual(elementId.location, {
    artifact: "a.adoc",
    pointer: "clause-5",
    pointer_scheme: "element-id",
  });

  const root = migrate({ document: "a.adoc", line: 7, "acme.flag": true }) as any;
  assert.deepEqual(root, {
    artifact: "a.adoc",
    range: {
      start: { line: 7 },
      end: { line: 7 },
    },
    "acme.flag": true,
  });

  const notLocation = migrate({ document: "a.adoc", unrelated: true }) as any;
  assert.deepEqual(notLocation, { document: "a.adoc", unrelated: true });
});

test("CI outputs escape values and match canonical Code Climate JSON", () => {
  const diagnostic = {
    schema_version: "0.3.0",
    severity: "error",
    code: "ACME_PCT",
    message: "<a & 'b'>",
    source: "acme",
    location: {
      artifact: "a,b:c.adoc",
      range: { start: { line: 2, column: 5 }, end: { line: 2, column: 6 } },
    },
  };

  assert.equal(
    toGithubAnnotations([diagnostic] as any),
    "::error file=a%2Cb%3Ac.adoc,line=2,col=5,title=ACME_PCT::<a & 'b'>\n",
  );
  const junit = toJunit([diagnostic] as any);
  assert.ok(junit.includes('classname="a,b:c.adoc" name="ACME_PCT"'));
  assert.ok(junit.includes('message="&lt;a &amp; &apos;b&apos;&gt;"'));
  assert.ok(junit.includes(">a,b:c.adoc:2:5</failure>"));
  const checkstyle = toCheckstyle([diagnostic] as any);
  assert.ok(checkstyle.includes('name="a,b:c.adoc"'));
  assert.ok(checkstyle.includes('line="2" column="5" severity="error"'));
  assert.ok(checkstyle.includes('message="&lt;a &amp; &apos;b&apos;&gt;"'));
  assert.ok(checkstyle.includes('source="precono.ACME_PCT" />'));

  const cc = toCodeclimate([diagnostic] as any);
  assert.ok(cc.endsWith("\n"));
  const issues = JSON.parse(cc);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].fingerprint, contentKey(diagnostic));
  assert.deepEqual(issues[0].location, {
    lines: { begin: 2, end: 2 },
    path: "a,b:c.adoc",
  });
  assert.equal(cc, `${canonicalJson(issues)}\n`);

  assert.equal(toGithubAnnotations([]), "");
  assert.equal(toCodeclimate([]), "[]\n");
  assert.equal(
    toJunit([]),
    '<testsuite name="precono" tests="0" failures="0" skipped="0">\n</testsuite>\n',
  );
  assert.equal(
    toCheckstyle([]),
    '<?xml version="1.0" encoding="utf-8"?>\n<checkstyle version="4.3">\n</checkstyle>\n',
  );
});

test("CLI fix prints canonical JSON and only rewrites with --in-place", () => {
  withTemp((dir) => {
    const artifact = path.join(dir, "a.txt");
    fs.writeFileSync(artifact, "hello world", "utf8");
    const other = path.join(dir, "b.txt");
    fs.writeFileSync(other, "untouched", "utf8");
    const diagnostics = path.join(dir, "diagnostics.json");
    fs.writeFileSync(
      diagnostics,
      JSON.stringify([
        {
          ...baseDiagnostic,
          severity: "error",
          code: "ACME_FIX",
          fix: {
            applicability: "safe",
            edits: [
              {
                location: {
                  artifact,
                  range: { start: { offset: 0 }, end: { offset: 5 } },
                },
                replacement: "hi",
              },
            ],
          },
        },
      ]),
      "utf8",
    );

    const dry = run(["fix", diagnostics, artifact, other]);
    assert.equal(dry.code, 0);
    assert.equal(dry.err, "");
    assert.deepEqual(JSON.parse(dry.out), {
      applied: 1,
      skipped: 0,
      sources: { [artifact]: "hi world", [other]: "untouched" },
    });
    assert.equal(dry.out, `${canonicalJson(JSON.parse(dry.out))}\n`);
    assert.equal(fs.readFileSync(artifact, "utf8"), "hello world");

    const inPlace = run(["fix", "--in-place", diagnostics, artifact, other]);
    assert.equal(inPlace.code, 0);
    assert.equal(fs.readFileSync(artifact, "utf8"), "hi world");
    assert.equal(fs.readFileSync(other, "utf8"), "untouched");
  });
});

test("CLI fix supports --unsafe and Diagnostics payloads", () => {
  withTemp((dir) => {
    const artifact = path.join(dir, "a.txt");
    fs.writeFileSync(artifact, "abc", "utf8");
    const diagnostics = path.join(dir, "diagnostics.json");
    fs.writeFileSync(
      diagnostics,
      JSON.stringify({
        schema_version: "0.3.0",
        diagnostics: [
          {
            ...baseDiagnostic,
            severity: "error",
            code: "ACME_UNSAFE",
            fix: {
              applicability: "unsafe",
              edits: [
                {
                  location: {
                    artifact,
                    range: { start: { offset: 0 }, end: { offset: 1 } },
                  },
                  replacement: "Z",
                },
              ],
            },
          },
        ],
      }),
      "utf8",
    );

    const skipped = run(["fix", diagnostics, artifact]);
    assert.equal(skipped.code, 0);
    assert.equal(JSON.parse(skipped.out).applied, 0);
    assert.equal(JSON.parse(skipped.out).skipped, 1);

    const applied = run(["fix", "--unsafe", diagnostics, artifact]);
    assert.equal(applied.code, 0);
    assert.equal(JSON.parse(applied.out).sources[artifact], "Zbc");
  });
});

test("CLI fix reports parse and usage errors with the documented exit codes", () => {
  withTemp((dir) => {
    const artifact = path.join(dir, "a.txt");
    fs.writeFileSync(artifact, "abc", "utf8");

    const broken = path.join(dir, "broken.json");
    fs.writeFileSync(broken, "{not json", "utf8");
    assert.equal(run(["fix", broken, artifact]).code, 1);

    const wrongShape = path.join(dir, "wrong.json");
    fs.writeFileSync(wrongShape, JSON.stringify({ hello: "world" }), "utf8");
    assert.equal(run(["fix", wrongShape, artifact]).code, 1);

    const invalidDiagnostic = path.join(dir, "invalid.json");
    fs.writeFileSync(
      invalidDiagnostic,
      JSON.stringify([{ ...baseDiagnostic, severity: "critical" }]),
      "utf8",
    );
    assert.equal(run(["fix", invalidDiagnostic, artifact]).code, 1);

    assert.equal(run(["fix"]).code, 2);
    assert.equal(run(["fix", wrongShape]).code, 2);
    assert.equal(run(["fix", "--bogus", wrongShape, artifact]).code, 2);
    const empty = path.join(dir, "empty.json");
    fs.writeFileSync(empty, "[]", "utf8");
    assert.equal(run(["fix", empty, path.join(dir, "missing.txt")]).code, 2);

    const help = run(["fix", "--help"]);
    assert.equal(help.code, 0);
    assert.ok(help.out.includes("Usage: precono fix"));
  });
});

test("CLI migrate prints canonical migrated JSON and handles errors", () => {
  withTemp((dir) => {
    const file = path.join(dir, "legacy.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        schema_version: "0.1.0",
        code: "ACME_PARSE_ERROR",
        severity: "error",
        message: "Bad token",
        source: "acme",
        location: { document: "a.adoc", line: 4, column: 2 },
      }),
      "utf8",
    );
    const result = run(["migrate", file]);
    assert.equal(result.code, 0);
    assert.equal(result.err, "");
    const parsed = JSON.parse(result.out);
    assert.equal(parsed.schema_version, "0.3.0");
    assert.deepEqual(parsed.location, {
      artifact: "a.adoc",
      range: {
        start: { line: 4, column: 2 },
        end: { line: 4, column: 2 },
      },
    });
    assert.equal(result.out, `${canonicalJson(parsed)}\n`);

    const broken = path.join(dir, "broken.json");
    fs.writeFileSync(broken, "{", "utf8");
    assert.equal(run(["migrate", broken]).code, 1);

    assert.equal(run(["migrate"]).code, 2);
    assert.equal(run(["migrate", file, file]).code, 2);
    assert.equal(run(["migrate", "--bogus", file]).code, 2);
    assert.equal(run(["migrate", path.join(dir, "missing.json")]).code, 2);

    const help = run(["migrate", "--help"]);
    assert.equal(help.code, 0);
    assert.ok(help.out.includes("Usage: precono migrate"));
  });
});

test("CLI help lists fix and migrate commands", () => {
  const result = run(["--help"]);
  assert.equal(result.code, 0);
  assert.ok(result.out.includes("  fix "));
  assert.ok(result.out.includes("  migrate "));
});
