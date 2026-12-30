/** Deterministic, budget-aware diagnostics context for AI agents. */

import type { Diagnostic } from "./diagnostic.js";
import { type DiagnosticsListInput, toDiagnosticList } from "./derived.js";
import type { Position } from "./position.js";

function scalarLength(text: string): number {
  return Array.from(text).length;
}

function tokenCount(text: string): number {
  return Math.floor((scalarLength(text) + 3) / 4);
}

function formatPosition(position: Position | undefined): string {
  if (position === undefined) {
    return "";
  }
  if (position.line !== undefined) {
    return position.column !== undefined
      ? `:${position.line}:${position.column}`
      : `:${position.line}`;
  }
  if (position.offset !== undefined) {
    return `+${position.offset}`;
  }
  return "";
}

function renderBlock(diagnostic: Diagnostic): string {
  const message = diagnostic.message.replace(/\r/g, " ").replace(/\n/g, " ");
  let block = `- [${diagnostic.severity}] ${diagnostic.code}: ${message}\n`;
  const location = diagnostic.location;
  if (location !== undefined) {
    const artifact =
      location.artifact !== undefined && location.artifact !== ""
        ? location.artifact
        : "<unknown>";
    const position =
      location.range === undefined ? "" : formatPosition(location.range.start);
    block += `  at ${artifact}${position}\n`;
  }
  const fix = diagnostic.fix;
  if (fix !== undefined && typeof fix.applicability === "string") {
    block += `  fix(${fix.applicability})`;
    if (fix.rationale !== undefined && fix.rationale !== "") {
      block += `: ${fix.rationale}`;
    }
    block += "\n";
  }
  return block;
}

/**
 * Render diagnostics as deterministic text for an agent. With a token budget
 * (`ceil(Unicode scalar length / 4)`), only the longest prefix that fits is
 * shown; the header is always rendered.
 */
export function toAgentContext(
  diagnostics: DiagnosticsListInput,
  budget: number | null = null,
): string {
  const list = toDiagnosticList(diagnostics);
  const blocks = list.map(renderBlock);
  const render = (shown: number): string =>
    `precono diagnostics: ${shown} of ${list.length}\n` +
    blocks.slice(0, shown).join("");

  if (budget === null) {
    return render(list.length);
  }
  let shown = list.length;
  while (shown > 0 && tokenCount(render(shown)) > budget) {
    shown -= 1;
  }
  return render(shown);
}
