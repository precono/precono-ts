# Precono TypeScript runtime

TypeScript runtime for **Precono** — the shared core data model for harmonized
diagnostics and logging channels in multi-library toolchains.

Schema validation, profile lint/registry checks and RFC 8785 canonical JSON run
in the Rust `precono-rs` core compiled to WebAssembly and embedded in the
package. The JavaScript runtime uses only Node built-ins (`node:fs`,
`node:path`, `node:url`, `node:crypto`) with no runtime dependencies.

The TypeScript runtime claims the `core` conformance class.

## Layout

| Path | Purpose |
|---|---|
| `src/` | Typed models, schema loader, validation engine (Rust core via WebAssembly), registry, policy, projections, stream helpers and CLI. |
| `wasm/` | Rust crate compiling the `precono-rs` core to `wasm32-unknown-unknown`. |
| `precono-schema/` | Submodule: `precono/precono-schema` (JSON Schema, enums, dictionary, profiles). |
| `testsuite/` | Submodule: `precono/precono-testsuite` (shared conformance vectors). |
| `test/` | `node --test` suite running the shared vectors plus model/API/CLI tests. |

## Usage

```ts
import {
  SCHEMA_VERSION,
  parseDiagnostic,
  diagnosticToJson,
  validate,
} from "precono";

const diagnostic = parseDiagnostic({
  code: "ACME_PARSE_ERROR",
  severity: "error",
  message: "Unexpected token at line 1",
  source: "acme",
});

diagnostic.schema_version; // SCHEMA_VERSION === "0.3.0"
diagnosticToJson(diagnostic); // includes schema_version

validate("diagnostic", {
  code: "ACME_PARSE_ERROR",
  severity: "critical",
  message: "m",
  source: "acme",
});
// [{ pointer: "/severity", keyword: "enum" }]
```

Models: `Diagnostic` (with `classification` and `fix`), `Fix`/`FixEdit`,
`Location` (`Position`, `Range`), `RelatedDiagnostic`, `Channel`, `LogEvent`,
`Diagnostics` (with `provenance`), `Provenance`, `StreamEnvelope` (interfaces
with `parse*` / `*ToJson` functions). Unknown top-level fields are preserved in
`unmapped` and written back at the top level on serialization. Unknown fields
inside `fix` or `provenance` stay inside that attribute.

Validation API: `validate(target, value)` (targets: `diagnostic`, `location`,
`channel`, `log_event`, `diagnostics`, `provenance`, `stream_envelope`,
`policy`, `profile`), `validateProfile(profile)`,
`validateWithRegistry(target, value, profiles, { strict })`, `Registry`.
Shared enum vocabularies: `SEVERITIES`, `LEVELS`, `STATUSES`,
`CLASSIFICATIONS`, `APPLICABILITIES` (kept in sync with `schema/enums.json` by
the conformance test).

`validate("stream_envelope", value)` validates the envelope and then the
wrapped `message` against the message target detected from its fields
(`diagnostic`, `log_event`, `diagnostics` or `channel`); errors inside the
message are reported at `/message/<pointer>`.

## Profiles and registry

`validateWithRegistry(target, value, profiles, options)` and
`Registry.validate(target, value, options)` accept `{ strict: true }` for
strict code-lifecycle checks (`unknown_code`, `deprecated_code`). Non-strict
behavior validates source ownership, code namespace, metadata and Location
extension declarations.

```ts
import { Registry, describeProfile, profileDigest } from "precono";

const registry = new Registry([profile]);
registry.sources();
registry.codes();
registry.extensions();
registry.channels();
registry.resolveCode("ACME_LEGACY_PARSE_ERROR"); // "ACME_PARSE_ERROR" | null
registry.describeProfile(profile); // { profile, profile_version, source, schema_version, codes, channels, extensions, code_prefixes }
describeProfile(profile);
profileDigest(profile); // SHA-256 hex of canonical JSON without `signature`
```

## Policy

```ts
import {
  parseFilter,
  parseRouting,
  parsePolicy,
  evaluatePolicy,
  applyPolicy,
} from "precono";

const policy = parsePolicy(policyJson); // schema + filter/routing grammar
evaluatePolicy(policy, message, "2026-12-29T00:00:00Z");
// { emit, sinks, severity, reason }
applyPolicy(policy, messages, now); // budget.max applied in order
```

Selectors match candidate names (Diagnostic: `[code, source]`; LogEvent:
`[channel, first channel segment]`; Channel: `[name, source]`); the most
specific selector wins and ties go to the last occurrence. Filter, escalation
(before filter), suppression (expiry compared as instants) and deterministic
sampling over the RFC 8785 canonical message are evaluated in that order.

## Derived computations

```ts
import {
  contentKey,
  filterByArtifacts,
  Baseline,
  escalateMultiplicity,
  attestation,
} from "precono";

contentKey(diagnostic, inputDigest?); // SHA-256 hex of canonical {code, input_digest?, location?}
filterByArtifacts(diagnostics, ["file:///work/a.adoc"]);
const baseline = Baseline.fromJson(text); // or Baseline.fromObject
baseline.diff(diagnostics, inputDigest?); // { new, resolved, unchanged, counts }
baseline.update(diagnostics, inputDigest?); // new Baseline
baseline.toJson();
escalateMultiplicity(diagnostics, inputDigest?);
attestation(diagnosticsPayload, { name: "acme", version: "1.2.3" }, inputDigest);
```

## Projections

```ts
import { toSarif, fromSarif, toLsp, toLspCodeActions, toOtlp } from "precono";

toSarif(diagnosticsPayload); // SARIF 2.1.0 log
fromSarif(sarifLog); // { schema_version: "0.3.0", diagnostics }
toLsp(diagnosticsPayload, documents?); // LSP 3.17 Diagnostic[]
toLspCodeActions(diagnosticsPayload, documents?); // LSP quick-fix CodeAction[]
toOtlp(diagnosticsPayload); // OTLP JSON logs
```

## Federation, fixes, agent context, migration and CI outputs

```ts
import {
  negotiateSchema,
  profileTrust,
  applyFixes,
  toAgentContext,
  migrate,
  toGithubAnnotations,
  toJunit,
  toCheckstyle,
  toCodeclimate,
} from "precono";

negotiateSchema(["0.2.0", "0.3.0"], ["0.3.0", "0.4.0"]); // "0.3"
profileTrust(profile, trustedKeys, revokedKeyids);
// "unsigned" | "revoked" | "unknown_key" | "digest_mismatch" | "trusted"
applyFixes({ "a.txt": "hello world" }, diagnostics); // { sources, applied, skipped }
applyFixes(sources, diagnostics, true); // also apply "unsafe" edits
toAgentContext(diagnostics, 512); // deterministic text, truncated to a token budget
migrate(document); // 0.1/0.2 -> 0.3.0
toGithubAnnotations(diagnostics); // GitHub Actions ::error/::warning/::notice lines
toJunit(diagnostics); // JUnit XML testsuite
toCheckstyle(diagnostics); // Checkstyle 4.3 XML
toCodeclimate(diagnostics); // Code Climate issues JSON
```

`negotiateSchema` picks the highest common `<major>.<minor>` compared
numerically. `profileTrust` checks the profile `signature` key id against
revoked key ids and the `profileDigest` hex pinned in `trustedKeys`
(case-insensitive). `applyFixes` accepts a Diagnostics payload or an array of
diagnostics, applies only `safe` edits (plus `unsafe` when the flag is set)
whose `location.range` is an offset range inside a known artifact, skips
overlapping edits, and counts offsets in Unicode scalar values. `migrate`
deep-copies and rewrites legacy Location fields (`document`, `element_id`,
`line`/`column`, `span`) inside any `location` member and at a root location
object, without rewriting keys of other objects. The CI outputs iterate
diagnostics in input order with LF line endings; Code Climate output is RFC
8785 canonical JSON (fingerprints are `contentKey(diagnostic)`).

## Classification and redaction

```ts
import {
  CLASSIFICATIONS,
  mostRestrictiveClassification,
  resolveMessageClassification,
  redactDiagnostic,
  redactLogEvent,
  redactChannel,
  redactMessage,
  restrictSinks,
  sinkAllowsClassification,
} from "precono";

mostRestrictiveClassification("public", "private"); // "private"
resolveMessageClassification(diagnostic, profiles); // most restrictive label in scope
redactDiagnostic(diagnostic, "internal"); // values above max become "[redacted]"
restrictSinks(sinks, "internal", { otlp: "internal" }, "public");
```

Labels are ordered `public < internal < private < secret`; the most restrictive
label in scope wins. Redaction replaces `message`, `notes`, `metadata` values,
location `context`, related messages and fix `rationale` with `"[redacted]"`
while keeping coordinates and the classification label. Sink restriction maps
a sink URI or scheme to its highest permitted classification (unlisted sinks
fall back to the `defaultMax`, default `"public"`).

## JSONL streams

Diagnostics and log events can be streamed as newline-delimited JSON: one
canonical (RFC 8785) JSON object per line, each line terminated by LF.

```ts
import {
  diagnosticsToJsonl,
  parseDiagnosticsJsonl,
  logEventToJsonl,
  parseLogEventJsonl,
  encodeStream,
  decodeStream,
  sinkFromEnv,
  correlationIdFromEnv,
} from "precono";

const stream = diagnosticsToJsonl([diagnostic]); // Diagnostics, Diagnostic[], single, or JSON objects
const diagnostics = parseDiagnosticsJsonl(stream); // Diagnostic[]

const events = logEventToJsonl([event]); // LogEvent[], a single event, or JSON objects
const logEvents = parseLogEventJsonl(events); // LogEvent[]

const jsonl = encodeStream([diagnostic], {
  timestamp: "2026-12-29T02:00:00Z",
  correlation_id: "corr-1",
  process: { pid: 42, runtime: "node" },
  start_seq: 0,
});
const envelopes = decodeStream(jsonl);
sinkFromEnv(process.env); // PRECONO_ENDPOINT > PRECONO_SINK > "jsonl://stdout"
correlationIdFromEnv(process.env); // PRECONO_CORRELATION_ID or TRACEPARENT trace-id or null
```

`diagnosticsToJsonl` accepts a `Diagnostics` collection, an array of
`Diagnostic` (or plain JSON objects), or a single diagnostic;
`logEventToJsonl` accepts an array of `LogEvent` (or plain JSON objects) or a
single event. `parseDiagnosticsJsonl` / `parseLogEventJsonl` ignore blank lines
and parse each line with the normal model parse semantics: `schema_version`
defaults to the current version, unknown top-level fields are captured in
`unmapped`, and invalid lines throw `PreconoValidationError` (malformed JSON
throws `SyntaxError`).

`encodeStream` emits canonical JSONL stream envelopes with `schema_version`
`"0.3.0"`, sequential `seq`, timestamp, optional `correlation_id`/`process` and
the serialized message. `decodeStream` ignores blank lines, validates and
parses each envelope and returns the serialized envelopes with defaults
materialized.

## Browser / edge entry

`precono/browser` exposes the same core API (validation, canonical JSON,
derived computations, policy evaluation, projections, federation, fix applier,
agent context, migration, CI-native outputs and stream helpers) with
the 0.3.0 schema documents embedded at build time and no Node built-ins in the
module graph — no `node:fs`, `node:path`, `node:url` or `node:crypto` (hashing
uses Web Crypto when available and a pure TypeScript SHA-256 fallback).

```ts
import { validate, canonicalJson, contentKey } from "precono/browser";
```

`src/schema-data.generated.ts` is generated from `precono-schema` by
`npm run embed-schema`; `npm test` verifies it is up to date.

## CLI

The package ships a `precono` binary (`dist/cli.js`, `bin.precono`):

```sh
precono validate [--profile FILE]... [--registry FILE]... [--strict] FILE...
precono canonicalize FILE
precono collect --merge [--profile FILE]... [--registry FILE]... [--strict] [--output FILE] FILE...
precono fix [--unsafe] [--in-place] DIAGNOSTICS_FILE ARTIFACT_FILE...
precono migrate FILE
precono schema [NAME]
precono version
```

- `validate` detects the document type from its fields, in order: a `message`
  object (envelope) is a `StreamEnvelope`; otherwise `diagnostics` is a
  `Diagnostics` payload, `severity`/`code` a `Diagnostic`, `channel`/`timestamp`
  a `LogEvent`, `name` or `level`+`source` a `Channel`, `tool`/`input_digest` a
  `Provenance`, and any policy key a `Policy`. It runs schema validation and,
  with `--profile`/`--registry`,
  registry validation (plus strict code-lifecycle checks with `--strict`).
  `--profile`/`--registry` files may hold a profile fragment, an array of
  fragments or a `{"profiles": ...}` registry.
- `canonicalize` prints the RFC 8785 (JCS) canonical JSON of a file.
- `collect --merge` reads JSON and JSONL inputs (bare messages, Diagnostics
  payloads and stream envelopes), takes every Diagnostic in input order and
  writes one Diagnostics payload (stdout or `--output FILE`).
- `fix` reads a Diagnostics payload or JSON array of diagnostics, applies its
  fix edits to the UTF-8 artifact files (keyed by the path as given on the
  command line) and prints the canonical JSON `{sources, applied, skipped}`
  plus a newline. `--unsafe` also applies edits with applicability `unsafe`;
  `--in-place` rewrites each changed artifact file.
- `migrate FILE` migrates a Precono 0.1/0.2 document to schema 0.3.0 and
  prints its canonical JSON plus a newline.
- `schema` lists the schema target names; `schema NAME` prints one embedded
  schema, enum, dictionary or manifest document (exit 2 on an unknown name).
- `version` / `--version` prints the runtime version.

Profile files are linted for namespace ownership when loaded. Violations are
printed as `FILE: /pointer [keyword]` on stdout. Exit codes: `0` ok, `1`
validation/parse error, `2` usage/IO error.

## Tests

Building and testing from source requires a Rust toolchain with the
`wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`);
`npm run build` (run by `npm test`) rebuilds `src/core-wasm.generated.ts` from
`wasm/` before compiling TypeScript.

```sh
git submodule update --init
npm install
npm test
```

The conformance test runs every vector file in the `testsuite/` submodule:
valid, invalid, roundtrip, unmapped, enums, profiles (including strict registry
cases), JSON-LD, canonical JSON, projections, derived computations, policy,
stream helpers, federation, fix applier, agent context, schema migration and
CI-native outputs.

## Packaging and distribution

```sh
npm pack          # builds dist/ and packs precono-<version>.tgz
```

The tarball contains the compiled JavaScript and type declarations (`dist/`,
including `dist/cli.js` and the base64-embedded WebAssembly Rust core in
`dist/core-wasm.generated.js`) plus the JSON Schema contract
(`precono-schema/schema/`), which the runtime locates relative to the installed
package, so an installed package is self-contained with no runtime
dependencies. Schema validation, profile lint/registry checks and RFC 8785
canonical JSON run in the Rust `precono-rs` core compiled to WebAssembly and
loaded synchronously in both the Node and browser entries; non-JSON values
fall back to the TypeScript implementation.

Building from source requires a Rust toolchain with the
`wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`);
`npm run build:wasm` rebuilds `src/core-wasm.generated.ts` from `wasm/` before
`tsc`.

CI builds and tests the package, packs the tarball, verifies that `dist/` and
`precono-schema/schema/` are present, installs the tarball in a clean directory
and smoke-tests it, then uploads the tarball as the `precono-npm-package`
artifact. The Release workflow (`.github/workflows/release.yml`) runs
`npm publish --provenance --access public` using npm Trusted Publishing (OIDC,
`id-token: write`), and attaches the packed npm tarball, a deterministic
CycloneDX 1.5 `sbom.json` and `SHA256SUMS` to the GitHub release with
build-provenance attestations; the publish step is idempotent for
re-dispatching an already-published version. The repository must be registered
as a trusted publisher
for the `precono` package on npmjs.com (workflow `release.yml`, environment
`release`). If Trusted Publishing is not available, set an `NPM_TOKEN` secret
and pass it as `NODE_AUTH_TOKEN` to the publish step instead.

## License

MIT

## Schema 0.3.0

- Enums: `classification` (`public`, `internal`, `private`, `secret`) and
  `applicability` (`safe`, `unsafe`, `manual`).
- `Diagnostic.classification`, `Channel.classification`,
  `LogEvent.classification` and `Diagnostics.provenance` are first-class
  attributes; `Diagnostic.fix` carries machine-applicable edits.
- New targets: `provenance`, `stream_envelope` (with message dispatch) and
  `policy`; `maximum` is a supported JSON Schema keyword.
- Profiles gain code lifecycle (`deprecated`, `replacement`, `aliases`),
  classification labels and a detached `signature` over `profileDigest`.
- Derived computations, policy evaluation, SARIF/LSP/OTLP projections, stream
  envelopes and the CLI are described above.

## Schema 0.2

- `Location` is an abstract, platform-neutral locator: `artifact` (RFC 3986 URI
  reference), `range` of `Position`s (`offset` 0-based Unicode scalar values;
  `line`/`column` 1-based), `pointer` and `pointer_scheme`, `symbol`, `context`,
  plus namespaced extension attributes preserved in `Location.unmapped`.
- JSON-LD keywords `@context`, `@type`, `@id` are accepted as first-class
  fields (`jsonld_context`, `jsonld_type`, `jsonld_id`).
- `canonicalJson(value)` implements RFC 8785 (JCS).
