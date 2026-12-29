/**
 * Embedded schema loader: installs the generated embedded schema data as the
 * active schema source for the browser/edge entry. No Node imports.
 */

import {
  EMBEDDED_DICTIONARY,
  EMBEDDED_ENUMS,
  EMBEDDED_MANIFEST,
  EMBEDDED_SCHEMAS,
} from "./schema-data.generated.js";
import { SCHEMA_FILES, setSchemaSource } from "./schema-core.js";

setSchemaSource({
  documents: () => {
    const docs: Record<string, unknown> = {};
    for (const name of Object.keys(SCHEMA_FILES)) {
      if (!(name in EMBEDDED_SCHEMAS)) {
        throw new Error(`embedded Precono schema is missing target: ${JSON.stringify(name)}`);
      }
      docs[name] = EMBEDDED_SCHEMAS[name];
    }
    return docs;
  },
  enums: () => EMBEDDED_ENUMS,
});

export {
  SCHEMA_FILES,
  documentFor,
  documents,
  enumValues,
  enumsDocument,
  resolveRef,
  schemaVersion,
} from "./schema-core.js";

/** All embedded schema documents keyed by manifest target name (including `dictionary`). */
export function embeddedSchemas(): Record<string, unknown> {
  return EMBEDDED_SCHEMAS;
}

/** The embedded shared diagnostic-code dictionary (`schema/dictionary.json`). */
export function dictionaryDocument(): Record<string, unknown> {
  return EMBEDDED_DICTIONARY;
}

/** The embedded precono-schema manifest (`manifest.json`). */
export function manifestDocument(): Record<string, unknown> {
  return EMBEDDED_MANIFEST;
}
