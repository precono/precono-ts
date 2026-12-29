/** Newline-delimited JSON helpers shared by stream models. */

import { canonicalJson } from "./canonical-json.js";

/** Serialize JSON values as one canonical (RFC 8785) JSON object per LF-terminated line. */
export function encodeJsonl(items: unknown[]): string {
  return items.map((item) => `${canonicalJson(item)}\n`).join("");
}

/** Parse a JSONL string, ignoring blank lines, via `parseLine` per non-blank line. */
export function decodeJsonl<T>(text: string, parseLine: (line: string) => T): T[] {
  const items: T[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") {
      continue;
    }
    items.push(parseLine(line));
  }
  return items;
}
