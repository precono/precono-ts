/**
 * Shared schema registry: document lookup, reference resolution and enums.
 *
 * The concrete source of the schema JSON is installed by an entry module:
 * `schema.ts` loads the files from disk (Node), `schema-embedded.ts` uses the
 * generated embedded data (browser/edge). This module has no Node imports so
 * the browser graph stays dependency-free.
 */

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

/** Loads the schema documents and enums document for the current runtime. */
export interface SchemaSource {
  /** Return the schema documents keyed by target name (`SCHEMA_FILES` keys). */
  documents(): Record<string, unknown>;
  /** Return the shared enums document (`schema/enums.json`). */
  enums(): Record<string, unknown>;
}

let source: SchemaSource | undefined;
let cachedDocuments: Record<string, unknown> | undefined;
let cachedEnums: Record<string, unknown> | undefined;

/** Install the schema source used by `documents()` and `enumsDocument()`. */
export function setSchemaSource(next: SchemaSource): void {
  source = next;
  cachedDocuments = undefined;
  cachedEnums = undefined;
}

function requireSource(): SchemaSource {
  if (source === undefined) {
    throw new Error(
      "Precono schema source is not configured; import the package entry point",
    );
  }
  return source;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function documents(): Record<string, unknown> {
  if (cachedDocuments === undefined) {
    cachedDocuments = requireSource().documents();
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
    cachedEnums = requireSource().enums();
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
