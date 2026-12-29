/** One record of a Precono JSONL stream: metadata around a message. */

import { MessageInput, MessageModel, messageToJson, parseMessage } from "./message.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export const STREAM_ENVELOPE_KNOWN_KEYS = [
  "schema_version",
  "seq",
  "timestamp",
  "correlation_id",
  "process",
  "message",
  "@context",
  "@type",
  "@id",
  "unmapped",
];

export interface StreamEnvelope {
  schema_version: string;
  seq?: number;
  timestamp?: string;
  correlation_id?: string;
  process?: Record<string, unknown>;
  message: MessageModel;
  jsonld_context?: unknown;
  jsonld_type?: unknown;
  jsonld_id?: string;
  unmapped: Record<string, unknown>;
}

type StreamEnvelopeInput = Record<string, unknown>;

function cloneJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cloneJson);
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = cloneJson(item);
    }
    return out;
  }
  return value;
}

export function parseStreamEnvelope(value: unknown): StreamEnvelope {
  const errors = validate("stream_envelope", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as StreamEnvelopeInput;

  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!STREAM_ENVELOPE_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!STREAM_ENVELOPE_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }

  const envelope: StreamEnvelope = {
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
    message: parseMessage(object.message),
    unmapped,
  };
  if ("seq" in object) envelope.seq = object.seq as number;
  if ("timestamp" in object) envelope.timestamp = object.timestamp as string;
  if ("correlation_id" in object) envelope.correlation_id = object.correlation_id as string;
  if ("process" in object) envelope.process = cloneJson(object.process) as Record<string, unknown>;
  if ("@context" in object) envelope.jsonld_context = object["@context"];
  if ("@type" in object) envelope.jsonld_type = object["@type"];
  if ("@id" in object) envelope.jsonld_id = object["@id"] as string;
  return envelope;
}

export function streamEnvelopeToJson(envelope: StreamEnvelope): Record<string, unknown> {
  const out: Record<string, unknown> = {
    schema_version: envelope.schema_version,
    message: messageToJson(envelope.message as MessageInput),
  };
  if (envelope.seq !== undefined) out.seq = envelope.seq;
  if (envelope.timestamp !== undefined) out.timestamp = envelope.timestamp;
  if (envelope.correlation_id !== undefined) out.correlation_id = envelope.correlation_id;
  if (envelope.process !== undefined) out.process = cloneJson(envelope.process);
  if (envelope.jsonld_context !== undefined) out["@context"] = envelope.jsonld_context;
  if (envelope.jsonld_type !== undefined) out["@type"] = envelope.jsonld_type;
  if (envelope.jsonld_id !== undefined) out["@id"] = envelope.jsonld_id;
  for (const [key, value] of Object.entries(envelope.unmapped)) {
    if (!STREAM_ENVELOPE_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
