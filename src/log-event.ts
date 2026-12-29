/** A telemetry event emitted on a Precono channel. */

import type { Classification, Level } from "./enums.js";
import { decodeJsonl, encodeJsonl } from "./jsonl.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export const LOG_EVENT_KNOWN_KEYS = [
  "schema_version",
  "timestamp",
  "channel",
  "level",
  "message",
  "attributes",
  "correlation_id",
  "classification",
  "@context",
  "@type",
  "@id",
  "unmapped",
];

export interface LogEvent {
  schema_version: string;
  timestamp: string;
  channel: string;
  level: Level;
  message?: string;
  attributes?: Record<string, unknown>;
  correlation_id?: string;
  classification?: Classification;
  jsonld_context?: unknown;
  jsonld_type?: unknown;
  jsonld_id?: string;
  unmapped: Record<string, unknown>;
}

export function parseLogEvent(value: unknown): LogEvent {
  const errors = validate("log_event", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;

  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!LOG_EVENT_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!LOG_EVENT_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }

  const event: LogEvent = {
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
    timestamp: object.timestamp as string,
    channel: object.channel as string,
    level: object.level as Level,
    unmapped,
  };
  if ("message" in object) event.message = object.message as string;
  if ("attributes" in object) {
    event.attributes = { ...(object.attributes as Record<string, unknown>) };
  }
  if ("correlation_id" in object) event.correlation_id = object.correlation_id as string;
  if ("classification" in object) event.classification = object.classification as Classification;
  if ("@context" in object) event.jsonld_context = object["@context"];
  if ("@type" in object) event.jsonld_type = object["@type"];
  if ("@id" in object) event.jsonld_id = object["@id"] as string;
  return event;
}

export function logEventToJson(event: LogEvent): Record<string, unknown> {
  const out: Record<string, unknown> = {
    schema_version: event.schema_version,
    timestamp: event.timestamp,
    channel: event.channel,
    level: event.level,
  };
  if (event.message !== undefined) out.message = event.message;
  if (event.attributes !== undefined) out.attributes = { ...event.attributes };
  if (event.correlation_id !== undefined) out.correlation_id = event.correlation_id;
  if (event.classification !== undefined) out.classification = event.classification;
  if (event.jsonld_context !== undefined) out["@context"] = event.jsonld_context;
  if (event.jsonld_type !== undefined) out["@type"] = event.jsonld_type;
  if (event.jsonld_id !== undefined) out["@id"] = event.jsonld_id;
  for (const [key, value] of Object.entries(event.unmapped)) {
    if (!LOG_EVENT_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

/** A LogEvent model or its plain JSON object form. */
export type LogEventInput = LogEvent | Record<string, unknown>;

/**
 * Serialize a LogEvent (or plain JSON object) or an array of LogEvents (or
 * plain JSON objects) as newline-delimited JSON: one canonical (RFC 8785)
 * event per LF-terminated line.
 */
export function logEventToJsonl(events: LogEventInput | LogEventInput[]): string {
  const list = Array.isArray(events) ? events : [events];
  return encodeJsonl(list.map((event) => logEventToJson(parseLogEvent(event))));
}

/**
 * Parse newline-delimited log events. Blank lines are ignored; each line is
 * parsed with the normal LogEvent parse semantics.
 */
export function parseLogEventJsonl(jsonl: string): LogEvent[] {
  return decodeJsonl(jsonl, (line) => parseLogEvent(JSON.parse(line)));
}
