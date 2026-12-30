/** Apply machine-applicable fix edits to source texts. */

import { type DiagnosticsListInput, toDiagnosticList } from "./derived.js";
import type { Position } from "./position.js";

/** Result of applying diagnostics' fix edits to artifact sources. */
export interface ApplyFixesResult {
  /** Every input artifact mapped to its resulting text. */
  sources: Record<string, string>;
  /** Number of accepted edits. */
  applied: number;
  /** Number of rejected edits. */
  skipped: number;
}

interface AcceptedEdit {
  start: number;
  end: number;
  replacement: string;
}

function offsetOf(position: Position | undefined): number | null {
  if (position === undefined) {
    return null;
  }
  const offset = position.offset;
  return typeof offset === "number" && Number.isInteger(offset) ? offset : null;
}

/**
 * Apply the fix edits of `diagnostics` to `sources` in order. Only `safe`
 * edits (plus `unsafe` when the flag is set) with an offset range inside a
 * known artifact are accepted; overlapping edits are skipped.
 */
export function applyFixes(
  sources: Record<string, string>,
  diagnostics: DiagnosticsListInput,
  unsafe = false,
): ApplyFixesResult {
  const result: Record<string, string> = {};
  for (const [artifact, text] of Object.entries(sources)) {
    result[artifact] = text;
  }
  const acceptedByArtifact = new Map<string, AcceptedEdit[]>();
  const scalarLengths = new Map<string, number>();
  let applied = 0;
  let skipped = 0;

  const scalarLength = (artifact: string): number => {
    let length = scalarLengths.get(artifact);
    if (length === undefined) {
      length = Array.from(sources[artifact]).length;
      scalarLengths.set(artifact, length);
    }
    return length;
  };

  for (const diagnostic of toDiagnosticList(diagnostics)) {
    const fix = diagnostic.fix;
    if (fix === undefined || fix.edits.length === 0) {
      continue;
    }
    const applicable =
      fix.applicability === "safe" ||
      (fix.applicability === "unsafe" && unsafe);
    for (const edit of fix.edits) {
      if (!applicable) {
        skipped += 1;
        continue;
      }
      const artifact = edit.location.artifact;
      if (
        artifact === undefined ||
        !Object.prototype.hasOwnProperty.call(sources, artifact)
      ) {
        skipped += 1;
        continue;
      }
      const range = edit.location.range;
      if (range === undefined) {
        skipped += 1;
        continue;
      }
      const start = offsetOf(range.start);
      const end = offsetOf(range.end);
      if (start === null || end === null) {
        skipped += 1;
        continue;
      }
      if (start < 0 || end < start || end > scalarLength(artifact)) {
        skipped += 1;
        continue;
      }
      let accepted = acceptedByArtifact.get(artifact);
      if (accepted === undefined) {
        accepted = [];
        acceptedByArtifact.set(artifact, accepted);
      }
      const conflict = accepted.some(
        (other) =>
          (start < other.end && other.start < end) || start === other.start,
      );
      if (conflict) {
        skipped += 1;
        continue;
      }
      accepted.push({ start, end, replacement: edit.replacement ?? "" });
      applied += 1;
    }
  }

  for (const [artifact, edits] of acceptedByArtifact) {
    const scalars = Array.from(sources[artifact]);
    const ordered = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
    const chunks: string[] = [];
    let cursor = 0;
    for (const edit of ordered) {
      chunks.push(scalars.slice(cursor, edit.start).join(""));
      chunks.push(edit.replacement);
      cursor = edit.end;
    }
    chunks.push(scalars.slice(cursor).join(""));
    result[artifact] = chunks.join("");
  }

  return { sources: result, applied, skipped };
}
