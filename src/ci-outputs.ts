/** CI-native outputs: GitHub Actions annotations, JUnit XML, Checkstyle XML and Code Climate JSON. */

import { canonicalJson } from "./canonical-json.js";
import type { Diagnostic } from "./diagnostic.js";
import {
  contentKey,
  type DiagnosticsListInput,
  toDiagnosticList,
} from "./derived.js";

function integer(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function githubEscapeMessage(message: string): string {
  return message
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

function githubEscapeProperty(value: string): string {
  return githubEscapeMessage(value)
    .replace(/:/g, "%3A")
    .replace(/,/g, "%2C");
}

/** Render diagnostics as GitHub Actions workflow commands (one line each). */
export function toGithubAnnotations(diagnostics: DiagnosticsListInput): string {
  let output = "";
  for (const diagnostic of toDiagnosticList(diagnostics)) {
    const command =
      diagnostic.severity === "error"
        ? "error"
        : diagnostic.severity === "warning"
          ? "warning"
          : "notice";
    const props: string[] = [];
    const location = diagnostic.location;
    if (location !== undefined && location.artifact !== undefined) {
      props.push(`file=${githubEscapeProperty(location.artifact)}`);
    }
    const start = location?.range?.start;
    const line = integer(start?.line);
    if (line !== undefined) {
      props.push(`line=${line}`);
    }
    const column = integer(start?.column);
    if (column !== undefined) {
      props.push(`col=${column}`);
    }
    props.push(`title=${githubEscapeProperty(diagnostic.code)}`);
    output += `::${command} ${props.join(",")}::${githubEscapeMessage(diagnostic.message)}\n`;
  }
  return output;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function junitLocation(diagnostic: Diagnostic): string {
  const location = diagnostic.location;
  if (
    location === undefined ||
    location.artifact === undefined ||
    location.artifact === ""
  ) {
    return "";
  }
  let text = location.artifact;
  const start = location.range?.start;
  const line = integer(start?.line);
  if (line !== undefined) {
    text += `:${line}`;
    const column = integer(start?.column);
    if (column !== undefined) {
      text += `:${column}`;
    }
  }
  return text;
}

/** Render diagnostics as a JUnit XML testsuite. */
export function toJunit(diagnostics: DiagnosticsListInput): string {
  const list = toDiagnosticList(diagnostics);
  const failures = list.filter(
    (diagnostic) => diagnostic.severity === "error",
  ).length;
  let output =
    `<testsuite name="precono" tests="${list.length}" failures="${failures}" skipped="${list.length - failures}">\n`;
  for (const diagnostic of list) {
    const artifact = diagnostic.location?.artifact;
    const classname =
      artifact !== undefined && artifact !== "" ? artifact : "precono";
    output += `  <testcase classname="${xmlEscape(classname)}" name="${xmlEscape(diagnostic.code)}">\n`;
    if (diagnostic.severity === "error") {
      output +=
        `    <failure message="${xmlEscape(diagnostic.message)}" type="${xmlEscape(diagnostic.severity)}">` +
        `${xmlEscape(junitLocation(diagnostic))}</failure>\n`;
    } else {
      output += `    <skipped message="${xmlEscape(diagnostic.message)}"/>\n`;
    }
    output += "  </testcase>\n";
  }
  output += "</testsuite>\n";
  return output;
}

/** Render diagnostics as a Checkstyle XML report (one `<file>` per diagnostic). */
export function toCheckstyle(diagnostics: DiagnosticsListInput): string {
  let output =
    '<?xml version="1.0" encoding="utf-8"?>\n<checkstyle version="4.3">\n';
  for (const diagnostic of toDiagnosticList(diagnostics)) {
    const location = diagnostic.location;
    const artifact = location?.artifact ?? "";
    output += `  <file name="${xmlEscape(artifact)}">\n`;
    const start = location?.range?.start;
    const line = integer(start?.line);
    const column = integer(start?.column);
    let error = "    <error";
    if (line !== undefined) {
      error += ` line="${line}"`;
    }
    if (column !== undefined) {
      error += ` column="${column}"`;
    }
    error +=
      ` severity="${xmlEscape(diagnostic.severity)}"` +
      ` message="${xmlEscape(diagnostic.message)}"` +
      ` source="precono.${xmlEscape(diagnostic.code)}" />\n`;
    output += error;
    output += "  </file>\n";
  }
  output += "</checkstyle>\n";
  return output;
}

/** Render diagnostics as a Code Climate issues JSON array plus newline. */
export function toCodeclimate(diagnostics: DiagnosticsListInput): string {
  const issues = toDiagnosticList(diagnostics).map((diagnostic) => {
    const location = diagnostic.location;
    const line = integer(location?.range?.start?.line) ?? 1;
    const severity =
      diagnostic.severity === "error"
        ? "major"
        : diagnostic.severity === "warning"
          ? "minor"
          : "info";
    return {
      type: "issue",
      check_name: diagnostic.code,
      description: diagnostic.message,
      categories: [diagnostic.severity === "error" ? "Bug" : "Style"],
      severity,
      location: {
        path: location?.artifact ?? "",
        lines: { begin: line, end: line },
      },
      fingerprint: contentKey(diagnostic),
    };
  });
  return `${canonicalJson(issues)}\n`;
}
