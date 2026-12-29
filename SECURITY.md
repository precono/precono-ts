# Security Policy

## Supported versions

The latest released Precono TypeScript runtime (0.1.x) and the current `main`
branch are supported with security fixes.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub private vulnerability
reporting:

https://github.com/precono/precono-ts/security/advisories/new

Do not open a public issue for security problems. Reports are acknowledged as
soon as possible.

## Scope

The Precono TypeScript runtime covers:

- JSON / JSONL parsing and model deserialization (`Diagnostic`, `Location`,
  `Channel`, `LogEvent`, `Diagnostics`, `StreamEnvelope`),
- schema-driven validation and profile / registry validation,
- canonical JSON, content keys, policy evaluation, projections and stream
  helpers,
- the Node and browser entry points and the `precono` command-line interface.

## Threat model

- Messages, profiles, registries, policies and streams are untrusted JSON data.
  Validation and parsing never execute code and never make network requests.
- The runtime has no runtime dependencies and performs no dynamic code loading.
  The browser entry embeds the schema data and uses no Node built-ins.
- Reports showing unexpected exceptions, hangs or unbounded resource
  consumption on crafted input are in scope.
- The library is a pure data model and validator: it does not perform
  authentication, authorization or network transport.
