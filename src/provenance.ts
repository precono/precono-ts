/** Provenance of a Diagnostics collection: tool, schema version and input digest. */

import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";

export const PROVENANCE_KNOWN_KEYS = [
  "tool",
  "schema_version",
  "input_digest",
  "correlation_id",
  "produced_at",
];
export const PROVENANCE_TOOL_KNOWN_KEYS = ["name", "version"];

export interface ProvenanceTool {
  name: string;
  version?: string;
  unmapped: Record<string, unknown>;
}

export interface ProvenanceInputDigest {
  algorithm: "sha256";
  value: string;
}

export interface Provenance {
  tool: ProvenanceTool;
  schema_version: string;
  input_digest: ProvenanceInputDigest;
  correlation_id?: string;
  produced_at?: string;
  unmapped: Record<string, unknown>;
}

export function parseProvenance(value: unknown): Provenance {
  const errors = validate("provenance", value);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = value as Record<string, unknown>;

  const unmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(object)) {
    if (!PROVENANCE_KNOWN_KEYS.includes(key)) unmapped[key] = item;
  }
  if (isPlainObject(object.unmapped)) {
    for (const [key, item] of Object.entries(object.unmapped)) {
      if (!PROVENANCE_KNOWN_KEYS.includes(key)) unmapped[key] = item;
    }
  }

  const toolObject = object.tool as Record<string, unknown>;
  const toolUnmapped: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(toolObject)) {
    if (!PROVENANCE_TOOL_KNOWN_KEYS.includes(key)) toolUnmapped[key] = item;
  }
  if (isPlainObject(toolObject.unmapped)) {
    for (const [key, item] of Object.entries(toolObject.unmapped)) {
      if (!PROVENANCE_TOOL_KNOWN_KEYS.includes(key)) toolUnmapped[key] = item;
    }
  }
  const tool: ProvenanceTool = {
    name: toolObject.name as string,
    unmapped: toolUnmapped,
  };
  if ("version" in toolObject) tool.version = toolObject.version as string;

  const digestObject = object.input_digest as Record<string, unknown>;
  const provenance: Provenance = {
    tool,
    schema_version: object.schema_version as string,
    input_digest: {
      algorithm: digestObject.algorithm as "sha256",
      value: digestObject.value as string,
    },
    unmapped,
  };
  if ("correlation_id" in object) provenance.correlation_id = object.correlation_id as string;
  if ("produced_at" in object) provenance.produced_at = object.produced_at as string;
  return provenance;
}

function toolToJson(tool: ProvenanceTool): Record<string, unknown> {
  const out: Record<string, unknown> = { name: tool.name };
  if (tool.version !== undefined) out.version = tool.version;
  for (const [key, value] of Object.entries(tool.unmapped)) {
    if (!PROVENANCE_TOOL_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}

export function provenanceToJson(provenance: Provenance): Record<string, unknown> {
  const out: Record<string, unknown> = {
    tool: toolToJson(provenance.tool),
    schema_version: provenance.schema_version,
    input_digest: {
      algorithm: provenance.input_digest.algorithm,
      value: provenance.input_digest.value,
    },
  };
  if (provenance.correlation_id !== undefined) out.correlation_id = provenance.correlation_id;
  if (provenance.produced_at !== undefined) out.produced_at = provenance.produced_at;
  for (const [key, value] of Object.entries(provenance.unmapped)) {
    if (!PROVENANCE_KNOWN_KEYS.includes(key)) out[key] = value;
  }
  return out;
}
