/** Migrate 0.1/0.2 Precono documents to the 0.3.0 Location model. */

const LEGACY_SCHEMA_VERSION = /^0\.[12]\.[0-9]+$/;
const LEGACY_LOCATION_KEYS = ["document", "element_id", "line", "column", "span"];
const LOCATION_KEYS = new Set([
  "artifact",
  "range",
  "pointer",
  "pointer_scheme",
  "symbol",
  "context",
  "document",
  "element_id",
  "line",
  "column",
  "span",
  "@context",
  "@type",
  "@id",
  "unmapped",
]);
const EXTENSION_KEY = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function hasOwn(object: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function isLocationRoot(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (!keys.some((key) => LEGACY_LOCATION_KEYS.includes(key))) {
    return false;
  }
  return keys.every(
    (key) => LOCATION_KEYS.has(key) || EXTENSION_KEY.test(key),
  );
}

function migrateLocation(
  location: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...location };

  if (hasOwn(out, "document")) {
    if (!hasOwn(out, "artifact") && typeof out.document === "string") {
      out.artifact = out.document;
    }
    delete out.document;
  }

  if (hasOwn(out, "element_id")) {
    if (!hasOwn(out, "pointer") && typeof out.element_id === "string") {
      out.pointer = out.element_id;
      out.pointer_scheme = "element-id";
    }
    delete out.element_id;
  }

  if (hasOwn(out, "span")) {
    const span = out.span;
    if (isPlainRecord(span) && isInteger(span.start) && isInteger(span.end)) {
      if (!hasOwn(out, "range")) {
        out.range = {
          start: { offset: span.start },
          end: { offset: span.end },
        };
      }
    }
    delete out.span;
    delete out.line;
    delete out.column;
  } else {
    const position: Record<string, number> = {};
    if (isInteger(out.line)) {
      position.line = out.line;
    }
    if (isInteger(out.column)) {
      position.column = out.column;
    }
    if (Object.keys(position).length > 0 && !hasOwn(out, "range")) {
      out.range = { start: { ...position }, end: { ...position } };
    }
    delete out.line;
    delete out.column;
  }

  return out;
}

function migrateValue(value: unknown, asLocation: boolean): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => migrateValue(item, false));
  }
  if (!isPlainRecord(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = migrateValue(item, key === "location");
  }
  if (
    typeof out.schema_version === "string" &&
    LEGACY_SCHEMA_VERSION.test(out.schema_version)
  ) {
    out.schema_version = "0.3.0";
  }
  return asLocation ? migrateLocation(out) : out;
}

/**
 * Return a deep-copied document migrated to schema 0.3.0: legacy
 * `schema_version` strings are bumped, and Location objects (values of
 * `location` members at any depth, or a root location object) have their
 * legacy `document`, `element_id`, `span` and `line`/`column` fields rewritten.
 */
export function migrate(document: unknown): unknown {
  const migrated = migrateValue(document, false);
  if (isLocationRoot(migrated)) {
    return migrateLocation(migrated);
  }
  return migrated;
}
