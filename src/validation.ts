/**
 * Schema-driven validation and profile-registry checks for Precono.
 */

import { documentFor, resolveRef } from "./schema.js";
import type { ValidationError } from "./validation-error.js";

const DATE_TIME =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:[Zz]|[+-][0-9]{2}:[0-9]{2})$/;
const EXTENSION_KEY = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function jsonTypeMatches(schemaType: unknown, value: unknown): boolean {
  switch (schemaType) {
    case "object":
      return isPlainObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
}

function resolveFragment(root: unknown, ref: string): unknown {
  let node: unknown = root;
  for (const rawToken of ref.slice(1).split("/")) {
    if (rawToken === "") continue;
    const token = rawToken.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isPlainObject(node) || !(token in node)) return undefined;
    node = node[token];
  }
  return node;
}

function validateNode(
  schema: unknown,
  value: unknown,
  pointer = "",
  root: unknown = undefined,
): ValidationError[] {
  if (schema === null || schema === true || !isPlainObject(schema)) {
    return [];
  }
  if (typeof schema.$ref === "string") {
    const ref = schema.$ref;
    if (ref.startsWith("#")) {
      return validateNode(resolveFragment(root, ref), value, pointer, root);
    }
    const referenced = resolveRef(ref);
    return validateNode(referenced, value, pointer, referenced);
  }

  const errors: ValidationError[] = [];
  if ("type" in schema) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((schemaType) => jsonTypeMatches(schemaType, value))) {
      return [{ pointer, keyword: "type" }];
    }
  }

  if ("enum" in schema && Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push({ pointer, keyword: "enum" });
  }

  if (isPlainObject(value)) {
    errors.push(...validateObject(schema, value, pointer, root));
  }

  const itemsSchema = schema.items;
  if (Array.isArray(value) && isPlainObject(itemsSchema)) {
    value.forEach((item, index) => {
      errors.push(...validateNode(itemsSchema, item, `${pointer}/${index}`, root));
    });
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && [...value].length < schema.minLength) {
      errors.push({ pointer, keyword: "minLength" });
    }
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) {
      errors.push({ pointer, keyword: "pattern" });
    }
    if (schema.format === "date-time" && !DATE_TIME.test(value)) {
      errors.push({ pointer, keyword: "format" });
    }
  }

  if (typeof value === "number" && typeof schema.minimum === "number" && value < schema.minimum) {
    errors.push({ pointer, keyword: "minimum" });
  }

  return errors;
}

function validateObject(
  schema: Record<string, unknown>,
  value: Record<string, unknown>,
  pointer: string,
  root: unknown = undefined,
): ValidationError[] {
  const errors: ValidationError[] = [];

  if (typeof schema.minProperties === "number" && Object.keys(value).length < schema.minProperties) {
    errors.push({ pointer, keyword: "minProperties" });
  }

  if (Array.isArray(schema.required)) {
    for (const property of schema.required) {
      if (typeof property === "string" && !(property in value)) {
        errors.push({ pointer: `${pointer}/${property}`, keyword: "required" });
      }
    }
  }

  const properties = isPlainObject(schema.properties) ? schema.properties : {};
  for (const [property, propertySchema] of Object.entries(properties)) {
    if (property in value) {
      errors.push(...validateNode(propertySchema, value[property], `${pointer}/${property}`, root));
    }
  }

  const extra = schema.additionalProperties;
  if (extra === false || isPlainObject(extra)) {
    for (const [key, subValue] of Object.entries(value)) {
      if (key in properties) {
        continue;
      }
      if (extra === false) {
        errors.push({ pointer: `${pointer}/${key}`, keyword: "additionalProperties" });
      } else {
        errors.push(...validateNode(extra, subValue, `${pointer}/${key}`, root));
      }
    }
  }

  return errors;
}

/** Validate a JSON-shaped value against the schema for `target`. */
export function validate(target: string, value: unknown): ValidationError[] {
  const document = documentFor(target);
  return validateNode(document, value, "", document);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function profileLint(profile: Record<string, unknown>): ValidationError[] {
  const errors: ValidationError[] = [];
  const name = profile.profile;
  const source = profile.source;

  const prefixes: string[] = Array.isArray(profile.code_prefixes)
    ? profile.code_prefixes.filter((prefix): prefix is string => typeof prefix === "string")
    : [];
  prefixes.push(`${String(source ?? "").toUpperCase()}_`);

  if (isPlainObject(profile.codes)) {
    for (const code of Object.keys(profile.codes)) {
      if (!prefixes.some((prefix) => code.startsWith(prefix))) {
        errors.push({ pointer: `/codes/${code}`, keyword: "namespace" });
      }
    }
  }

  if (isPlainObject(profile.extensions)) {
    for (const key of Object.keys(profile.extensions)) {
      const namespaced =
        typeof name === "string" &&
        new RegExp(`^${escapeRegExp(name)}\\.[a-z][a-z0-9_]*$`).test(key);
      if (!namespaced) {
        errors.push({ pointer: `/extensions/${key}`, keyword: "namespace" });
      }
    }
  }

  if (Array.isArray(profile.channels)) {
    profile.channels.forEach((channel, index) => {
      if (!isPlainObject(channel)) {
        return;
      }
      const channelName = channel.name;
      if (typeof channelName === "string") {
        const first = channelName.split(".")[0];
        if (first !== source && first !== name) {
          errors.push({ pointer: `/channels/${index}/name`, keyword: "namespace" });
        }
      }
      if ("source" in channel && channel.source !== source) {
        errors.push({ pointer: `/channels/${index}/source`, keyword: "const" });
      }
    });
  }

  return errors;
}

/** Validate a profile fragment: metaschema plus namespace ownership lint. */
export function validateProfile(profile: unknown): ValidationError[] {
  if (!isPlainObject(profile)) {
    return [{ pointer: "", keyword: "type" }];
  }
  return [...validate("profile", profile), ...profileLint(profile)];
}

function extensionFieldErrors(
  pointer: string,
  fields: Record<string, unknown>,
  extensions: Map<string, unknown>,
): ValidationError[] {
  const errors: ValidationError[] = [];
  for (const [key, item] of Object.entries(fields)) {
    if (!EXTENSION_KEY.test(key)) {
      continue;
    }
    if (!extensions.has(key)) {
      errors.push({ pointer: `${pointer}/${key}`, keyword: "undeclared_extension" });
      continue;
    }
    const declaration = extensions.get(key);
    const declaredType = isPlainObject(declaration) ? declaration.type : undefined;
    if (!jsonTypeMatches(declaredType, item)) {
      errors.push({ pointer: `${pointer}/${key}`, keyword: "type" });
    }
  }
  return errors;
}

function registryErrors(
  target: string,
  value: unknown,
  profiles: unknown[],
): ValidationError[] {
  const errors: ValidationError[] = [];
  if (target !== "diagnostic" || !isPlainObject(value)) {
    return errors;
  }

  const bySource = new Map<string, Record<string, unknown>>();
  const extensions = new Map<string, unknown>();
  for (const profile of profiles) {
    if (!isPlainObject(profile)) {
      continue;
    }
    if (typeof profile.source === "string") {
      bySource.set(profile.source, profile);
    }
    if (isPlainObject(profile.extensions)) {
      for (const [key, declaration] of Object.entries(profile.extensions)) {
        extensions.set(key, declaration);
      }
    }
  }

  const source = value.source;
  const profile = typeof source === "string" ? bySource.get(source) : undefined;
  if (profile === undefined) {
    errors.push({ pointer: "/source", keyword: "unregistered_source" });
  } else {
    const prefixes = Array.isArray(profile.code_prefixes)
      ? profile.code_prefixes.filter((prefix): prefix is string => typeof prefix === "string")
      : [];
    prefixes.push(`${String(source).toUpperCase()}_`);
    const code = value.code;
    if (typeof code === "string" && !prefixes.some((prefix) => code.startsWith(prefix))) {
      errors.push({ pointer: "/code", keyword: "namespace" });
    }
  }

  if (isPlainObject(value.metadata)) {
    errors.push(...extensionFieldErrors("/metadata", value.metadata, extensions));
  }
  if (isPlainObject(value.location)) {
    errors.push(...extensionFieldErrors("/location", value.location, extensions));
  }

  return errors;
}

/** Validate a message against a list of registered profile fragments. */
export function validateWithRegistry(
  target: string,
  value: unknown,
  profiles: unknown[],
): ValidationError[] {
  return [...validate(target, value), ...registryErrors(target, value, profiles)];
}
