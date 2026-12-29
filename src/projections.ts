/** Export projections: SARIF 2.1.0, LSP diagnostics/code actions and OTLP logs. */

import { contentKey } from "./derived.js";
import { Diagnostic } from "./diagnostic.js";
import { Diagnostics, parseDiagnostics } from "./diagnostics.js";
import type { Severity } from "./enums.js";
import { Position } from "./position.js";
import { Range } from "./range.js";
import { isDiagnosticsModel } from "./message.js";

export type DiagnosticsPayload = Diagnostics | Record<string, unknown>;

function payloadDiagnostics(diagnostics: DiagnosticsPayload): Diagnostic[] {
  if (isDiagnosticsModel(diagnostics)) {
    return diagnostics.diagnostics;
  }
  return parseDiagnostics(diagnostics).diagnostics;
}

type Region = Record<string, number>;

function sarifRegion(range: Range): Region | undefined {
  const region: Region = {};
  if (range.start.line !== undefined) region.startLine = range.start.line;
  if (range.start.column !== undefined) region.startColumn = range.start.column;
  if (range.end.line !== undefined) region.endLine = range.end.line;
  if (range.end.column !== undefined) region.endColumn = range.end.column;
  return Object.keys(region).length > 0 ? region : undefined;
}

const SARIF_LEVEL: Record<Severity, string> = {
  error: "error",
  warning: "warning",
  info: "note",
  hint: "note",
};

/** Project a Diagnostics payload to a SARIF 2.1.0 log. */
export function toSarif(diagnostics: DiagnosticsPayload): Record<string, unknown> {
  const list = payloadDiagnostics(diagnostics);
  const rules: Array<Record<string, unknown>> = [];
  const seenCodes = new Set<string>();
  for (const diagnostic of list) {
    if (seenCodes.has(diagnostic.code)) continue;
    seenCodes.add(diagnostic.code);
    rules.push({
      id: diagnostic.code,
      shortDescription: { text: diagnostic.message },
    });
  }

  const results = list.map((diagnostic) => {
    const result: Record<string, unknown> = {
      ruleId: diagnostic.code,
      level: SARIF_LEVEL[diagnostic.severity],
      message: { text: diagnostic.message },
      partialFingerprints: { "precono/v1": contentKey(diagnostic) },
    };
    const location = diagnostic.location;
    if (location !== undefined) {
      const physicalLocation: Record<string, unknown> = {};
      if (location.artifact !== undefined) {
        physicalLocation.artifactLocation = { uri: location.artifact };
      }
      if (location.range !== undefined) {
        const region = sarifRegion(location.range);
        if (region !== undefined) {
          physicalLocation.region = region;
        }
      }
      result.locations = [{ physicalLocation }];
    }
    if (diagnostic.fix !== undefined) {
      const artifactChanges: Array<Record<string, unknown>> = [];
      for (const edit of diagnostic.fix.edits) {
        const artifact = edit.location.artifact ?? diagnostic.location?.artifact;
        if (artifact === undefined) continue;
        const replacement: Record<string, unknown> = {
          insertedContent: { text: edit.replacement ?? "" },
        };
        const deletedRegion =
          edit.location.range === undefined ? undefined : sarifRegion(edit.location.range);
        if (deletedRegion !== undefined) {
          replacement.deletedRegion = deletedRegion;
        }
        artifactChanges.push({
          artifactLocation: { uri: artifact },
          replacements: [replacement],
        });
      }
      if (artifactChanges.length > 0) {
        result.fixes = [{ artifactChanges }];
      }
    }
    return result;
  });

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "precono",
            informationUri: "https://www.precono.org",
            rules,
          },
        },
        results,
      },
    ],
  };
}

interface LspPosition {
  line: number;
  character: number;
}

interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export type DocumentsMap = Record<string, string>;

function positionFromOffset(text: string, offset: number): LspPosition {
  const normalised = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let line = 0;
  let character = 0;
  let seen = 0;
  for (const scalar of normalised) {
    if (seen >= offset) break;
    seen += 1;
    if (scalar === "\n") {
      line += 1;
      character = 0;
    } else {
      character += scalar.length;
    }
  }
  return { line, character };
}

function lspPosition(position: Position, document: string | undefined): LspPosition {
  if (document !== undefined && position.offset !== undefined) {
    return positionFromOffset(document, position.offset);
  }
  if (position.line !== undefined) {
    return { line: position.line - 1, character: (position.column ?? 1) - 1 };
  }
  return { line: 0, character: 0 };
}

function lspRange(range: Range, document: string | undefined): LspRange {
  return {
    start: lspPosition(range.start, document),
    end: lspPosition(range.end, document),
  };
}

const LSP_SEVERITY: Record<Severity, number> = {
  error: 1,
  warning: 2,
  info: 3,
  hint: 4,
};

/** Project a Diagnostics payload to LSP 3.17 Diagnostic objects. */
export function toLsp(
  diagnostics: DiagnosticsPayload,
  documents: DocumentsMap = {},
): Array<Record<string, unknown>> {
  const results: Array<Record<string, unknown>> = [];
  for (const diagnostic of payloadDiagnostics(diagnostics)) {
    const location = diagnostic.location;
    if (location === undefined || location.range === undefined) {
      continue;
    }
    const document =
      location.artifact !== undefined ? documents[location.artifact] : undefined;
    results.push({
      range: lspRange(location.range, document),
      severity: LSP_SEVERITY[diagnostic.severity],
      code: diagnostic.code,
      source: diagnostic.source,
      message: diagnostic.message,
    });
  }
  return results;
}

/** Project fixes to LSP quick-fix code actions. */
export function toLspCodeActions(
  diagnostics: DiagnosticsPayload,
  documents: DocumentsMap = {},
): Array<Record<string, unknown>> {
  const actions: Array<Record<string, unknown>> = [];
  for (const diagnostic of payloadDiagnostics(diagnostics)) {
    if (diagnostic.fix === undefined) continue;
    const changes: Record<string, Array<Record<string, unknown>>> = {};
    const artifactOrder: string[] = [];
    for (const edit of diagnostic.fix.edits) {
      const artifact = edit.location.artifact;
      const range = edit.location.range;
      if (artifact === undefined || range === undefined) continue;
      if (!(artifact in changes)) {
        changes[artifact] = [];
        artifactOrder.push(artifact);
      }
      changes[artifact].push({
        range: lspRange(range, documents[artifact]),
        newText: edit.replacement ?? "",
      });
    }
    if (artifactOrder.length === 0) continue;
    const ordered: Record<string, Array<Record<string, unknown>>> = {};
    for (const artifact of artifactOrder) {
      ordered[artifact] = changes[artifact];
    }
    actions.push({
      title: `Apply fix for ${diagnostic.code}`,
      kind: "quickfix",
      edit: { changes: ordered },
    });
  }
  return actions;
}

interface OtlpAttribute {
  key: string;
  value: Record<string, string>;
}

function stringAttribute(key: string, value: string): OtlpAttribute {
  return { key, value: { stringValue: value } };
}

function intAttribute(key: string, value: number): OtlpAttribute {
  return { key, value: { intValue: String(value) } };
}

const OTLP_SEVERITY: Record<Severity, [number, string]> = {
  error: [17, "ERROR"],
  warning: [13, "WARN"],
  info: [9, "INFO"],
  hint: [5, "DEBUG"],
};

/** Project a Diagnostics payload to OTLP JSON logs. */
export function toOtlp(diagnostics: DiagnosticsPayload): Record<string, unknown> {
  const logRecords = payloadDiagnostics(diagnostics).map((diagnostic) => {
    const [severityNumber, severityText] = OTLP_SEVERITY[diagnostic.severity];
    const attributes: OtlpAttribute[] = [
      stringAttribute("precono.code", diagnostic.code),
      stringAttribute("precono.severity", diagnostic.severity),
      stringAttribute("precono.source", diagnostic.source),
    ];
    if (diagnostic.correlation_id !== undefined) {
      attributes.push(stringAttribute("precono.correlation_id", diagnostic.correlation_id));
    }
    const location = diagnostic.location;
    if (location !== undefined) {
      if (location.artifact !== undefined) {
        attributes.push(stringAttribute("precono.location.artifact", location.artifact));
      }
      if (location.pointer !== undefined) {
        attributes.push(stringAttribute("precono.location.pointer", location.pointer));
      }
      if (location.pointer_scheme !== undefined) {
        attributes.push(stringAttribute("precono.location.pointer_scheme", location.pointer_scheme));
      }
      if (location.symbol !== undefined) {
        attributes.push(stringAttribute("precono.location.symbol", location.symbol));
      }
      if (location.range !== undefined) {
        for (const end of ["start", "end"] as const) {
          const position = location.range[end];
          if (position.offset !== undefined) {
            attributes.push(intAttribute(`precono.location.range.${end}.offset`, position.offset));
          }
          if (position.line !== undefined) {
            attributes.push(intAttribute(`precono.location.range.${end}.line`, position.line));
          }
          if (position.column !== undefined) {
            attributes.push(intAttribute(`precono.location.range.${end}.column`, position.column));
          }
        }
      }
    }
    return {
      severityNumber,
      severityText,
      body: { stringValue: diagnostic.message },
      attributes,
    };
  });

  return {
    resourceLogs: [
      {
        resource: {
          attributes: [stringAttribute("service.name", "precono")],
        },
        scopeLogs: [
          {
            scope: { name: "precono" },
            logRecords,
          },
        ],
      },
    ],
  };
}
