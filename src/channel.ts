/** A declared logging/telemetry channel. */

import type { Classification, Level } from "./enums.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export const CHANNEL_KNOWN_KEYS = [
  "schema_version",
  "name",
  "level",
  "source",
  "description",
  "classification",
  "@context",
  "@type",
  "@id",
  "unmapped",
];

export interface Channel {
  schema_version: string;
  name: string;
  level: Level;
  source: string;
  description?: string;
  classification?: Classification;
  jsonld_context?: unknown;
  jsonld_type?: unknown;
  jsonld_id?: string;
  unmapped: Record<string, unknown>;
}

export function parseChannel(value: unknown): Channel {
  const errors = validate("channel", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;

  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!CHANNEL_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!CHANNEL_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }

  const channel: Channel = {
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
    name: object.name as string,
    level: object.level as Level,
    source: object.source as string,
    unmapped,
  };
  if ("description" in object) channel.description = object.description as string;
  if ("classification" in object) channel.classification = object.classification as Classification;
  if ("@context" in object) channel.jsonld_context = object["@context"];
  if ("@type" in object) channel.jsonld_type = object["@type"];
  if ("@id" in object) channel.jsonld_id = object["@id"] as string;
  return channel;
}

export function channelToJson(channel: Channel): Record<string, unknown> {
  const out: Record<string, unknown> = {
    schema_version: channel.schema_version,
    name: channel.name,
    level: channel.level,
    source: channel.source,
  };
  if (channel.description !== undefined) out.description = channel.description;
  if (channel.classification !== undefined) out.classification = channel.classification;
  if (channel.jsonld_context !== undefined) out["@context"] = channel.jsonld_context;
  if (channel.jsonld_type !== undefined) out["@type"] = channel.jsonld_type;
  if (channel.jsonld_id !== undefined) out["@id"] = channel.jsonld_id;
  for (const [key, value] of Object.entries(channel.unmapped)) {
    if (!CHANNEL_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
