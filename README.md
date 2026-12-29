# Precono TypeScript runtime

TypeScript runtime for **Precono** — the shared core data model for harmonized
diagnostics and logging channels across the Metanorma stack.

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
  code: "RELATON_PARSE_ERROR",
  severity: "error",
  message: "Unexpected token at line 1",
  source: "relaton",
});

diagnostic.schema_version; // SCHEMA_VERSION === "0.1.0"
diagnosticToJson(diagnostic); // includes schema_version

validate("diagnostic", {
  code: "RELATON_PARSE_ERROR",
  severity: "critical",
  message: "m",
  source: "relaton",
});
// [{ pointer: "/severity", keyword: "enum" }]
```

Models: `Diagnostic`, `Location`, `Span`, `RelatedDiagnostic`, `Channel`,
`LogEvent`, `Diagnostics` (interfaces with `parse*` / `*ToJson` functions).
Unknown top-level fields are preserved in `unmapped` and written back at the
top level on serialization.

Validation API: `validate(target, value)`, `validateProfile(profile)`,
`validateWithRegistry(target, value, profiles)`, `Registry`. Shared enum
vocabularies: `SEVERITIES`, `LEVELS`, `STATUSES` (kept in sync with
`schema/enums.json` by the conformance test).

## Tests

```sh
git submodule update --init
npm install
npm test
```

## License

MIT
