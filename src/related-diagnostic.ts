/** A diagnostic related to another diagnostic. */

import { Location, locationToJson, parseLocation } from "./location.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";

const KNOWN_KEYS = ["code", "message", "location", "unmapped"];

export interface RelatedDiagnostic {
  code: string;
  message?: string;
  location?: Location;
  unmapped: Record<string, unknown>;
}

export function parseRelatedDiagnostic(value: unknown): RelatedDiagnostic {
  const probe = {
    code: "PRECONO_RELATED_CHECK",
    severity: "error",
    message: "related diagnostic validation probe",
    source: "precono",
    related: [value],
  };
  const errors = validate("diagnostic", probe).map((error) => ({
    ...error,
    pointer: error.pointer.startsWith("/related/0")
      ? error.pointer.slice("/related/0".length)
      : error.pointer,
  }));
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;
  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }
  const related: RelatedDiagnostic = {
    code: object.code as string,
    unmapped,
  };
  if ("message" in object) related.message = object.message as string;
  if ("location" in object) related.location = parseLocation(object.location);
  return related;
}

export function relatedDiagnosticToJson(item: RelatedDiagnostic): Record<string, unknown> {
  const out: Record<string, unknown> = { code: item.code };
  if (item.message !== undefined) out.message = item.message;
  if (item.location !== undefined) out.location = locationToJson(item.location);
  for (const [key, value] of Object.entries(item.unmapped)) {
    if (!KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
