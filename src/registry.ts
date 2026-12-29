/** A registry aggregates profile fragments declared by libraries. */

import type { ValidationError } from "./validation-error.js";
import {
  RegistryValidationOptions,
  isPlainObject,
  resolveCodeInProfile,
  validateWithRegistry,
} from "./validation.js";
import { SCHEMA_VERSION } from "./version.js";

export interface ProfileDescription {
  profile: string;
  profile_version: string;
  source: string;
  schema_version: string;
  codes: string[];
  channels: string[];
  extensions: string[];
  code_prefixes: string[];
}

/** Describe a profile fragment: its identity, sorted codes/extensions and channels. */
export function describeProfile(profile: unknown): ProfileDescription {
  const object = isPlainObject(profile) ? profile : {};
  const codes = isPlainObject(object.codes) ? Object.keys(object.codes).sort() : [];
  const extensions = isPlainObject(object.extensions)
    ? Object.keys(object.extensions).sort()
    : [];
  const channels: string[] = [];
  if (Array.isArray(object.channels)) {
    for (const channel of object.channels) {
      if (isPlainObject(channel) && typeof channel.name === "string") {
        channels.push(channel.name);
      }
    }
  }
  const codePrefixes = Array.isArray(object.code_prefixes)
    ? object.code_prefixes.filter((prefix): prefix is string => typeof prefix === "string")
    : [];
  return {
    profile: typeof object.profile === "string" ? object.profile : "",
    profile_version:
      typeof object.profile_version === "string" ? object.profile_version : SCHEMA_VERSION,
    source: typeof object.source === "string" ? object.source : "",
    schema_version:
      typeof object.schema_version === "string" ? object.schema_version : SCHEMA_VERSION,
    codes,
    channels,
    extensions,
    code_prefixes: codePrefixes,
  };
}

export class Registry {
  private readonly profiles: unknown[];

  constructor(profiles: unknown[] = []) {
    this.profiles = profiles.map((profile) => (isPlainObject(profile) ? { ...profile } : profile));
  }

  validate(
    target: string,
    value: unknown,
    options: RegistryValidationOptions = {},
  ): ValidationError[] {
    return validateWithRegistry(target, value, this.profiles, options);
  }

  sources(): string[] {
    const sources: string[] = [];
    for (const profile of this.profiles) {
      if (isPlainObject(profile) && typeof profile.source === "string") {
        if (!sources.includes(profile.source)) sources.push(profile.source);
      }
    }
    return sources;
  }

  codes(): Record<string, unknown> {
    const codes: Record<string, unknown> = {};
    for (const profile of this.profiles) {
      if (isPlainObject(profile) && isPlainObject(profile.codes)) {
        Object.assign(codes, profile.codes);
      }
    }
    return codes;
  }

  extensions(): Record<string, unknown> {
    const extensions: Record<string, unknown> = {};
    for (const profile of this.profiles) {
      if (isPlainObject(profile) && isPlainObject(profile.extensions)) {
        Object.assign(extensions, profile.extensions);
      }
    }
    return extensions;
  }

  channels(): unknown[] {
    const channels: unknown[] = [];
    for (const profile of this.profiles) {
      if (isPlainObject(profile) && Array.isArray(profile.channels)) {
        channels.push(...profile.channels);
      }
    }
    return channels;
  }

  /**
   * Resolve a code to its canonical declared key: the code itself, or the
   * canonical key of the entry that lists it as an alias. Null if unknown.
   */
  resolveCode(code: string): string | null {
    for (const profile of this.profiles) {
      const resolved = resolveCodeInProfile(profile, code);
      if (resolved !== null) {
        return resolved;
      }
    }
    return null;
  }

  describeProfile(profile: unknown): ProfileDescription {
    return describeProfile(profile);
  }
}
