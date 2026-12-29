/** Half-open character offset range within a document's text. */

import { PreconoValidationError } from "./precono-validation-error.js";
import { validate } from "./validation.js";

export interface Span {
  start: number;
  end: number;
}

export function parseSpan(value: unknown): Span {
  const errors = validate("location", { span: value }).map((error) => ({
    ...error,
    pointer: error.pointer.startsWith("/span")
      ? error.pointer.slice("/span".length)
      : error.pointer,
  }));
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;
  return { start: object.start as number, end: object.end as number };
}

export function spanToJson(span: Span): Record<string, unknown> {
  return { start: span.start, end: span.end };
}
