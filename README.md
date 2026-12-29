# Precono TypeScript runtime

TypeScript runtime for **Precono** — the shared core data model for harmonized
diagnostics and logging channels in multi-library toolchains.

Stdlib only: `node:fs`, `node:path`, `node:url` (no runtime dependencies).

## Layout

| Path | Purpose |
|---|---|
| `src/` | Typed models, schema loader, validation engine, registry. |
| `precono-schema/` | Submodule: `precono/precono-schema` (JSON Schema, enums, dictionary, profiles). |
| `testsuite/` | Submodule: `precono/precono-testsuite` (shared conformance vectors). |
| `test/` | `node --test` suite running the shared vectors plus model tests. |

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

diagnostic.schema_version; // SCHEMA_VERSION === "0.2.0"
diagnosticToJson(diagnostic); // includes schema_version

validate("diagnostic", {
  code: "ACME_PARSE_ERROR",
  severity: "critical",
  message: "m",
  source: "acme",
});
// [{ pointer: "/severity", keyword: "enum" }]
```

Models: `Diagnostic`, `Location` (`Position`, `Range`), `RelatedDiagnostic`, `Channel`,
`LogEvent`, `Diagnostics` (interfaces with `parse*` / `*ToJson` functions).
Unknown top-level fields are preserved in `unmapped` and written back at the
top level on serialization.

Validation API: `validate(target, value)`, `validateProfile(profile)`,
`validateWithRegistry(target, value, profiles)`, `Registry`. Shared enum
vocabularies: `SEVERITIES`, `LEVELS`, `STATUSES` (kept in sync with
`schema/enums.json` by the conformance test).

## JSONL streams

Diagnostics and log events can be streamed as newline-delimited JSON: one
canonical (RFC 8785) JSON object per line, each line terminated by LF.

```ts
import {
  diagnosticsToJsonl,
  parseDiagnosticsJsonl,
  logEventToJsonl,
  parseLogEventJsonl,
} from "precono";

const stream = diagnosticsToJsonl([diagnostic]); // Diagnostics, Diagnostic[], single, or JSON objects
const diagnostics = parseDiagnosticsJsonl(stream); // Diagnostic[]

const events = logEventToJsonl([event]); // LogEvent[], a single event, or JSON objects
const logEvents = parseLogEventJsonl(events); // LogEvent[]
```

`diagnosticsToJsonl` accepts a `Diagnostics` collection, an array of
`Diagnostic` (or plain JSON objects), or a single diagnostic;
`logEventToJsonl` accepts an array of `LogEvent` (or plain JSON objects) or a
single event. `parseDiagnosticsJsonl` / `parseLogEventJsonl` ignore blank lines
and parse each line with the normal model parse semantics: `schema_version`
defaults to the current version, unknown top-level fields are captured in
`unmapped`, and invalid lines throw `PreconoValidationError` (malformed JSON
throws `SyntaxError`).

## Tests

```sh
git submodule update --init
npm install
npm test
```

## Packaging and distribution

```sh
npm pack          # builds dist/ and packs precono-<version>.tgz
```

The tarball contains the compiled JavaScript and type declarations (`dist/`)
plus the JSON Schema contract (`precono-schema/schema/`), which the runtime
locates relative to the installed package, so an installed package is
self-contained with no runtime dependencies.

CI builds and tests the package, packs the tarball, verifies that `dist/` and
`precono-schema/schema/` are present, installs the tarball in a clean directory
and smoke-tests it, then uploads the tarball as the `precono-npm-package`
artifact. The Release workflow (`.github/workflows/release.yml`) runs
`npm publish --provenance --access public` using npm Trusted Publishing (OIDC,
`id-token: write`); the repository must be registered as a trusted publisher
for the `precono` package on npmjs.com (workflow `release.yml`, environment
`release`). If Trusted Publishing is not available, set an `NPM_TOKEN` secret
and pass it as `NODE_AUTH_TOKEN` to the publish step instead.

## License

MIT


## Schema 0.2

- `Location` is an abstract, platform-neutral locator: `artifact` (RFC 3986 URI
  reference), `range` of `Position`s (`offset` 0-based Unicode scalar values;
  `line`/`column` 1-based), `pointer` and `pointer_scheme`, `symbol`, `context`,
  plus namespaced extension attributes preserved in `Location.unmapped`.
- JSON-LD keywords `@context`, `@type`, `@id` are accepted as first-class
  fields (`jsonld_context`, `jsonld_type`, `jsonld_id`).
- `canonicalJson(value)` implements RFC 8785 (JCS).
