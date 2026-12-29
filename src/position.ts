/** A point in the artifact's text: offset, line, or column. */

import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";

const POSITION_KNOWN_KEYS = ["offset", "line", "column", "unmapped"];

export interface Position {
  offset?: number;
  line?: number;
  column?: number;
  unmapped: Record<string, unknown>;
}

export function parsePosition(value: unknown): Position {
  const errors = validate("location", { range: { start: value, end: { offset: 0 } } }).map(
    (error) => ({
      ...error,
      pointer: error.pointer.startsWith("/range/start")
        ? error.pointer.slice("/range/start".length)
        : error.pointer,
    }),
  );
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;
  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!POSITION_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!POSITION_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }
  const position: Position = { unmapped };
  if ("offset" in object) position.offset = object.offset as number;
  if ("line" in object) position.line = object.line as number;
  if ("column" in object) position.column = object.column as number;
  return position;
}

export function positionToJson(position: Position): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (position.offset !== undefined) out.offset = position.offset;
  if (position.line !== undefined) out.line = position.line;
  if (position.column !== undefined) out.column = position.column;
  for (const [key, value] of Object.entries(position.unmapped)) {
    if (!POSITION_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
