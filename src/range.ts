/** A half-open range between two positions in the artifact's text. */

import { PreconoValidationError } from "./precono-validation-error.js";
import { Position, parsePosition, positionToJson } from "./position.js";
import { isPlainObject, validate } from "./validation.js";

const RANGE_KNOWN_KEYS = ["start", "end", "unmapped"];

export interface Range {
  start: Position;
  end: Position;
  unmapped: Record<string, unknown>;
}

export function parseRange(value: unknown): Range {
  const errors = validate("location", { range: value }).map((error) => ({
    ...error,
    pointer: error.pointer.startsWith("/range")
      ? error.pointer.slice("/range".length)
      : error.pointer,
  }));
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;
  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!RANGE_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!RANGE_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }
  return {
    start: parsePosition(object.start),
    end: parsePosition(object.end),
    unmapped,
  };
}

export function rangeToJson(range: Range): Record<string, unknown> {
  const out: Record<string, unknown> = {
    start: positionToJson(range.start),
    end: positionToJson(range.end),
  };
  for (const [key, value] of Object.entries(range.unmapped)) {
    if (!RANGE_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
