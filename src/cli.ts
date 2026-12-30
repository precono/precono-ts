#!/usr/bin/env node
/** Command-line interface for the Precono TypeScript runtime. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalJson } from "./canonical-json.js";
import type { DiagnosticsListInput } from "./derived.js";
import {
  type DiagnosticInput,
  diagnosticsToJson,
  parseDiagnostics,
} from "./diagnostics.js";
import { applyFixes } from "./fix-applier.js";
import { migrate } from "./migrate.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { schemaDir } from "./schema.js";
import {
  detectMessageTarget,
  isPlainObject,
  validate,
  validateProfile,
  validateWithRegistry,
  type RegistryValidationOptions,
} from "./validation.js";
import type { ValidationError } from "./validation-error.js";
import { SCHEMA_VERSION, VERSION } from "./version.js";

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const DEFAULT_IO: CliIO = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

class UsageError extends Error {}

class InvalidJsonError extends Error {
  readonly file: string;

  constructor(file: string, message: string) {
    super(`${file}: invalid JSON: ${message}`);
    this.name = "InvalidJsonError";
    this.file = file;
  }
}

const USAGE = `Usage: precono COMMAND [options]

Commands:
  validate      Validate Precono JSON documents against the schema
  canonicalize  Print RFC 8785 (JCS) canonical JSON of a JSON document
  collect       Collect Diagnostic messages into one Diagnostics payload
  fix           Apply machine-applicable fix edits to artifact files
  migrate       Migrate a 0.1/0.2 document to schema 0.3.0
  schema        List schema targets or print one embedded schema document
  version       Show the precono version

Options:
  -h, --help     Show this help
  -v, --version  Show the precono version

Run "precono COMMAND --help" for command-specific options.
`;

const VALIDATE_USAGE = `Usage: precono validate [--profile FILE]... [--registry FILE]... [--strict] FILE...

Validate Precono JSON documents against the schema. The document type is
detected from its fields, in order:
  diagnostics            -> Diagnostics
  severity / code        -> Diagnostic
  channel / timestamp    -> LogEvent
  name / (level+source)  -> Channel
  message                -> StreamEnvelope
  tool / input_digest    -> Provenance
  policy keys            -> Policy

Options:
  --profile FILE   Profile fragment JSON file (repeatable)
  --registry FILE  Profile-registry JSON file: a fragment, an array of
                   fragments, or a "profiles" map (repeatable)
  --strict         Enable strict code-lifecycle checks against profiles
  -h, --help       Show this help
`;

const COLLECT_USAGE = `Usage: precono collect --merge [--profile FILE]... [--registry FILE]... [--strict] [--output FILE] FILE...

Read JSON or JSONL inputs (bare messages, Diagnostics payloads or stream
envelopes), take all Diagnostic messages in input order, and write one
Diagnostics JSON payload.

Options:
  --merge          Merge the collected diagnostics (required)
  --profile FILE   Profile fragment JSON file (repeatable)
  --registry FILE  Profile-registry JSON file (repeatable)
  --strict         Enable strict code-lifecycle checks against profiles
  --output FILE    Write the Diagnostics payload to FILE instead of stdout
  -h, --help       Show this help
`;

const CANONICALIZE_USAGE = `Usage: precono canonicalize FILE

Print the RFC 8785 (JCS) canonical JSON of FILE.
`;

const FIX_USAGE = `Usage: precono fix [--unsafe] [--in-place] DIAGNOSTICS_FILE ARTIFACT_FILE...

Apply the fix edits in DIAGNOSTICS_FILE (a Diagnostics payload or a JSON
array of diagnostics) to the UTF-8 ARTIFACT_FILEs, then print the canonical
JSON result ({sources, applied, skipped}) plus a newline.

Options:
  --unsafe    Also apply edits whose fix applicability is "unsafe"
  --in-place  Rewrite each changed artifact file
  -h, --help  Show this help
`;

const MIGRATE_USAGE = `Usage: precono migrate FILE

Migrate a Precono 0.1/0.2 document (including legacy Location fields) to
schema 0.3.0 and print its RFC 8785 (JCS) canonical JSON plus a newline.
`;

const SCHEMA_USAGE = `Usage: precono schema [NAME]

List the schema target names, or print one embedded schema, enum, dictionary
or manifest document as JSON.
`;

interface SchemaManifest {
  schemas?: Record<string, string>;
  vocabulary?: { enums?: string; dictionary?: string };
}

function schemaRoot(): string {
  return path.resolve(schemaDir(), "..");
}

function readSchemaManifest(): SchemaManifest {
  const manifestPath = path.join(schemaRoot(), "manifest.json");
  return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as SchemaManifest;
}

function schemaTargetNames(): string[] {
  const manifest = readSchemaManifest();
  const names = Object.keys(manifest.schemas ?? {});
  for (const extra of ["enums", "dictionary_data", "manifest"]) {
    if (!names.includes(extra)) names.push(extra);
  }
  return names;
}

function schemaTargetPath(name: string, manifest: SchemaManifest): string | undefined {
  if (name === "manifest") return path.join(schemaRoot(), "manifest.json");
  if (name === "enums") {
    return path.join(schemaRoot(), manifest.vocabulary?.enums ?? "schema/enums.json");
  }
  if (name === "dictionary_data") {
    return path.join(
      schemaRoot(),
      manifest.vocabulary?.dictionary ?? "schema/dictionary.json",
    );
  }
  const relative = manifest.schemas?.[name];
  return relative === undefined ? undefined : path.join(schemaRoot(), relative);
}

function runSchema(argv: string[], io: CliIO): number {
  if (argv.includes("-h") || argv.includes("--help")) {
    io.stdout(SCHEMA_USAGE);
    return 0;
  }
  if (argv.length > 1) {
    io.stderr("precono schema: too many arguments\n");
    io.stderr(SCHEMA_USAGE);
    return 2;
  }
  const manifest = readSchemaManifest();
  const names = schemaTargetNames();
  const name = argv[0];
  if (name === undefined) {
    io.stdout(`${names.join("\n")}\n`);
    return 0;
  }
  const targetPath = schemaTargetPath(name, manifest);
  if (targetPath === undefined || !fs.existsSync(targetPath)) {
    io.stderr(`precono schema: unknown schema target ${JSON.stringify(name)}\n`);
    io.stderr(`available: ${names.join(", ")}\n`);
    return 2;
  }
  const text = fs.readFileSync(targetPath, "utf8");
  io.stdout(text.endsWith("\n") ? text : `${text}\n`);
  return 0;
}

/** Detect the Precono target of a JSON document (messages plus envelopes). */
const POLICY_KEYS = ["filter", "routing", "escalations", "suppressions", "sampling", "budget"];

const ENVELOPE_EXCLUDED_KEYS = ["diagnostics", "code", "severity", "name", "level", "source"];

export function detectDocumentTarget(document: unknown): string | null {
  if (!isPlainObject(document)) {
    return null;
  }
  if (
    isPlainObject(document.message) &&
    !ENVELOPE_EXCLUDED_KEYS.some((key) => key in document)
  ) {
    return "stream_envelope";
  }
  const messageTarget = detectMessageTarget(document);
  if (messageTarget !== undefined) {
    return messageTarget;
  }
  if ("tool" in document || "input_digest" in document) {
    return "provenance";
  }
  if (POLICY_KEYS.some((key) => key in document)) {
    return "policy";
  }
  return null;
}

function readFile(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new UsageError(`cannot read ${file}: ${(error as Error).message}`);
  }
}

function parseJsonFile(file: string): unknown {
  const content = readFile(file);
  try {
    return JSON.parse(content);
  } catch (error) {
    throw new InvalidJsonError(file, (error as Error).message);
  }
}

function profileFragments(document: unknown): unknown[] {
  if (Array.isArray(document)) {
    return document;
  }
  if (isPlainObject(document) && "profiles" in document) {
    const value = document.profiles;
    if (Array.isArray(value)) {
      return value;
    }
    if (isPlainObject(value)) {
      return Object.values(value);
    }
    return [document];
  }
  return [document];
}

function formatViolation(file: string, violation: ValidationError): string {
  const pointer = violation.pointer === "" ? "/" : violation.pointer;
  let line = `${file}: ${pointer} [${violation.keyword}]`;
  if (violation.message !== undefined) {
    line += ` ${violation.message}`;
  }
  return line;
}

interface ProfileLoadResult {
  profiles: unknown[];
  failed: boolean;
}

function loadProfiles(paths: string[], io: CliIO): ProfileLoadResult {
  const profiles: unknown[] = [];
  let failed = false;
  let parseOk = true;
  for (const file of paths) {
    let document: unknown;
    try {
      document = parseJsonFile(file);
    } catch (error) {
      if (error instanceof InvalidJsonError) {
        io.stderr(`${error.message}\n`);
        failed = true;
        parseOk = false;
        continue;
      }
      throw error;
    }
    for (const fragment of profileFragments(document)) {
      const violations = validateProfile(fragment);
      for (const violation of violations) {
        failed = true;
        io.stdout(`${formatViolation(file, violation)}\n`);
      }
      profiles.push(fragment);
    }
  }
  return { profiles: parseOk ? profiles : [], failed };
}

function validateDocument(
  document: unknown,
  target: string,
  profiles: unknown[],
  strict: boolean,
): ValidationError[] {
  const options: RegistryValidationOptions = { strict };
  if (profiles.length === 0) {
    return validate(target, document);
  }
  if (target === "diagnostics") {
    const errors = validate("diagnostics", document);
    const seen = new Set(errors.map((error) => `${error.pointer}|${error.keyword}`));
    const items =
      isPlainObject(document) && Array.isArray(document.diagnostics)
        ? document.diagnostics
        : [];
    items.forEach((item, index) => {
      for (const error of validateWithRegistry("diagnostic", item, profiles, options)) {
        const pointer = `/diagnostics/${index}${error.pointer}`;
        const key = `${pointer}|${error.keyword}`;
        if (!seen.has(key)) {
          seen.add(key);
          errors.push({ ...error, pointer });
        }
      }
    });
    return errors;
  }
  if (target === "stream_envelope") {
    const errors = validate("stream_envelope", document);
    const seen = new Set(errors.map((error) => `${error.pointer}|${error.keyword}`));
    const add = (error: ValidationError, prefix: string): void => {
      const pointer = `${prefix}${error.pointer}`;
      const keyword = error.keyword;
      const key = `${pointer}|${keyword}`;
      if (!seen.has(key)) {
        seen.add(key);
        errors.push({ ...error, pointer });
      }
    };
    if (isPlainObject(document) && isPlainObject(document.message)) {
      const message = document.message;
      const messageTarget = detectMessageTarget(message);
      if (messageTarget === "diagnostics") {
        const items = Array.isArray(message.diagnostics) ? message.diagnostics : [];
        items.forEach((item, index) => {
          for (const error of validateWithRegistry("diagnostic", item, profiles, options)) {
            add(error, `/message/diagnostics/${index}`);
          }
        });
      } else if (messageTarget !== undefined) {
        for (const error of validateWithRegistry(messageTarget, message, profiles, options)) {
          add(error, "/message");
        }
      }
    }
    return errors;
  }
  return validateWithRegistry(target, document, profiles, options);
}

interface ParsedCommonOptions {
  profilePaths: string[];
  registryPaths: string[];
  strict: boolean;
  help: boolean;
  files: string[];
  merge?: boolean;
  output?: string;
}

function parseOptions(
  args: string[],
  options: { allowMerge?: boolean; allowOutput?: boolean } = {},
): ParsedCommonOptions {
  const parsed: ParsedCommonOptions = {
    profilePaths: [],
    registryPaths: [],
    strict: false,
    help: false,
    files: [],
  };
  let index = 0;
  let positionalOnly = false;
  const takeValue = (flag: string, inline: string | undefined): string => {
    if (inline !== undefined) {
      return inline;
    }
    index += 1;
    if (index >= args.length) {
      throw new UsageError(`missing value for ${flag}`);
    }
    return args[index];
  };
  for (; index < args.length; index += 1) {
    const arg = args[index];
    if (positionalOnly || !arg.startsWith("-") || arg === "-") {
      parsed.files.push(arg);
      continue;
    }
    if (arg === "--") {
      positionalOnly = true;
      continue;
    }
    const equals = arg.indexOf("=");
    const flag = equals >= 0 ? arg.slice(0, equals) : arg;
    const inline = equals >= 0 ? arg.slice(equals + 1) : undefined;
    switch (flag) {
      case "-h":
      case "--help":
        parsed.help = true;
        break;
      case "--profile":
        parsed.profilePaths.push(takeValue(flag, inline));
        break;
      case "--registry":
        parsed.registryPaths.push(takeValue(flag, inline));
        break;
      case "--strict":
        if (inline !== undefined) {
          throw new UsageError(`--strict takes no value`);
        }
        parsed.strict = true;
        break;
      case "--merge":
        if (!options.allowMerge) {
          throw new UsageError(`unknown option: ${flag}`);
        }
        if (inline !== undefined) {
          throw new UsageError(`--merge takes no value`);
        }
        parsed.merge = true;
        break;
      case "--output":
        if (!options.allowOutput) {
          throw new UsageError(`unknown option: ${flag}`);
        }
        parsed.output = takeValue(flag, inline);
        break;
      default:
        throw new UsageError(`unknown option: ${arg}`);
    }
  }
  return parsed;
}

function runValidate(argv: string[], io: CliIO): number {
  let parsed: ParsedCommonOptions;
  try {
    parsed = parseOptions(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono validate: ${error.message}\n`);
      io.stderr(VALIDATE_USAGE);
      return 2;
    }
    throw error;
  }
  if (parsed.help) {
    io.stdout(VALIDATE_USAGE);
    return 0;
  }
  if (
    parsed.files.length === 0 &&
    parsed.profilePaths.length === 0 &&
    parsed.registryPaths.length === 0
  ) {
    io.stderr(VALIDATE_USAGE);
    return 2;
  }

  const profilePaths = [...parsed.profilePaths, ...parsed.registryPaths];
  let failed = false;
  let profiles: unknown[] = [];
  try {
    const loaded = loadProfiles(profilePaths, io);
    profiles = loaded.profiles;
    if (loaded.failed) failed = true;
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono validate: ${error.message}\n`);
      return 2;
    }
    throw error;
  }

  for (const file of parsed.files) {
    let document: unknown;
    try {
      document = parseJsonFile(file);
    } catch (error) {
      if (error instanceof InvalidJsonError) {
        io.stderr(`${error.message}\n`);
        failed = true;
        continue;
      }
      if (error instanceof UsageError) {
        io.stderr(`precono validate: ${error.message}\n`);
        return 2;
      }
      throw error;
    }
    const target = detectDocumentTarget(document);
    if (target === null) {
      io.stderr(`${file}: cannot determine Precono message type\n`);
      failed = true;
      continue;
    }
    const violations = validateDocument(document, target, profiles, parsed.strict);
    if (violations.length > 0) {
      failed = true;
      for (const violation of violations) {
        io.stdout(`${formatViolation(file, violation)}\n`);
      }
    }
  }
  return failed ? 1 : 0;
}

function runCanonicalize(argv: string[], io: CliIO): number {
  let parsed: ParsedCommonOptions;
  try {
    parsed = parseOptions(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono canonicalize: ${error.message}\n`);
      io.stderr(CANONICALIZE_USAGE);
      return 2;
    }
    throw error;
  }
  if (parsed.help) {
    io.stdout(CANONICALIZE_USAGE);
    return 0;
  }
  if (parsed.files.length !== 1) {
    io.stderr(CANONICALIZE_USAGE);
    return 2;
  }
  const file = parsed.files[0];
  let document: unknown;
  try {
    document = parseJsonFile(file);
  } catch (error) {
    if (error instanceof InvalidJsonError) {
      io.stderr(`${error.message}\n`);
      return 1;
    }
    if (error instanceof UsageError) {
      io.stderr(`precono canonicalize: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
  io.stdout(`${canonicalJson(document)}\n`);
  return 0;
}

function parseInputDocuments(file: string): unknown[] {
  const content = readFile(file);
  if (content.trim() === "") {
    return [];
  }
  try {
    return [JSON.parse(content)];
  } catch (wholeError) {
    const documents: unknown[] = [];
    let sawLine = false;
    for (const line of content.split(/\r?\n/)) {
      if (line.trim() === "") continue;
      sawLine = true;
      try {
        documents.push(JSON.parse(line));
      } catch {
        throw new InvalidJsonError(file, (wholeError as Error).message);
      }
    }
    if (!sawLine) {
      throw new InvalidJsonError(file, (wholeError as Error).message);
    }
    return documents;
  }
}

function collectDiagnostics(document: unknown, target: string): unknown[] {
  if (target === "diagnostic") {
    return [document];
  }
  if (target === "diagnostics") {
    return isPlainObject(document) && Array.isArray(document.diagnostics)
      ? document.diagnostics
      : [];
  }
  if (target === "stream_envelope" && isPlainObject(document)) {
    const message = document.message;
    if (!isPlainObject(message)) return [];
    const messageTarget = detectMessageTarget(message);
    if (messageTarget === "diagnostic") return [message];
    if (messageTarget === "diagnostics" && Array.isArray(message.diagnostics)) {
      return message.diagnostics;
    }
  }
  return [];
}

function runCollect(argv: string[], io: CliIO): number {
  let parsed: ParsedCommonOptions;
  try {
    parsed = parseOptions(argv, { allowMerge: true, allowOutput: true });
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono collect: ${error.message}\n`);
      io.stderr(COLLECT_USAGE);
      return 2;
    }
    throw error;
  }
  if (parsed.help) {
    io.stdout(COLLECT_USAGE);
    return 0;
  }
  if (parsed.merge !== true || parsed.files.length === 0) {
    io.stderr(COLLECT_USAGE);
    return 2;
  }

  const profilePaths = [...parsed.profilePaths, ...parsed.registryPaths];
  let failed = false;
  let profiles: unknown[] = [];
  try {
    const loaded = loadProfiles(profilePaths, io);
    profiles = loaded.profiles;
    if (loaded.failed) failed = true;
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono collect: ${error.message}\n`);
      return 2;
    }
    throw error;
  }

  const collected: unknown[] = [];
  for (const file of parsed.files) {
    let documents: unknown[];
    try {
      documents = parseInputDocuments(file);
    } catch (error) {
      if (error instanceof InvalidJsonError) {
        io.stderr(`${error.message}\n`);
        failed = true;
        continue;
      }
      if (error instanceof UsageError) {
        io.stderr(`precono collect: ${error.message}\n`);
        return 2;
      }
      throw error;
    }
    for (const document of documents) {
      const target = detectDocumentTarget(document);
      if (target === null) {
        io.stderr(`${file}: cannot determine Precono message type\n`);
        failed = true;
        continue;
      }
      const violations = validateDocument(document, target, profiles, parsed.strict);
      if (violations.length > 0) {
        failed = true;
        for (const violation of violations) {
          io.stdout(`${formatViolation(file, violation)}\n`);
        }
        continue;
      }
      collected.push(...collectDiagnostics(document, target));
    }
  }

  if (failed) {
    return 1;
  }

  const payload = parseDiagnostics({
    schema_version: SCHEMA_VERSION,
    diagnostics: collected,
  });
  const text = `${canonicalJson(diagnosticsToJson(payload))}\n`;
  if (parsed.output !== undefined) {
    try {
      fs.writeFileSync(parsed.output, text, "utf8");
    } catch (error) {
      io.stderr(`precono collect: cannot write ${parsed.output}: ${(error as Error).message}\n`);
      return 2;
    }
  } else {
    io.stdout(text);
  }
  return failed ? 1 : 0;
}

interface FixOptions {
  unsafe: boolean;
  inPlace: boolean;
  help: boolean;
  files: string[];
}

function parseFixOptions(argv: string[]): FixOptions {
  const parsed: FixOptions = {
    unsafe: false,
    inPlace: false,
    help: false,
    files: [],
  };
  let positionalOnly = false;
  for (const arg of argv) {
    if (positionalOnly || !arg.startsWith("-") || arg === "-") {
      parsed.files.push(arg);
      continue;
    }
    if (arg === "--") {
      positionalOnly = true;
      continue;
    }
    const equals = arg.indexOf("=");
    const flag = equals >= 0 ? arg.slice(0, equals) : arg;
    const inline = equals >= 0 ? arg.slice(equals + 1) : undefined;
    switch (flag) {
      case "-h":
      case "--help":
        parsed.help = true;
        break;
      case "--unsafe":
        if (inline !== undefined) throw new UsageError("--unsafe takes no value");
        parsed.unsafe = true;
        break;
      case "--in-place":
        if (inline !== undefined) throw new UsageError("--in-place takes no value");
        parsed.inPlace = true;
        break;
      default:
        throw new UsageError(`unknown option: ${arg}`);
    }
  }
  return parsed;
}

function runFix(argv: string[], io: CliIO): number {
  let parsed: FixOptions;
  try {
    parsed = parseFixOptions(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono fix: ${error.message}\n`);
      io.stderr(FIX_USAGE);
      return 2;
    }
    throw error;
  }
  if (parsed.help) {
    io.stdout(FIX_USAGE);
    return 0;
  }
  if (parsed.files.length < 2) {
    io.stderr(FIX_USAGE);
    return 2;
  }
  const [diagnosticsFile, ...artifactFiles] = parsed.files;

  let document: unknown;
  try {
    document = parseJsonFile(diagnosticsFile);
  } catch (error) {
    if (error instanceof InvalidJsonError) {
      io.stderr(`${error.message}\n`);
      return 1;
    }
    if (error instanceof UsageError) {
      io.stderr(`precono fix: ${error.message}\n`);
      return 2;
    }
    throw error;
  }

  let diagnosticsInput: DiagnosticsListInput;
  if (Array.isArray(document)) {
    diagnosticsInput = document as DiagnosticInput[];
  } else if (isPlainObject(document) && Array.isArray(document.diagnostics)) {
    diagnosticsInput = document as { diagnostics?: unknown };
  } else {
    io.stderr(
      `${diagnosticsFile}: expected a Diagnostics payload or an array of diagnostics\n`,
    );
    return 1;
  }

  const sources: Record<string, string> = {};
  try {
    for (const file of artifactFiles) {
      sources[file] = readFile(file);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono fix: ${error.message}\n`);
      return 2;
    }
    throw error;
  }

  let result;
  try {
    result = applyFixes(sources, diagnosticsInput, parsed.unsafe);
  } catch (error) {
    if (error instanceof PreconoValidationError) {
      io.stderr(`${diagnosticsFile}: ${error.message}\n`);
      return 1;
    }
    throw error;
  }

  io.stdout(`${canonicalJson(result)}\n`);
  if (parsed.inPlace) {
    for (const file of artifactFiles) {
      const updated = result.sources[file];
      if (updated === undefined || updated === sources[file]) {
        continue;
      }
      try {
        fs.writeFileSync(file, updated, "utf8");
      } catch (error) {
        io.stderr(`precono fix: cannot write ${file}: ${(error as Error).message}\n`);
        return 2;
      }
    }
  }
  return 0;
}

function runMigrate(argv: string[], io: CliIO): number {
  let help = false;
  const files: string[] = [];
  let positionalOnly = false;
  try {
    for (const arg of argv) {
      if (positionalOnly || !arg.startsWith("-") || arg === "-") {
        files.push(arg);
        continue;
      }
      if (arg === "--") {
        positionalOnly = true;
        continue;
      }
      if (arg === "-h" || arg === "--help") {
        help = true;
        continue;
      }
      throw new UsageError(`unknown option: ${arg}`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`precono migrate: ${error.message}\n`);
      io.stderr(MIGRATE_USAGE);
      return 2;
    }
    throw error;
  }
  if (help) {
    io.stdout(MIGRATE_USAGE);
    return 0;
  }
  if (files.length !== 1) {
    io.stderr(MIGRATE_USAGE);
    return 2;
  }
  let document: unknown;
  try {
    document = parseJsonFile(files[0]);
  } catch (error) {
    if (error instanceof InvalidJsonError) {
      io.stderr(`${error.message}\n`);
      return 1;
    }
    if (error instanceof UsageError) {
      io.stderr(`precono migrate: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
  io.stdout(`${canonicalJson(migrate(document))}\n`);
  return 0;
}

/** Run the CLI with arguments (without `node` / script path) and return the exit code. */
export function runCli(argv: string[], io: CliIO = DEFAULT_IO): number {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case "-h":
    case "--help":
      io.stdout(USAGE);
      return 0;
    case "-v":
    case "--version":
    case "version":
      io.stdout(`${VERSION}\n`);
      return 0;
    case "schema":
      return runSchema(rest, io);
    case "validate":
      return runValidate(rest, io);
    case "canonicalize":
      return runCanonicalize(rest, io);
    case "collect":
      return runCollect(rest, io);
    case "fix":
      return runFix(rest, io);
    case "migrate":
      return runMigrate(rest, io);
    default:
      io.stderr(`precono: unknown command: ${command}\n`);
      io.stderr(USAGE);
      return 2;
  }
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  path.resolve(invokedPath) === fileURLToPath(import.meta.url)
) {
  process.exitCode = runCli(process.argv.slice(2));
}
