/** Portable model-aware policy language: parsing and evaluation. */

import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical-json.js";
import { LEVELS, type Level, type Severity } from "./enums.js";
import { MessageInput, isMessageModel, messageToJson } from "./message.js";
import { PreconoValidationError } from "./precono-validation-error.js";
import { isPlainObject, validate } from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export interface PolicyFilterRule {
  selector: string;
  level: Level;
}

export interface PolicyRoutingRule {
  selector: string;
  sink: string;
}

export interface PolicyEscalation {
  selector: string;
  severity: Severity;
}

export interface PolicySuppression {
  selector: string;
  owner: string;
  expires: string;
  reason?: string;
}

export interface PolicySampling {
  rate: number;
}

export interface PolicyBudget {
  max: number;
}

export interface Policy {
  schema_version: string;
  filter?: string;
  routing?: string;
  escalations?: PolicyEscalation[];
  suppressions?: PolicySuppression[];
  sampling?: PolicySampling;
  budget?: PolicyBudget;
}

export type PolicyReason = "filter" | "suppression" | "sampling" | "budget" | null;

export interface PolicyDecision {
  emit: boolean;
  sinks: string[];
  severity: Severity | null;
  reason: PolicyReason;
}

function grammarError(pointer: string, message: string): PreconoValidationError {
  return new PreconoValidationError([{ pointer, keyword: "pattern", message }]);
}

const SELECTOR_SEGMENT = /^(?:\*|[A-Za-z_][A-Za-z0-9_]*)$/;

function parseSelectorSegments(selector: string, pointer: string): string[] {
  const trimmed = selector.trim();
  if (trimmed === "") {
    throw grammarError(pointer, "empty selector");
  }
  const segments = trimmed.split(".");
  for (const segment of segments) {
    if (!SELECTOR_SEGMENT.test(segment)) {
      throw grammarError(pointer, `invalid selector: ${JSON.stringify(selector)}`);
    }
  }
  return segments;
}

/** Parse the filter grammar: comma-separated `selector=level` rules. */
export function parseFilter(expression: string): PolicyFilterRule[] {
  if (typeof expression !== "string" || expression.trim() === "") {
    throw grammarError("/filter", "empty filter expression");
  }
  const rules: PolicyFilterRule[] = [];
  for (const rawRule of expression.split(",")) {
    const rule = rawRule.trim();
    if (rule === "") {
      throw grammarError("/filter", "empty filter rule");
    }
    const equals = rule.indexOf("=");
    if (equals < 0 || rule.indexOf("=", equals + 1) >= 0) {
      throw grammarError("/filter", `invalid filter rule: ${JSON.stringify(rule)}`);
    }
    const selector = rule.slice(0, equals).trim();
    const level = rule.slice(equals + 1).trim();
    parseSelectorSegments(selector, "/filter");
    if (!(LEVELS as readonly string[]).includes(level)) {
      throw grammarError("/filter", `unknown level: ${JSON.stringify(level)}`);
    }
    rules.push({ selector, level: level as Level });
  }
  return rules;
}

const SINK_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//;

/** Parse the routing grammar: comma-separated `selector=>sink` rules. */
export function parseRouting(expression: string): PolicyRoutingRule[] {
  if (typeof expression !== "string" || expression.trim() === "") {
    throw grammarError("/routing", "empty routing expression");
  }
  const rules: PolicyRoutingRule[] = [];
  for (const rawRule of expression.split(",")) {
    const rule = rawRule.trim();
    if (rule === "") {
      throw grammarError("/routing", "empty routing rule");
    }
    const arrow = rule.indexOf("=>");
    let selector: string;
    let sink: string;
    if (arrow >= 0) {
      selector = rule.slice(0, arrow).trim();
      sink = rule.slice(arrow + 2).trim();
    } else {
      // Tolerate the single "=" form used in the canonical policy example
      // (`*=otlp://`) as well as the documented `selector=>sink` arrow form.
      const equals = rule.indexOf("=");
      if (equals < 0) {
        throw grammarError("/routing", `invalid routing rule: ${JSON.stringify(rule)}`);
      }
      selector = rule.slice(0, equals).trim();
      sink = rule.slice(equals + 1).trim();
    }
    parseSelectorSegments(selector, "/routing");
    if (!SINK_PATTERN.test(sink)) {
      throw grammarError("/routing", `invalid sink: ${JSON.stringify(sink)}`);
    }
    rules.push({ selector, sink });
  }
  return rules;
}

/** Validate and parse a policy document (schema plus filter/routing grammar). */
export function parsePolicy(document: unknown): Policy {
  const errors = validate("policy", document);
  if (errors.length > 0) {
    throw new PreconoValidationError(errors);
  }
  const object = document as Record<string, unknown>;
  const policy: Policy = {
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
  };
  if ("filter" in object) {
    const filter = object.filter as string;
    parseFilter(filter);
    policy.filter = filter;
  }
  if ("routing" in object) {
    const routing = object.routing as string;
    parseRouting(routing);
    policy.routing = routing;
  }
  if ("escalations" in object) {
    policy.escalations = (object.escalations as unknown[]).map((item, index) => {
      const entry = item as Record<string, unknown>;
      parseSelectorSegments(entry.selector as string, `/escalations/${index}/selector`);
      return {
        selector: entry.selector as string,
        severity: entry.severity as Severity,
      };
    });
  }
  if ("suppressions" in object) {
    policy.suppressions = (object.suppressions as unknown[]).map((item, index) => {
      const entry = item as Record<string, unknown>;
      parseSelectorSegments(entry.selector as string, `/suppressions/${index}/selector`);
      const suppression: PolicySuppression = {
        selector: entry.selector as string,
        owner: entry.owner as string,
        expires: entry.expires as string,
      };
      if ("reason" in entry) suppression.reason = entry.reason as string;
      return suppression;
    });
  }
  if ("sampling" in object) {
    const sampling = object.sampling as Record<string, unknown>;
    policy.sampling = { rate: sampling.rate as number };
  }
  if ("budget" in object) {
    const budget = object.budget as Record<string, unknown>;
    policy.budget = { max: budget.max as number };
  }
  return policy;
}

/** Serialize a parsed Policy back to its JSON form. */
export function policyToJson(policy: Policy): Record<string, unknown> {
  const out: Record<string, unknown> = { schema_version: policy.schema_version };
  if (policy.filter !== undefined) out.filter = policy.filter;
  if (policy.routing !== undefined) out.routing = policy.routing;
  if (policy.escalations !== undefined) {
    out.escalations = policy.escalations.map((entry) => ({
      selector: entry.selector,
      severity: entry.severity,
    }));
  }
  if (policy.suppressions !== undefined) {
    out.suppressions = policy.suppressions.map((entry) => {
      const outEntry: Record<string, unknown> = {
        selector: entry.selector,
        owner: entry.owner,
        expires: entry.expires,
      };
      if (entry.reason !== undefined) outEntry.reason = entry.reason;
      return outEntry;
    });
  }
  if (policy.sampling !== undefined) out.sampling = { rate: policy.sampling.rate };
  if (policy.budget !== undefined) out.budget = { max: policy.budget.max };
  return out;
}

const DIAGNOSTIC_LEVEL: Record<Severity, Level> = {
  hint: "debug",
  info: "info",
  warning: "warn",
  error: "error",
};

const SEVERITY_RANK: Record<Severity, number> = {
  hint: 0,
  info: 1,
  warning: 2,
  error: 3,
};

const LEVEL_RANK: Record<Level, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
  fatal: 5,
};

interface MessageFields {
  kind: "diagnostic" | "log_event" | "channel" | "other";
  code?: string;
  source?: string;
  severity?: Severity;
  channel?: string;
  level?: Level;
  name?: string;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function fieldsOf(message: MessageInput): MessageFields {
  if (!isPlainObject(message)) {
    return { kind: "other" };
  }
  if ("diagnostics" in message) {
    return { kind: "other" };
  }
  if ("severity" in message || ("code" in message && "source" in message)) {
    return {
      kind: "diagnostic",
      code: asString(message.code),
      source: asString(message.source),
      severity: asString(message.severity) as Severity | undefined,
    };
  }
  if ("channel" in message) {
    return {
      kind: "log_event",
      channel: asString(message.channel),
      level: asString(message.level) as Level | undefined,
    };
  }
  if ("name" in message && "level" in message) {
    return {
      kind: "channel",
      name: asString(message.name),
      source: asString(message.source),
    };
  }
  return { kind: "other" };
}

function candidateNames(fields: MessageFields): string[] {
  const names: string[] = [];
  const push = (name: string | undefined): void => {
    if (name !== undefined && name !== "") names.push(name);
  };
  switch (fields.kind) {
    case "diagnostic":
      push(fields.code);
      push(fields.source);
      break;
    case "log_event":
      push(fields.channel);
      if (fields.channel !== undefined && fields.channel !== "") {
        push(fields.channel.split(".")[0]);
      }
      break;
    case "channel":
      push(fields.name);
      push(fields.source);
      break;
    default:
      break;
  }
  return names;
}

interface PreparedRule<T> {
  segments: string[];
  rule: T;
}

function selectorMatches(segments: string[], names: string[]): boolean {
  for (const name of names) {
    const nameSegments = name.split(".");
    if (segments.length > nameSegments.length) continue;
    let matched = true;
    for (let index = 0; index < segments.length; index += 1) {
      if (segments[index] !== "*" && segments[index] !== nameSegments[index]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function mostSpecific<T>(
  rules: PreparedRule<T>[],
  names: string[],
): T | undefined {
  let best: T | undefined;
  let bestSegments = -1;
  for (const entry of rules) {
    if (!selectorMatches(entry.segments, names)) continue;
    if (entry.segments.length >= bestSegments) {
      best = entry.rule;
      bestSegments = entry.segments.length;
    }
  }
  return best;
}

interface PreparedPolicy {
  policy: Policy;
  filter: PreparedRule<PolicyFilterRule>[];
  routing: PreparedRule<PolicyRoutingRule>[];
  escalations: PreparedRule<PolicyEscalation>[];
  suppressions: PreparedRule<PolicySuppression>[];
}

function preparePolicy(policy: Policy): PreparedPolicy {
  const toPrepared = <T extends { selector: string }>(
    entries: T[] | undefined,
  ): PreparedRule<T>[] =>
    (entries ?? []).map((rule) => ({
      segments: rule.selector.trim().split("."),
      rule,
    }));
  return {
    policy,
    filter: toPrepared(policy.filter === undefined ? [] : parseFilter(policy.filter)),
    routing: toPrepared(policy.routing === undefined ? [] : parseRouting(policy.routing)),
    escalations: toPrepared(policy.escalations),
    suppressions: toPrepared(policy.suppressions),
  };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function messageWireJson(message: MessageInput): Record<string, unknown> {
  return isMessageModel(message) ? messageToJson(message) : (message as Record<string, unknown>);
}

function evaluatePrepared(
  prepared: PreparedPolicy,
  message: MessageInput,
  now: string,
): PolicyDecision {
  const fields = fieldsOf(message);
  const names = candidateNames(fields);

  // Escalation (diagnostics only), before filtering.
  let effectiveSeverity: Severity | null = null;
  if (fields.kind === "diagnostic") {
    effectiveSeverity =
      fields.severity !== undefined && fields.severity in SEVERITY_RANK
        ? fields.severity
        : null;
    const escalation = mostSpecific(prepared.escalations, names);
    if (
      escalation !== undefined &&
      effectiveSeverity !== null &&
      SEVERITY_RANK[escalation.severity] > SEVERITY_RANK[effectiveSeverity]
    ) {
      effectiveSeverity = escalation.severity;
    }
  }

  const routingRule = mostSpecific(prepared.routing, names);
  const sinks = routingRule === undefined ? [] : [routingRule.sink];

  // Effective level for filtering.
  let effectiveLevel: Level | undefined;
  if (fields.kind === "diagnostic" && effectiveSeverity !== null) {
    effectiveLevel = DIAGNOSTIC_LEVEL[effectiveSeverity];
  } else if (fields.kind === "log_event") {
    effectiveLevel = fields.level;
  }

  let emit = true;
  let reason: PolicyReason = null;

  // 1. Filter.
  const filterRule = mostSpecific(prepared.filter, names);
  if (
    emit &&
    filterRule !== undefined &&
    effectiveLevel !== undefined &&
    LEVEL_RANK[filterRule.level] > LEVEL_RANK[effectiveLevel]
  ) {
    emit = false;
    reason = "filter";
  }

  // 2. Suppression.
  if (emit) {
    const nowMs = Date.parse(now);
    for (const entry of prepared.suppressions) {
      if (!selectorMatches(entry.segments, names)) continue;
      const expiresMs = Date.parse(entry.rule.expires);
      if (Number.isNaN(expiresMs) || Number.isNaN(nowMs)) continue;
      if (expiresMs >= nowMs) {
        emit = false;
        reason = "suppression";
        break;
      }
    }
  }

  // 3. Sampling.
  if (emit && prepared.policy.sampling !== undefined) {
    const rate = prepared.policy.sampling.rate;
    const digest = sha256Hex(canonicalJson(messageWireJson(message)));
    const value = parseInt(digest.slice(0, 8), 16) >>> 0;
    if (!(value / 4294967296.0 < rate)) {
      emit = false;
      reason = "sampling";
    }
  }

  return { emit, sinks, severity: effectiveSeverity, reason };
}

/** Evaluate a policy against one message at instant `now` (RFC 3339). */
export function evaluatePolicy(
  policyInput: Policy | Record<string, unknown>,
  message: MessageInput,
  now: string,
): PolicyDecision {
  const prepared = preparePolicy(parsePolicy(policyInput));
  return evaluatePrepared(prepared, message, now);
}

/** Evaluate a policy against messages in order, applying `budget.max`. */
export function applyPolicy(
  policyInput: Policy | Record<string, unknown>,
  messages: MessageInput[],
  now: string,
): PolicyDecision[] {
  const prepared = preparePolicy(parsePolicy(policyInput));
  const budgetMax = prepared.policy.budget?.max;
  let emitted = 0;
  return messages.map((message) => {
    const decision = evaluatePrepared(prepared, message, now);
    if (!decision.emit) return decision;
    if (budgetMax !== undefined && emitted >= budgetMax) {
      return { ...decision, emit: false, reason: "budget" };
    }
    emitted += 1;
    return decision;
  });
}

