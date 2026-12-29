/** Where a diagnostic applies within a document or input. */

import { PreconoValidationError } from "./precono-validation-error.js";
import { Span, parseSpan, spanToJson } from "./span.js";
import { validate } from "./validation.js";

export interface Location {
  document?: string;
  element_id?: string;
  line?: number;
  column?: number;
  span?: Span;
}

export function parseLocation(value: unknown): Location {
  const errors = validate("location", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;
  const location: Location = {};
  if ("document" in object) location.document = object.document as string;
  if ("element_id" in object) location.element_id = object.element_id as string;
  if ("line" in object) location.line = object.line as number;
  if ("column" in object) location.column = object.column as number;
  if ("span" in object) location.span = parseSpan(object.span);
  return location;
}

export function locationToJson(location: Location): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (location.document !== undefined) out.document = location.document;
  if (location.element_id !== undefined) out.element_id = location.element_id;
  if (location.line !== undefined) out.line = location.line;
  if (location.column !== undefined) out.column = location.column;
  if (location.span !== undefined) out.span = spanToJson(location.span);
  return out;
}
