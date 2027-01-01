/** RFC 8785 JSON Canonicalization Scheme (JCS) for Precono messages. */

import { coreCanonicalJson, jsonText } from "./core-wasm.js";
import { isPlainObject } from "./validation.js";

/** Return the RFC 8785 (JCS) canonical JSON text for `value`. */
export function canonicalJson(value: unknown): string {
  const payload = jsonText(value);
  if (payload !== undefined) {
    return coreCanonicalJson(payload);
  }
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "boolean") return value ? "true" : "false";
  if (kind === "number") {
    if (!Number.isFinite(value as number)) {
      throw new TypeError("JCS does not allow NaN or Infinity");
    }
    // ECMAScript JSON.stringify uses the ECMAScript Number::toString formatting
    // required by RFC 8785 (including 0 for -0).
    return JSON.stringify(value);
  }
  if (kind === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (isPlainObject(value)) {
    // Default Array.prototype.sort compares UTF-16 code units, as JCS requires.
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  throw new TypeError(`invalid JSON value: ${kind}`);
}
