/** Data-classification label resolution, redaction and sink restriction. */

import { Channel, parseChannel } from "./channel.js";
import { Diagnostic, parseDiagnostic } from "./diagnostic.js";
import { DiagnosticInput, Diagnostics } from "./diagnostics.js";
import { CLASSIFICATIONS, type Classification } from "./enums.js";
import { LogEvent, LogEventInput, parseLogEvent } from "./log-event.js";
import {
  MessageInput,
  MessageModel,
  isChannelModel,
  isDiagnosticModel,
  isLogEventModel,
  normalizeMessage,
} from "./message.js";
import { isPlainObject } from "./validation.js";

/** Replacement marker written over values above the allowed classification. */
export const REDACTED = "[redacted]";

const RANK: Record<Classification, number> = {
  public: 0,
  internal: 1,
  private: 2,
  secret: 3,
};

/** Rank of a classification label (public 0 … secret 3). */
export function classificationRank(label: Classification): number {
  if (!(label in RANK)) {
    throw new TypeError(`unknown classification label: ${JSON.stringify(label)}`);
  }
  return RANK[label];
}

/**
 * Resolve the most restrictive label among `labels`
 * (`public < internal < private < secret`). Undefined/null labels are ignored;
 * returns undefined when no label is given.
 */
export function mostRestrictiveClassification(
  ...labels: Array<Classification | null | undefined>
): Classification | undefined {
  let winner: Classification | undefined;
  for (const label of labels) {
    if (label === undefined || label === null) continue;
    if (!(label in RANK)) {
      throw new TypeError(`unknown classification label: ${JSON.stringify(label)}`);
    }
    if (winner === undefined || RANK[label] > RANK[winner]) {
      winner = label;
    }
  }
  return winner;
}

function ensureDiagnostic(value: DiagnosticInput): Diagnostic {
  return isDiagnosticModel(value) ? value : parseDiagnostic(value);
}

function ensureLogEvent(value: LogEventInput): LogEvent {
  return isLogEventModel(value) ? value : parseLogEvent(value);
}

function ensureChannel(value: Channel | Record<string, unknown>): Channel {
  return isChannelModel(value) ? value : parseChannel(value);
}

interface ExtensionDeclarations {
  extensions: Map<string, Record<string, unknown>>;
  channels: Map<string, Record<string, unknown>>;
}

function declarationsFrom(profiles: unknown[]): ExtensionDeclarations {
  const extensions = new Map<string, Record<string, unknown>>();
  const channels = new Map<string, Record<string, unknown>>();
  for (const profile of profiles) {
    if (!isPlainObject(profile)) continue;
    if (isPlainObject(profile.extensions)) {
      for (const [key, declaration] of Object.entries(profile.extensions)) {
        if (isPlainObject(declaration)) extensions.set(key, declaration);
      }
    }
    if (Array.isArray(profile.channels)) {
      for (const channel of profile.channels) {
        if (isPlainObject(channel) && typeof channel.name === "string") {
          channels.set(channel.name, channel);
        }
      }
    }
  }
  return { extensions, channels };
}

function declaredLabel(
  declaration: Record<string, unknown> | undefined,
): Classification | undefined {
  if (declaration === undefined) return undefined;
  const label = declaration.classification;
  return typeof label === "string" && (CLASSIFICATIONS as readonly string[]).includes(label)
    ? (label as Classification)
    : undefined;
}

function extensionLabels(
  keys: Iterable<string>,
  declarations: ExtensionDeclarations,
): Array<Classification | undefined> {
  const labels: Array<Classification | undefined> = [];
  for (const key of keys) {
    labels.push(declaredLabel(declarations.extensions.get(key)));
  }
  return labels;
}

/**
 * Resolve the classification in scope for a message: its own label plus any
 * labels declared by profiles for the channel or extension attributes it
 * carries. The most restrictive label wins.
 */
export function resolveMessageClassification(
  message: MessageInput,
  profiles: unknown[] = [],
): Classification | undefined {
  const model: MessageModel = normalizeMessage(message);
  const declarations = declarationsFrom(profiles);
  const labels: Array<Classification | undefined> = [];

  if ("diagnostics" in model && Array.isArray((model as Diagnostics).diagnostics)) {
    for (const diagnostic of (model as Diagnostics).diagnostics) {
      labels.push(resolveMessageClassification(diagnostic, profiles));
    }
    return mostRestrictiveClassification(...labels);
  }
  if ("severity" in model || "code" in model) {
    const diagnostic = model as Diagnostic;
    labels.push(diagnostic.classification);
    if (diagnostic.metadata !== undefined) {
      labels.push(...extensionLabels(Object.keys(diagnostic.metadata), declarations));
    }
    if (diagnostic.location !== undefined) {
      labels.push(...extensionLabels(Object.keys(diagnostic.location.unmapped), declarations));
    }
    return mostRestrictiveClassification(...labels);
  }
  if ("channel" in model) {
    const event = model as LogEvent;
    labels.push(event.classification);
    labels.push(declaredLabel(declarations.channels.get(event.channel)));
    if (event.attributes !== undefined) {
      labels.push(...extensionLabels(Object.keys(event.attributes), declarations));
    }
    return mostRestrictiveClassification(...labels);
  }
  const channel = model as Channel;
  labels.push(channel.classification);
  labels.push(declaredLabel(declarations.channels.get(channel.name)));
  return mostRestrictiveClassification(...labels);
}

/** True when a label is at or below `maxClassification`. */
export function classificationWithin(
  label: Classification | undefined,
  maxClassification: Classification,
): boolean {
  if (label === undefined) return true;
  return classificationRank(label) <= classificationRank(maxClassification);
}

/** Redact a Diagnostic whose classification exceeds `maxClassification`. */
export function redactDiagnostic(
  diagnostic: DiagnosticInput,
  maxClassification: Classification,
): Diagnostic {
  const model = ensureDiagnostic(diagnostic);
  if (classificationWithin(model.classification, maxClassification)) {
    return model;
  }
  const redacted: Diagnostic = { ...model, message: REDACTED };
  if (model.notes !== undefined) {
    redacted.notes = model.notes.map(() => REDACTED);
  }
  if (model.metadata !== undefined) {
    const metadata: Record<string, unknown> = {};
    for (const key of Object.keys(model.metadata)) {
      metadata[key] = REDACTED;
    }
    redacted.metadata = metadata;
  }
  if (model.location !== undefined && model.location.context !== undefined) {
    redacted.location = { ...model.location, context: REDACTED };
  }
  if (model.related !== undefined) {
    redacted.related = model.related.map((related) =>
      related.message === undefined ? related : { ...related, message: REDACTED },
    );
  }
  if (model.fix !== undefined && model.fix.rationale !== undefined) {
    redacted.fix = { ...model.fix, rationale: REDACTED };
  }
  return redacted;
}

/** Redact a LogEvent whose classification exceeds `maxClassification`. */
export function redactLogEvent(
  event: LogEventInput,
  maxClassification: Classification,
): LogEvent {
  const model = ensureLogEvent(event);
  if (classificationWithin(model.classification, maxClassification)) {
    return model;
  }
  const redacted: LogEvent = { ...model };
  if (model.message !== undefined) redacted.message = REDACTED;
  if (model.attributes !== undefined) {
    const attributes: Record<string, unknown> = {};
    for (const key of Object.keys(model.attributes)) {
      attributes[key] = REDACTED;
    }
    redacted.attributes = attributes;
  }
  return redacted;
}

/** Redact a Channel whose classification exceeds `maxClassification`. */
export function redactChannel(
  channel: Channel | Record<string, unknown>,
  maxClassification: Classification,
): Channel {
  const model = ensureChannel(channel);
  if (classificationWithin(model.classification, maxClassification)) {
    return model;
  }
  if (model.description === undefined) {
    return model;
  }
  return { ...model, description: REDACTED };
}

/** Redact any message model (or JSON form) whose classification exceeds `maxClassification`. */
export function redactMessage(
  message: MessageInput,
  maxClassification: Classification,
): MessageModel {
  const model = normalizeMessage(message);
  if ("diagnostics" in model && Array.isArray((model as Diagnostics).diagnostics)) {
    const payload = model as Diagnostics;
    return {
      ...payload,
      diagnostics: payload.diagnostics.map((diagnostic) =>
        redactDiagnostic(diagnostic, maxClassification),
      ),
    };
  }
  if ("severity" in model || "code" in model) {
    return redactDiagnostic(model as Diagnostic, maxClassification);
  }
  if ("channel" in model) {
    return redactLogEvent(model as LogEvent, maxClassification);
  }
  return redactChannel(model as Channel, maxClassification);
}

/** The scheme of a sink URI, e.g. `otlp` for `otlp://collector:4318`. */
export function sinkScheme(sink: string): string {
  const index = sink.indexOf("://");
  return index >= 0 ? sink.slice(0, index) : sink;
}

/**
 * Whether a sink may receive data of `classification`. `limits` maps a full
 * sink URI or a sink scheme to the highest classification it may receive;
 * unlisted sinks fall back to `defaultMax` (default `"public"`).
 */
export function sinkAllowsClassification(
  sink: string,
  classification: Classification,
  limits: Record<string, Classification>,
  defaultMax: Classification = "public",
): boolean {
  const limit = limits[sink] ?? limits[sinkScheme(sink)] ?? defaultMax;
  return classificationRank(classification) <= classificationRank(limit);
}

/** Keep only the sinks permitted to receive data of `classification`. */
export function restrictSinks(
  sinks: Iterable<string>,
  classification: Classification,
  limits: Record<string, Classification>,
  defaultMax: Classification = "public",
): string[] {
  const allowed: string[] = [];
  for (const sink of sinks) {
    if (sinkAllowsClassification(sink, classification, limits, defaultMax)) {
      allowed.push(sink);
    }
  }
  return allowed;
}
