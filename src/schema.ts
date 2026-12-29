/** Node schema loader: reads the Precono JSON Schema files from the precono-schema submodule. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SCHEMA_FILES, setSchemaSource } from "./schema-core.js";

export { SCHEMA_FILES } from "./schema-core.js";

let cachedDir: string | undefined;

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

setSchemaSource({
  documents: () => {
    const base = schemaDir();
    const docs: Record<string, unknown> = {};
    for (const [name, filename] of Object.entries(SCHEMA_FILES)) {
      docs[name] = readJson(path.join(base, filename));
    }
    return docs;
  },
  enums: () => readJson(path.join(schemaDir(), "enums.json")) as Record<string, unknown>,
});

export {
  documentFor,
  documents,
  enumValues,
  enumsDocument,
  resolveRef,
  schemaVersion,
} from "./schema-core.js";
