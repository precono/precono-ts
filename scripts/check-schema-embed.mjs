#!/usr/bin/env node
/**
 * Verify that `src/schema-data.generated.ts` matches the schema files on disk.
 *
 * Usage: node scripts/check-schema-embed.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generatedPath, renderSchemaData, repoRoot } from "./embed-schema.mjs";

const expected = renderSchemaData();
const raw = fs.existsSync(generatedPath) ? fs.readFileSync(generatedPath, "utf8") : "";
// Windows checkouts may convert the committed LF file to CRLF; compare on LF.
const actual = raw.replace(/\r\n/g, "\n");

if (actual !== expected) {
  process.stderr.write(
    `${path.relative(repoRoot, generatedPath)} is out of date with precono-schema; ` +
      "run `npm run embed-schema`\n",
  );
  process.exit(1);
}
process.stdout.write("embedded schema data matches precono-schema\n");
