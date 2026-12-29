/** A collection of Diagnostic messages exchanged as one payload. */

import {
  DIAGNOSTIC_KNOWN_KEYS,
  Diagnostic,
  diagnosticToJson,
  parseDiagnostic,
} from "./diagnostic.js";
import { decodeJsonl, encodeJsonl } from "./jsonl.js";
import { Provenance, parseProvenance, provenanceToJson } from "./provenance.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export const DIAGNOSTICS_KNOWN_KEYS = [
  "schema_version",
  "diagnostics",
  "provenance",
  "@context",
  "@type",
  "@id",
  "unmapped",
];

export interface Diagnostics {
  schema_version: string;
  diagnostics: Diagnostic[];
  provenance?: Provenance;
  jsonld_context?: unknown;
  jsonld_type?: unknown;
  jsonld_id?: string;
  unmapped: Record<string, unknown>;
}

export function parseDiagnostics(value: unknown): Diagnostics {
  const errors = validate("diagnostics", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;

  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!DIAGNOSTICS_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!DIAGNOSTICS_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }

  const diagnostics: Diagnostics = {
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
    diagnostics: (object.diagnostics as unknown[]).map(parseDiagnostic),
    unmapped,
  };
  if ("provenance" in object) diagnostics.provenance = parseProvenance(object.provenance);
  if ("@context" in object) diagnostics.jsonld_context = object["@context"];
  if ("@type" in object) diagnostics.jsonld_type = object["@type"];
  if ("@id" in object) diagnostics.jsonld_id = object["@id"] as string;
  return diagnostics;
}

export function diagnosticsToJson(diagnostics: Diagnostics): Record<string, unknown> {
  const out: Record<string, unknown> = {
    schema_version: diagnostics.schema_version,
    diagnostics: diagnostics.diagnostics.map(diagnosticToJson),
  };
  if (diagnostics.provenance !== undefined) out.provenance = provenanceToJson(diagnostics.provenance);
  if (diagnostics.jsonld_context !== undefined) out["@context"] = diagnostics.jsonld_context;
  if (diagnostics.jsonld_type !== undefined) out["@type"] = diagnostics.jsonld_type;
  if (diagnostics.jsonld_id !== undefined) out["@id"] = diagnostics.jsonld_id;
  for (const [key, value] of Object.entries(diagnostics.unmapped)) {
    if (!DIAGNOSTICS_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

export { DIAGNOSTIC_KNOWN_KEYS };

/** A Diagnostic model or its plain JSON object form. */
export type DiagnosticInput = Diagnostic | Record<string, unknown>;

/** Anything `diagnosticsToJsonl` accepts: a Diagnostics collection, a single
 * Diagnostic (or plain JSON object), or an array of them. */
export type DiagnosticsInput = Diagnostics | DiagnosticInput | DiagnosticInput[];

function isDiagnostics(value: DiagnosticsInput): value is Diagnostics {
  return (
    isPlainObject(value) &&
    Array.isArray(value.diagnostics) &&
    Object.keys(value).every((key) => DIAGNOSTICS_KNOWN_KEYS.includes(key))
  );
}

/**
 * Serialize a Diagnostics collection, a single Diagnostic (or plain JSON
 * object), or an array of Diagnostics (or plain JSON objects) as
 * newline-delimited JSON: one canonical (RFC 8785) diagnostic per LF-terminated
 * line.
 */
export function diagnosticsToJsonl(value: DiagnosticsInput): string {
  const diagnostics = isDiagnostics(value)
    ? value.diagnostics
    : Array.isArray(value)
      ? value
      : [value];
  return encodeJsonl(
    diagnostics.map((diagnostic) => diagnosticToJson(parseDiagnostic(diagnostic))),
  );
}

/**
 * Parse newline-delimited diagnostics. Blank lines are ignored; each line is
 * parsed with the normal Diagnostic parse semantics (schema_version default,
 * unmapped capture, validation).
 */
export function parseDiagnosticsJsonl(jsonl: string): Diagnostic[] {
  return decodeJsonl(jsonl, (line) => parseDiagnostic(JSON.parse(line)));
}
