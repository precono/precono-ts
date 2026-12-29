/**
 * Shared Precono enum vocabularies.
 *
 * These literals mirror schema/enums.json; the conformance test asserts the
 * two stay identical.
 */

export const SEVERITIES = ["error", "warning", "info", "hint"] as const;
export const LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
export const STATUSES = ["open", "resolved", "suppressed"] as const;
export const CLASSIFICATIONS = ["public", "internal", "private", "secret"] as const;
export const APPLICABILITIES = ["safe", "unsafe", "manual"] as const;

export type Severity = (typeof SEVERITIES)[number];
export type Level = (typeof LEVELS)[number];
export type Status = (typeof STATUSES)[number];
export type Classification = (typeof CLASSIFICATIONS)[number];
export type Applicability = (typeof APPLICABILITIES)[number];
