/** Derived, content-addressed computations over Diagnostics. */

import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical-json.js";
import { Diagnostic, parseDiagnostic } from "./diagnostic.js";
import { isDiagnosticModel, isDiagnosticsModel } from "./message.js";
import {
  DiagnosticInput,
  Diagnostics,
  diagnosticsToJson,
  parseDiagnostics,
} from "./diagnostics.js";
import type { Severity } from "./enums.js";
import { locationToJson } from "./location.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

const SEVERITY_ORDER: Severity[] = ["hint", "info", "warning", "error"];

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function ensureDiagnostic(value: DiagnosticInput): Diagnostic {
  return isDiagnosticModel(value) ? value : parseDiagnostic(value);
}

/** A Diagnostics collection, a Diagnostics JSON payload, or an array of diagnostics. */
export type DiagnosticsListInput =
  | DiagnosticInput[]
  | Diagnostics
  | { diagnostics?: unknown };

function toDiagnosticList(input: DiagnosticsListInput): Diagnostic[] {
  if (Array.isArray(input)) {
    return input.map(ensureDiagnostic);
  }
  if (isDiagnosticsModel(input)) {
    return input.diagnostics;
  }
  if (isPlainObject(input) && Array.isArray(input.diagnostics)) {
    return parseDiagnostics(input).diagnostics;
  }
  throw new PreconoValidationError([{ pointer: "", keyword: "type" }]);
}

function normalizeDiagnosticsPayload(input: Diagnostics | DiagnosticsListInput): Diagnostics {
  if (isDiagnosticsModel(input)) {
    return input;
  }
  if (Array.isArray(input)) {
    return parseDiagnostics({
      schema_version: SCHEMA_VERSION,
      diagnostics: input,
    });
  }
  return parseDiagnostics(input);
}

/**
 * Content-addressed key of a diagnostic: lowercase hex SHA-256 of the RFC 8785
 * canonical JSON of `{code, input_digest?, location?}`.
 */
export function contentKey(
  diagnostic: DiagnosticInput,
  inputDigest?: string | null,
): string {
  const model = ensureDiagnostic(diagnostic);
  const material: Record<string, unknown> = { code: model.code };
  if (inputDigest !== undefined && inputDigest !== null) {
    material.input_digest = inputDigest;
  }
  if (model.location !== undefined) {
    material.location = locationToJson(model.location);
  }
  return sha256Hex(canonicalJson(material));
}

/** Keep diagnostics whose `location.artifact` is in `artifacts`. */
export function filterByArtifacts(
  diagnostics: DiagnosticsListInput,
  artifacts: Iterable<string>,
): Diagnostic[] {
  const allowed = new Set<string>(artifacts);
  return toDiagnosticList(diagnostics).filter((diagnostic) => {
    const artifact = diagnostic.location?.artifact;
    return artifact !== undefined && allowed.has(artifact);
  });
}

/** A baseline of content-key occurrence counts. */
export interface BaselineDiff {
  new: string[];
  resolved: string[];
  unchanged: string[];
  counts: Record<string, number>;
}

export interface BaselineJson {
  schema_version: string;
  keys: Record<string, number>;
}

function runCounts(
  diagnostics: DiagnosticsListInput,
  inputDigest?: string | null,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const diagnostic of toDiagnosticList(diagnostics)) {
    const key = contentKey(diagnostic, inputDigest);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export class Baseline {
  readonly schema_version: string;
  readonly keys: Record<string, number>;

  constructor(keys: Record<string, number> = {}, schemaVersion: string = SCHEMA_VERSION) {
    this.schema_version = schemaVersion;
    this.keys = {};
    for (const [key, count] of Object.entries(keys)) {
      if (typeof count === "number") {
        this.keys[key] = count;
      }
    }
  }

  static fromJson(json: string): Baseline {
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch (error) {
      throw new PreconoValidationError([
        { pointer: "", keyword: "type", message: `invalid JSON: ${(error as Error).message}` },
      ]);
    }
    return Baseline.fromObject(value);
  }

  static fromObject(value: unknown): Baseline {
    if (!isPlainObject(value) || !isPlainObject(value.keys)) {
      throw new PreconoValidationError([{ pointer: "", keyword: "type" }]);
    }
    const schemaVersion =
      typeof value.schema_version === "string" ? value.schema_version : SCHEMA_VERSION;
    return new Baseline(value.keys as Record<string, number>, schemaVersion);
  }

  toObject(): BaselineJson {
    return { schema_version: this.schema_version, keys: { ...this.keys } };
  }

  toJson(): string {
    return canonicalJson(this.toObject());
  }

  diff(diagnostics: DiagnosticsListInput, inputDigest?: string | null): BaselineDiff {
    const counts = runCounts(diagnostics, inputDigest);
    const baselineKeys = Object.keys(this.keys);
    const runKeys = Object.keys(counts);
    const diff: BaselineDiff = { new: [], resolved: [], unchanged: [], counts };
    for (const key of runKeys) {
      if (key in this.keys) {
        diff.unchanged.push(key);
      } else {
        diff.new.push(key);
      }
    }
    for (const key of baselineKeys) {
      if (!(key in counts)) {
        diff.resolved.push(key);
      }
    }
    diff.new.sort();
    diff.resolved.sort();
    diff.unchanged.sort();
    return diff;
  }

  update(diagnostics: DiagnosticsListInput, inputDigest?: string | null): Baseline {
    return new Baseline(runCounts(diagnostics, inputDigest), this.schema_version);
  }
}

/**
 * Escalate a diagnostic's severity one step per additional occurrence of the
 * same content key, capped at `error`.
 */
export function escalateMultiplicity(
  diagnostics: DiagnosticsListInput,
  inputDigest?: string | null,
): Diagnostic[] {
  const list = toDiagnosticList(diagnostics);
  const keys = list.map((diagnostic) => contentKey(diagnostic, inputDigest));
  const counts: Record<string, number> = {};
  for (const key of keys) {
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return list.map((diagnostic, index) => {
    const steps = counts[keys[index]] - 1;
    const current = SEVERITY_ORDER.indexOf(diagnostic.severity);
    const next = Math.min(SEVERITY_ORDER.length - 1, current + steps);
    if (next === current) {
      return diagnostic;
    }
    return { ...diagnostic, severity: SEVERITY_ORDER[next] };
  });
}

/**
 * Digest of a profile: lowercase hex SHA-256 of the RFC 8785 canonical JSON of
 * the profile object with the top-level `signature` member removed.
 */
export function profileDigest(profile: Record<string, unknown>): string {
  if (!isPlainObject(profile)) {
    throw new TypeError("profileDigest expects a profile object");
  }
  const material: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(profile)) {
    if (key === "signature") {
      continue;
    }
    material[key] = value;
  }
  return sha256Hex(canonicalJson(material));
}

export interface AttestationTool {
  name: string;
  version?: string;
}

/** Build an in-toto attestation Statement over a Diagnostics payload. */
export function attestation(
  diagnostics: Diagnostics | DiagnosticsListInput,
  tool: AttestationTool,
  inputDigest: string,
): Record<string, unknown> {
  const payload = normalizeDiagnosticsPayload(diagnostics);
  const serialized = diagnosticsToJson(payload);
  const subjectDigest = sha256Hex(canonicalJson(serialized));
  const contentKeys = payload.diagnostics
    .map((diagnostic) => contentKey(diagnostic))
    .sort();
  const predicateTool: Record<string, unknown> = { name: tool.name };
  if (tool.version !== undefined) {
    predicateTool.version = tool.version;
  }
  return {
    _type: "https://in-toto.io/Statement/v1",
    subject: [
      {
        name: "precono-diagnostics",
        digest: { sha256: subjectDigest },
      },
    ],
    predicateType: "https://precono.org/attestation/v1",
    predicate: {
      tool: predicateTool,
      schema_version: SCHEMA_VERSION,
      input_digest: { algorithm: "sha256", value: inputDigest },
      diagnostic_count: payload.diagnostics.length,
      content_keys: contentKeys,
    },
  };
}

