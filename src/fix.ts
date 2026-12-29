/** Machine-applicable remediation attached to a Diagnostic. */

import type { Applicability } from "./enums.js";
import { Location, locationToJson, parseLocation } from "./location.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";

export const FIX_KNOWN_KEYS = ["applicability", "confidence", "rationale", "edits", "links"];
export const FIX_EDIT_KNOWN_KEYS = ["location", "replacement"];

export interface FixEdit {
  location: Location;
  replacement?: string;
  unmapped: Record<string, unknown>;
}

export interface Fix {
  applicability: Applicability;
  confidence?: number;
  rationale?: string;
  edits: FixEdit[];
  links?: string[];
  unmapped: Record<string, unknown>;
}

export function parseFix(value: unknown): Fix {
  const probe = {
    code: "PRECONO_FIX_CHECK",
    severity: "error",
    message: "fix validation probe",
    source: "precono",
    fix: value,
  };
  const errors = validate("diagnostic", probe)
    .filter((error) => error.pointer === "/fix" || error.pointer.startsWith("/fix/"))
    .map((error) => ({ ...error, pointer: error.pointer.slice("/fix".length) }));
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;

  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!FIX_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!FIX_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }

  const fix: Fix = {
    applicability: object.applicability as Applicability,
    edits: (object.edits as unknown[]).map(parseFixEdit),
    unmapped,
  };
  if ("confidence" in object) fix.confidence = object.confidence as number;
  if ("rationale" in object) fix.rationale = object.rationale as string;
  if ("links" in object) fix.links = [...(object.links as string[])];
  return fix;
}

function parseFixEdit(value: unknown): FixEdit {
  const object = value as Record<string, unknown>;
  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!FIX_EDIT_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!FIX_EDIT_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }
  const edit: FixEdit = {
    location: parseLocation(object.location),
    unmapped,
  };
  if ("replacement" in object) edit.replacement = object.replacement as string;
  return edit;
}

function fixEditToJson(edit: FixEdit): Record<string, unknown> {
  const out: Record<string, unknown> = {
    location: locationToJson(edit.location),
  };
  if (edit.replacement !== undefined) out.replacement = edit.replacement;
  for (const [key, value] of Object.entries(edit.unmapped)) {
    if (!FIX_EDIT_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

export function fixToJson(fix: Fix): Record<string, unknown> {
  const out: Record<string, unknown> = {
    applicability: fix.applicability,
    edits: fix.edits.map(fixEditToJson),
  };
  if (fix.confidence !== undefined) out.confidence = fix.confidence;
  if (fix.rationale !== undefined) out.rationale = fix.rationale;
  if (fix.links !== undefined) out.links = [...fix.links];
  for (const [key, value] of Object.entries(fix.unmapped)) {
    if (!FIX_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
