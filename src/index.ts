/** Precono TypeScript runtime — schema-driven diagnostics and logging channels. */

export { VERSION, SCHEMA_VERSION } from "./version.js";
export {
  LEVELS,
  SEVERITIES,
  STATUSES,
  type Level,
  type Severity,
  type Status,
} from "./enums.js";
export type { ValidationError } from "./validation-error.js";
export { PreconoValidationError } from "./precono-validation-error.js";
export {
  SCHEMA_FILES,
  documentFor,
  documents,
  enumValues,
  enumsDocument,
  resolveRef,
  schemaDir,
  schemaVersion,
} from "./schema.js";
export {
  isPlainObject,
  jsonTypeMatches,
  validate,
  validateProfile,
  validateWithRegistry,
} from "./validation.js";
export { type Position, parsePosition, positionToJson } from "./position.js";
export { type Range, parseRange, rangeToJson } from "./range.js";
export { type Location, parseLocation, locationToJson } from "./location.js";
export { canonicalJson } from "./canonical-json.js";
export {
  type RelatedDiagnostic,
  parseRelatedDiagnostic,
  relatedDiagnosticToJson,
} from "./related-diagnostic.js";
export {
  DIAGNOSTIC_KNOWN_KEYS,
  type Diagnostic,
  parseDiagnostic,
  diagnosticToJson,
} from "./diagnostic.js";
export {
  DIAGNOSTICS_KNOWN_KEYS,
  type DiagnosticInput,
  type Diagnostics,
  type DiagnosticsInput,
  parseDiagnostics,
  diagnosticsToJson,
  diagnosticsToJsonl,
  parseDiagnosticsJsonl,
} from "./diagnostics.js";
export { type Channel, parseChannel, channelToJson } from "./channel.js";
export {
  type LogEvent,
  type LogEventInput,
  parseLogEvent,
  logEventToJson,
  logEventToJsonl,
  parseLogEventJsonl,
} from "./log-event.js";
export { Registry } from "./registry.js";
