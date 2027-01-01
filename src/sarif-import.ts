/** Ingest SARIF 2.1.0 logs into Precono diagnostics. */

import type { Severity } from "./enums.js";
import type { DiagnosticsPayload } from "./projections.js";
import { SCHEMA_VERSION } from "./version.js";

const DEFAULT_SOURCE = "sarif";
const UNKNOWN_CODE = "SARIF_UNKNOWN";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asciiCase(raw: string, upper: boolean): string {
  let out = "";
  for (const character of raw) {
    const code = character.codePointAt(0) as number;
    if (upper && code >= 97 && code <= 122) {
      out += String.fromCharCode(code - 32);
    } else if (!upper && code >= 65 && code <= 90) {
      out += String.fromCharCode(code + 32);
    } else {
      out += character;
    }
  }
  return out;
}

function isAsciiAlphanumeric(character: string): boolean {
  const code = character.codePointAt(0) as number;
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

function normalizeIdentifier(raw: string, lower: boolean): string {
  const mapped = asciiCase(raw, !lower);
  let out = "";
  for (const character of mapped) {
    if (isAsciiAlphanumeric(character)) {
      out += character;
    } else if (out.length > 0 && !out.endsWith("_")) {
      out += "_";
    }
  }
  let start = 0;
  let end = out.length;
  while (start < end && out.charCodeAt(start) === 95) start += 1;
  while (end > start && out.charCodeAt(end - 1) === 95) end -= 1;
  const trimmed = out.slice(start, end);
  const first = trimmed.codePointAt(0);
  if (lower) {
    if (trimmed === "") return DEFAULT_SOURCE;
    if (first === undefined || first < 97 || first > 122) return `sarif_${trimmed}`;
    return trimmed;
  }
  if (trimmed === "") return UNKNOWN_CODE;
  if (first === undefined || first < 65 || first > 90) return `SARIF_${trimmed}`;
  return trimmed;
}

function positiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
    return value;
  }
  return undefined;
}

function mapRegion(value: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const startLine = positiveInt(value.startLine);
  if (startLine === undefined) return undefined;
  const startColumn = positiveInt(value.startColumn);
  const endLine = positiveInt(value.endLine);
  const endColumn = positiveInt(value.endColumn);
  const start: Record<string, number> = { line: startLine };
  if (startColumn !== undefined) start.column = startColumn;
  const resolvedEndLine = endLine ?? startLine;
  const end: Record<string, number> = { line: resolvedEndLine };
  if (endColumn !== undefined) {
    end.column = endColumn;
  } else if (
    (endLine === undefined || endLine === startLine) &&
    startColumn !== undefined
  ) {
    end.column = startColumn;
  }
  return { start, end };
}

function artifactUri(value: Record<string, unknown>): string | undefined {
  const artifactLocation = value.artifactLocation;
  if (!isPlainRecord(artifactLocation)) return undefined;
  const uri = artifactLocation.uri;
  if (typeof uri === "string" && uri !== "") return uri;
  return undefined;
}

function mapLocation(value: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const location: Record<string, unknown> = {};
  const uri = artifactUri(value);
  if (uri !== undefined) location.artifact = uri;
  const range = mapRegion(value.region);
  if (range !== undefined) location.range = range;
  if (Object.keys(location).length === 0) return undefined;
  return location;
}

function messageText(value: unknown): string | undefined {
  if (!isPlainRecord(value)) return undefined;
  for (const key of ["text", "markdown"]) {
    const text = value[key];
    if (typeof text === "string" && text !== "") return text;
  }
  return undefined;
}

function levelToSeverity(level: string): Severity {
  switch (level) {
    case "error":
      return "error";
    case "warning":
      return "warning";
    case "note":
      return "info";
    case "none":
      return "hint";
    default:
      return "warning";
  }
}

function mapFix(result: Record<string, unknown>): Record<string, unknown> | undefined {
  const fixes = result.fixes;
  if (!Array.isArray(fixes) || fixes.length === 0) return undefined;
  const fix = fixes[0];
  if (!isPlainRecord(fix)) return undefined;
  const edits: Array<Record<string, unknown>> = [];
  const changes = fix.artifactChanges;
  if (Array.isArray(changes)) {
    for (const change of changes) {
      if (!isPlainRecord(change)) continue;
      const uri = artifactUri(change);
      if (uri === undefined) continue;
      const replacements = change.replacements;
      if (!Array.isArray(replacements)) continue;
      for (const replacement of replacements) {
        if (!isPlainRecord(replacement)) continue;
        const range = mapRegion(replacement.deletedRegion);
        if (range === undefined) continue;
        const edit: Record<string, unknown> = {
          location: { artifact: uri, range },
        };
        const inserted = replacement.insertedContent;
        const text = isPlainRecord(inserted) ? inserted.text : undefined;
        if (typeof text === "string" && text !== "") {
          edit.replacement = text;
        }
        edits.push(edit);
      }
    }
  }
  if (edits.length === 0) return undefined;
  const mapped: Record<string, unknown> = { applicability: "unsafe" };
  const rationale = messageText(fix.description);
  if (rationale !== undefined) mapped.rationale = rationale;
  mapped.edits = edits;
  return mapped;
}

function mapRelated(
  result: Record<string, unknown>,
  code: string,
): Array<Record<string, unknown>> {
  const mapped: Array<Record<string, unknown>> = [];
  const related = result.relatedLocations;
  if (!Array.isArray(related)) return mapped;
  for (const item of related) {
    if (!isPlainRecord(item)) continue;
    const message = messageText(item.message);
    const location = mapLocation(item.physicalLocation);
    if (message === undefined && location === undefined) continue;
    const entry: Record<string, unknown> = { code };
    if (message !== undefined) entry.message = message;
    if (location !== undefined) entry.location = location;
    mapped.push(entry);
  }
  return mapped;
}

function mapRun(run: unknown): Array<Record<string, unknown>> {
  const diagnostics: Array<Record<string, unknown>> = [];
  if (!isPlainRecord(run)) return diagnostics;
  const tool = run.tool;
  const driver = isPlainRecord(tool) && isPlainRecord(tool.driver) ? tool.driver : undefined;
  const name = typeof driver?.name === "string" ? driver.name : "";
  const source = normalizeIdentifier(name === "" ? DEFAULT_SOURCE : name, true);
  const rules = Array.isArray(driver?.rules) ? driver.rules : [];
  const results = run.results;
  if (!Array.isArray(results)) return diagnostics;
  for (const item of results) {
    if (!isPlainRecord(item)) continue;
    const kind = typeof item.kind === "string" ? item.kind : "fail";
    if (kind === "pass" || kind === "notApplicable") continue;

    let raw: string | undefined;
    let rule: Record<string, unknown> | undefined;
    if (typeof item.ruleId === "string" && item.ruleId !== "") {
      raw = item.ruleId;
      const found = rules.find(
        (candidate) => isPlainRecord(candidate) && candidate.id === item.ruleId,
      );
      rule = isPlainRecord(found) ? found : undefined;
    }
    if (rule === undefined) {
      const ruleIndex = item.ruleIndex;
      if (
        typeof ruleIndex === "number" &&
        Number.isInteger(ruleIndex) &&
        ruleIndex >= 0 &&
        ruleIndex < rules.length
      ) {
        const candidate = rules[ruleIndex];
        if (isPlainRecord(candidate)) {
          rule = candidate;
          if (raw === undefined && typeof candidate.id === "string" && candidate.id !== "") {
            raw = candidate.id;
          }
        }
      }
    }
    const resolvedRaw = raw ?? UNKNOWN_CODE;
    const code = normalizeIdentifier(resolvedRaw, false);

    let level: string | undefined;
    if (typeof item.level === "string") {
      level = item.level;
    } else if (rule !== undefined && isPlainRecord(rule.defaultConfiguration)) {
      const configurationLevel = rule.defaultConfiguration.level;
      if (typeof configurationLevel === "string") level = configurationLevel;
    }
    const severity = levelToSeverity(level ?? "warning");

    let message = messageText(item.message);
    if (message === undefined && rule !== undefined) {
      message = messageText(rule.shortDescription);
    }
    if (message === undefined) message = code;

    const diagnostic: Record<string, unknown> = {
      code,
      severity,
      message,
      source,
    };
    if (Array.isArray(item.suppressions) && item.suppressions.length > 0) {
      diagnostic.status = "suppressed";
    }
    const locations = item.locations;
    if (Array.isArray(locations) && locations.length > 0) {
      const first = locations[0];
      if (isPlainRecord(first)) {
        const location = mapLocation(first.physicalLocation);
        if (location !== undefined) diagnostic.location = location;
      }
    }
    const related = mapRelated(item, code);
    if (related.length > 0) diagnostic.related = related;
    const fix = mapFix(item);
    if (fix !== undefined) diagnostic.fix = fix;
    if (resolvedRaw !== code) {
      diagnostic.metadata = { sarif_rule_id: resolvedRaw };
    }
    diagnostics.push(diagnostic);
  }
  return diagnostics;
}

/**
 * Ingest SARIF 2.1.0 logs into a Precono Diagnostics payload.
 *
 * Accepts a single SARIF log object or an array of log objects. Logs without
 * a `runs` array contribute no diagnostics. Results with `kind` `pass` or
 * `notApplicable` are skipped.
 */
export function fromSarif(sarif: unknown): DiagnosticsPayload {
  const logs: unknown[] = Array.isArray(sarif) ? sarif : [sarif];
  const diagnostics: Array<Record<string, unknown>> = [];
  for (const log of logs) {
    if (!isPlainRecord(log)) continue;
    const runs = log.runs;
    if (!Array.isArray(runs)) continue;
    for (const run of runs) {
      diagnostics.push(...mapRun(run));
    }
  }
  return {
    schema_version: SCHEMA_VERSION,
    diagnostics,
  };
}
