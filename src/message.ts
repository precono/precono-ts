/** Message dispatch helpers shared by streams, policies and derived functions. */

import { Channel, channelToJson, parseChannel } from "./channel.js";
import { Diagnostic, diagnosticToJson, parseDiagnostic } from "./diagnostic.js";
import { Diagnostics, diagnosticsToJson, parseDiagnostics } from "./diagnostics.js";
import { LogEvent, logEventToJson, parseLogEvent } from "./log-event.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { detectMessageTarget, isPlainObject } from "./validation.js";

/** Any Precono message model. */
export type MessageModel = Diagnostic | Channel | LogEvent | Diagnostics;

/** A message model or its plain JSON object form. */
export type MessageInput = MessageModel | Record<string, unknown>;

/** True when `value` is a parsed Diagnostic model. */
export function isDiagnosticModel(value: unknown): value is Diagnostic {
  return (
    isPlainObject(value) &&
    isPlainObject(value.unmapped) &&
    typeof value.schema_version === "string" &&
    typeof value.code === "string" &&
    !("@context" in value) &&
    !("@type" in value) &&
    !("@id" in value)
  );
}

/** True when `value` is a parsed Diagnostics model. */
export function isDiagnosticsModel(value: unknown): value is Diagnostics {
  return (
    isPlainObject(value) &&
    Array.isArray(value.diagnostics) &&
    isPlainObject(value.unmapped) &&
    typeof value.schema_version === "string" &&
    !("@context" in value) &&
    !("@type" in value) &&
    !("@id" in value)
  );
}

/** True when `value` is a parsed LogEvent model. */
export function isLogEventModel(value: unknown): value is LogEvent {
  return (
    isPlainObject(value) &&
    isPlainObject(value.unmapped) &&
    typeof value.schema_version === "string" &&
    typeof value.channel === "string" &&
    !("@context" in value) &&
    !("@type" in value) &&
    !("@id" in value)
  );
}

/** True when `value` is a parsed Channel model. */
export function isChannelModel(value: unknown): value is Channel {
  return (
    isPlainObject(value) &&
    isPlainObject(value.unmapped) &&
    typeof value.schema_version === "string" &&
    typeof value.name === "string" &&
    !("@context" in value) &&
    !("@type" in value) &&
    !("@id" in value)
  );
}

/** True when `value` is one of the runtime's parsed message models. */
export function isMessageModel(value: unknown): value is MessageModel {
  return (
    isPlainObject(value) &&
    isPlainObject(value.unmapped) &&
    typeof value.schema_version === "string" &&
    !("@context" in value) &&
    !("@type" in value) &&
    !("@id" in value)
  );
}

/** Parse a plain JSON message into its model, dispatching on its fields. */
export function parseMessage(value: unknown): MessageModel {
  const target = detectMessageTarget(value);
  switch (target) {
    case "diagnostic":
      return parseDiagnostic(value);
    case "log_event":
      return parseLogEvent(value);
    case "diagnostics":
      return parseDiagnostics(value);
    case "channel":
      return parseChannel(value);
    default:
      throw new PreconoValidationError([{ pointer: "", keyword: "type" }]);
  }
}

/** Return `value` as a message model, parsing plain JSON objects. */
export function normalizeMessage(value: unknown): MessageModel {
  return isMessageModel(value) ? value : parseMessage(value);
}

/** Serialize a message model (or plain JSON object) back to its JSON form. */
export function messageToJson(message: MessageInput): Record<string, unknown> {
  if (!isMessageModel(message)) {
    return messageToJson(parseMessage(message));
  }
  if ("diagnostics" in message && Array.isArray((message as Diagnostics).diagnostics)) {
    return diagnosticsToJson(message as Diagnostics);
  }
  if ("severity" in message || "code" in message) {
    return diagnosticToJson(message as Diagnostic);
  }
  if ("channel" in message) {
    return logEventToJson(message as LogEvent);
  }
  return channelToJson(message as Channel);
}
