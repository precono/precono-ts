/** An abstract, platform-neutral locator for a diagnostic or event. */

import { PreconoValidationError } from "./precono-validation-error.js";
import { Range, parseRange, rangeToJson } from "./range.js";
import { validate } from "./validation.js";

export const LOCATION_KNOWN_KEYS = [
  "artifact",
  "range",
  "pointer",
  "pointer_scheme",
  "symbol",
  "context",
  "@context",
  "@type",
  "@id",
  "unmapped",
];

export interface Location {
  artifact?: string;
  range?: Range;
  pointer?: string;
  pointer_scheme?: string;
  symbol?: string;
  context?: string;
  jsonld_context?: unknown;
  jsonld_type?: unknown;
  jsonld_id?: string;
  unmapped: Record<string, unknown>;
}

export function parseLocation(value: unknown): Location {
  const errors = validate("location", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;
  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!LOCATION_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainRecord(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!LOCATION_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }
  const location: Location = { unmapped };
  if ("artifact" in object) location.artifact = object.artifact as string;
  if ("range" in object) location.range = parseRange(object.range);
  if ("pointer" in object) location.pointer = object.pointer as string;
  if ("pointer_scheme" in object) location.pointer_scheme = object.pointer_scheme as string;
  if ("symbol" in object) location.symbol = object.symbol as string;
  if ("context" in object) location.context = object.context as string;
  if ("@context" in object) location.jsonld_context = object["@context"];
  if ("@type" in object) location.jsonld_type = object["@type"];
  if ("@id" in object) location.jsonld_id = object["@id"] as string;
  return location;
}

export function locationToJson(location: Location): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (location.artifact !== undefined) out.artifact = location.artifact;
  if (location.range !== undefined) out.range = rangeToJson(location.range);
  if (location.pointer !== undefined) out.pointer = location.pointer;
  if (location.pointer_scheme !== undefined) out.pointer_scheme = location.pointer_scheme;
  if (location.symbol !== undefined) out.symbol = location.symbol;
  if (location.context !== undefined) out.context = location.context;
  if (location.jsonld_context !== undefined) out["@context"] = location.jsonld_context;
  if (location.jsonld_type !== undefined) out["@type"] = location.jsonld_type;
  if (location.jsonld_id !== undefined) out["@id"] = location.jsonld_id;
  for (const [key, value] of Object.entries(location.unmapped)) {
    if (!LOCATION_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
