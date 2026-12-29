/** A registry aggregates profile fragments declared by libraries. */

import type { ValidationError } from "./validation-error.js";
import { isPlainObject, validateWithRegistry } from "./validation.js";

export class Registry {
  private readonly profiles: unknown[];

  constructor(profiles: unknown[] = []) {
    this.profiles = profiles.map((profile) => (isPlainObject(profile) ? { ...profile } : profile));
  }

  validate(target: string, value: unknown): ValidationError[] {
    return validateWithRegistry(target, value, this.profiles);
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
}
