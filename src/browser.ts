/**
 * Browser/edge entry for the Precono TypeScript runtime.
 *
 * Same API as the main entry, with the 0.3.0 schema documents embedded at
 * build time and no Node built-ins (`node:fs`, `node:path`, `node:url`,
 * `node:crypto`) in the module graph.
 */

import "./schema-embedded.js";

export { VERSION, SCHEMA_VERSION } from "./version.js";
export {
  APPLICABILITIES,
  CLASSIFICATIONS,
  LEVELS,
  SEVERITIES,
  STATUSES,
  type Applicability,
  type Classification,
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
  schemaVersion,
} from "./schema-core.js";
export {
  detectMessageTarget,
  isPlainObject,
  jsonTypeMatches,
  resolveCodeInProfile,
  validate,
  validateProfile,
  validateWithRegistry,
  type MessageTarget,
  type RegistryValidationOptions,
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
  FIX_EDIT_KNOWN_KEYS,
  FIX_KNOWN_KEYS,
  type Fix,
  type FixEdit,
  parseFix,
  fixToJson,
} from "./fix.js";
export {
  PROVENANCE_KNOWN_KEYS,
  PROVENANCE_TOOL_KNOWN_KEYS,
  type Provenance,
  type ProvenanceInputDigest,
  type ProvenanceTool,
  parseProvenance,
  provenanceToJson,
} from "./provenance.js";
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
export {
  type MessageInput,
  type MessageModel,
  isMessageModel,
  messageToJson,
  normalizeMessage,
  parseMessage,
} from "./message.js";
export {
  STREAM_ENVELOPE_KNOWN_KEYS,
  type StreamEnvelope,
  parseStreamEnvelope,
  streamEnvelopeToJson,
} from "./stream-envelope.js";
export {
  type EncodeStreamOptions,
  correlationIdFromEnv,
  decodeStream,
  encodeStream,
  sinkFromEnv,
} from "./stream.js";
export {
  type DocumentsMap,
  type DiagnosticsPayload,
  toLsp,
  toLspCodeActions,
  toOtlp,
  toSarif,
} from "./projections.js";
export {
  type AttestationTool,
  type BaselineDiff,
  type BaselineJson,
  type DiagnosticsListInput,
  Baseline,
  attestation,
  contentKey,
  escalateMultiplicity,
  filterByArtifacts,
  profileDigest,
} from "./derived.js";
export {
  type Policy,
  type PolicyBudget,
  type PolicyDecision,
  type PolicyEscalation,
  type PolicyFilterRule,
  type PolicyReason,
  type PolicyRoutingRule,
  type PolicySampling,
  type PolicySuppression,
  applyPolicy,
  evaluatePolicy,
  parseFilter,
  parsePolicy,
  parseRouting,
  policyToJson,
} from "./policy.js";
export {
  REDACTED,
  classificationRank,
  classificationWithin,
  mostRestrictiveClassification,
  redactChannel,
  redactDiagnostic,
  redactLogEvent,
  redactMessage,
  resolveMessageClassification,
  restrictSinks,
  sinkAllowsClassification,
  sinkScheme,
} from "./classification.js";
export { Registry, describeProfile, type ProfileDescription } from "./registry.js";
export { type ProfileTrust, negotiateSchema, profileTrust } from "./federation.js";
export { type ApplyFixesResult, applyFixes } from "./fix-applier.js";
export { toAgentContext } from "./agent-context.js";
export { migrate } from "./migrate.js";
export { fromSarif } from "./sarif-import.js";
export {
  toCheckstyle,
  toCodeclimate,
  toGithubAnnotations,
  toJunit,
} from "./ci-outputs.js";
export { sha256Hex } from "./sha256.js";
