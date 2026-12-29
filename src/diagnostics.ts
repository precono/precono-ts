/** A collection of Diagnostic messages exchanged as one payload. */

import {
  DIAGNOSTIC_KNOWN_KEYS,
  Diagnostic,
  diagnosticToJson,
  parseDiagnostic,
} from "./diagnostic.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export const DIAGNOSTICS_KNOWN_KEYS = ["schema_version", "diagnostics", "unmapped"];

export interface Diagnostics {
  schema_version: string;
  diagnostics: Diagnostic[];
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

  return {
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
    diagnostics: (object.diagnostics as unknown[]).map(parseDiagnostic),
    unmapped,
  };
}

export function diagnosticsToJson(diagnostics: Diagnostics): Record<string, unknown> {
  const out: Record<string, unknown> = {
    schema_version: diagnostics.schema_version,
    diagnostics: diagnostics.diagnostics.map(diagnosticToJson),
  };
  for (const [key, value] of Object.entries(diagnostics.unmapped)) {
    if (!DIAGNOSTICS_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

export { DIAGNOSTIC_KNOWN_KEYS };
