/** Loads the Precono JSON Schema files from the precono-schema submodule. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_FILES: Record<string, string> = {
  diagnostic: "diagnostic.schema.json",
  location: "location.schema.json",
  channel: "channel.schema.json",
  log_event: "log_event.schema.json",
  diagnostics: "diagnostics.schema.json",
  provenance: "provenance.schema.json",
  stream_envelope: "stream_envelope.schema.json",
  policy: "policy.schema.json",
  profile: "profile.schema.json",
};

const REF_FILES: Record<string, string> = Object.fromEntries(
  Object.entries(SCHEMA_FILES).map(([name, filename]) => [filename, name]),
);

let cachedDir: string | undefined;
let cachedDocuments: Record<string, unknown> | undefined;
let cachedEnums: Record<string, unknown> | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function schemaDir(): string {
  if (cachedDir !== undefined) {
    return cachedDir;
  }
  const override = process.env.PRECONO_SCHEMA_DIR;
  if (override) {
    cachedDir = override;
    return cachedDir;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, "precono-schema", "schema");
    if (fs.existsSync(path.join(candidate, "diagnostic.schema.json"))) {
      cachedDir = candidate;
      return cachedDir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  throw new Error(
    "precono-schema submodule not found; run `git submodule update --init`",
  );
}

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function documents(): Record<string, unknown> {
  if (cachedDocuments === undefined) {
    const base = schemaDir();
    cachedDocuments = {};
    for (const [name, filename] of Object.entries(SCHEMA_FILES)) {
      cachedDocuments[name] = readJson(path.join(base, filename));
    }
  }
  return cachedDocuments;
}

export function documentFor(target: string): unknown {
  const docs = documents();
  if (!(target in docs)) {
    throw new Error(`unknown Precono target: ${JSON.stringify(target)}`);
  }
  return docs[target];
}

export function resolveRef(ref: string): unknown {
  const name = REF_FILES[ref];
  if (name === undefined) {
    throw new Error(`unknown Precono schema reference: ${JSON.stringify(ref)}`);
  }
  return documents()[name];
}

export function enumsDocument(): Record<string, unknown> {
  if (cachedEnums === undefined) {
    cachedEnums = readJson(path.join(schemaDir(), "enums.json")) as Record<string, unknown>;
  }
  return cachedEnums;
}

export function schemaVersion(): string {
  const version = enumsDocument().schema_version;
  return typeof version === "string" ? version : "";
}

export function enumValues(name: string): string[] {
  const enums = enumsDocument().enums;
  if (!isRecord(enums)) {
    return [];
  }
  const entry = enums[name];
  if (!isRecord(entry) || !Array.isArray(entry.values)) {
    return [];
  }
  return entry.values.filter((value): value is string => typeof value === "string");
}
