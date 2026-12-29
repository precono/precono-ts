/** The Diagnostic message: an error, warning, info or hint emitted as API data. */

import type { Classification, Severity, Status } from "./enums.js";
import { Fix, fixToJson, parseFix } from "./fix.js";
import { Location, locationToJson, parseLocation } from "./location.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import {
  RelatedDiagnostic,
  parseRelatedDiagnostic,
  relatedDiagnosticToJson,
} from "./related-diagnostic.js";
import { isPlainObject, validate } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export const DIAGNOSTIC_KNOWN_KEYS = [
  "schema_version",
  "code",
  "severity",
  "message",
  "source",
  "status",
  "classification",
  "location",
  "notes",
  "related",
  "correlation_id",
  "metadata",
  "fix",
  "@context",
  "@type",
  "@id",
  "unmapped",
];

export interface Diagnostic {
  schema_version: string;
  code: string;
  severity: Severity;
  message: string;
  source: string;
  status?: Status;
  classification?: Classification;
  location?: Location;
  notes?: string[];
  related?: RelatedDiagnostic[];
  correlation_id?: string;
  metadata?: Record<string, unknown>;
  fix?: Fix;
  jsonld_context?: unknown;
  jsonld_type?: unknown;
  jsonld_id?: string;
  unmapped: Record<string, unknown>;
}

export function parseDiagnostic(value: unknown): Diagnostic {
  const errors = validate("diagnostic", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;

  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!DIAGNOSTIC_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!DIAGNOSTIC_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }

  const diagnostic: Diagnostic = {
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
    code: object.code as string,
    severity: object.severity as Severity,
    message: object.message as string,
    source: object.source as string,
    unmapped,
  };
  if ("status" in object) diagnostic.status = object.status as Status;
  if ("classification" in object) diagnostic.classification = object.classification as Classification;
  if ("location" in object) diagnostic.location = parseLocation(object.location);
  if ("notes" in object) diagnostic.notes = [...(object.notes as string[])];
  if ("related" in object) {
    diagnostic.related = (object.related as unknown[]).map(parseRelatedDiagnostic);
  }
  if ("correlation_id" in object) diagnostic.correlation_id = object.correlation_id as string;
  if ("metadata" in object) {
    diagnostic.metadata = { ...(object.metadata as Record<string, unknown>) };
  }
  if ("fix" in object) diagnostic.fix = parseFix(object.fix);
  if ("@context" in object) diagnostic.jsonld_context = object["@context"];
  if ("@type" in object) diagnostic.jsonld_type = object["@type"];
  if ("@id" in object) diagnostic.jsonld_id = object["@id"] as string;
  return diagnostic;
}

export function diagnosticToJson(diagnostic: Diagnostic): Record<string, unknown> {
  const out: Record<string, unknown> = {
    schema_version: diagnostic.schema_version,
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    source: diagnostic.source,
  };
  if (diagnostic.status !== undefined) out.status = diagnostic.status;
  if (diagnostic.classification !== undefined) out.classification = diagnostic.classification;
  if (diagnostic.location !== undefined) out.location = locationToJson(diagnostic.location);
  if (diagnostic.notes !== undefined) out.notes = [...diagnostic.notes];
  if (diagnostic.related !== undefined) {
    out.related = diagnostic.related.map(relatedDiagnosticToJson);
  }
  if (diagnostic.correlation_id !== undefined) out.correlation_id = diagnostic.correlation_id;
  if (diagnostic.metadata !== undefined) out.metadata = { ...diagnostic.metadata };
  if (diagnostic.fix !== undefined) out.fix = fixToJson(diagnostic.fix);
  if (diagnostic.jsonld_context !== undefined) out["@context"] = diagnostic.jsonld_context;
  if (diagnostic.jsonld_type !== undefined) out["@type"] = diagnostic.jsonld_type;
  if (diagnostic.jsonld_id !== undefined) out["@id"] = diagnostic.jsonld_id;
  for (const [key, value] of Object.entries(diagnostic.unmapped)) {
    if (!DIAGNOSTIC_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
