/**
 * Synchronous WebAssembly loader for the Rust precono-rs core.
 *
 * The wasm module and its base64 wrapper are embedded at build time so both
 * the Node and browser entry points stay self-contained and synchronous, with
 * no Node built-ins in the module graph.
 */

import { CORE_WASM_BASE64 } from "./core-wasm.generated.js";
import type { ValidationError } from "./validation-error.js";

interface CoreExports {
  memory: WebAssembly.Memory;
  precono_alloc: (length: number) => number;
  precono_buffer_free: (pointer: number, length: number) => void;
  precono_string_free: (pointer: number) => void;
  precono_schema_version: () => number;
  precono_validate: (target: number, input: number) => number;
  precono_validate_profile: (input: number) => number;
  precono_validate_with_registry: (
    target: number,
    input: number,
    profiles: number,
    strict: number,
  ) => number;
  precono_canonical_json: (input: number) => number;
  precono_schema_document: (name: number) => number;
  precono_schema_targets: () => number;
  precono_enum_values: (name: number) => number;
}

interface Envelope {
  ok: boolean;
  result?: unknown;
  error?: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let cachedExports: CoreExports | undefined;

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function coreExports(): CoreExports {
  if (cachedExports === undefined) {
    const module = new WebAssembly.Module(decodeBase64(CORE_WASM_BASE64));
    const instance = new WebAssembly.Instance(module, {});
    cachedExports = instance.exports as unknown as CoreExports;
  }
  return cachedExports;
}

function readString(exports: CoreExports, pointer: number): string {
  if (pointer === 0) {
    throw new Error("precono wasm core returned a null pointer");
  }
  const bytes = new Uint8Array(exports.memory.buffer);
  let end = pointer;
  while (bytes[end] !== 0) {
    end += 1;
  }
  const text = decoder.decode(bytes.subarray(pointer, end));
  exports.precono_string_free(pointer);
  return text;
}

function callCore(
  name: keyof CoreExports,
  args: string[],
  strict?: boolean,
): unknown {
  const exports = coreExports();
  const buffers: Array<{ pointer: number; length: number }> = [];
  try {
    const pointers = args.map((text) => {
      const encoded = encoder.encode(text);
      const pointer = exports.precono_alloc(encoded.length);
      new Uint8Array(exports.memory.buffer, pointer, encoded.length).set(encoded);
      buffers.push({ pointer, length: encoded.length });
      return pointer;
    });
    if (strict !== undefined) {
      pointers.push(strict ? 1 : 0);
    }
    const call = exports[name] as unknown as (...values: number[]) => number;
    const resultPointer = call(...pointers);
    const envelope = JSON.parse(readString(exports, resultPointer)) as Envelope;
    if (!envelope.ok) {
      throw new Error(envelope.error ?? "precono wasm core error");
    }
    return envelope.result;
  } finally {
    for (const { pointer, length } of buffers) {
      exports.precono_buffer_free(pointer, length);
    }
  }
}

function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (index + 1 >= text.length) return true;
      const next = text.charCodeAt(index + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function isJsonSafe(value: unknown, stack: Set<object>): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case "string":
      return !hasLoneSurrogate(value);
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object": {
      const object = value as object;
      if (stack.has(object)) return false;
      stack.add(object);
      try {
        if (Array.isArray(object)) {
          for (let index = 0; index < object.length; index += 1) {
            if (!(index in object) || !isJsonSafe(object[index], stack)) return false;
          }
          return true;
        }
        const prototype = Object.getPrototypeOf(object);
        if (prototype !== Object.prototype && prototype !== null) return false;
        for (const [key, item] of Object.entries(object)) {
          if (hasLoneSurrogate(key) || !isJsonSafe(item, stack)) return false;
        }
        return true;
      } finally {
        stack.delete(object);
      }
    }
    default:
      return false;
  }
}

/**
 * Serialize `value` to JSON when it is a plain JSON value; return undefined
 * for values the pure fallback engine must handle (NaN, undefined, class
 * instances, lone surrogates, ...). Plain JSON values behave identically on
 * both engines.
 */
export function jsonText(value: unknown): string | undefined {
  if (!isJsonSafe(value, new Set())) return undefined;
  return JSON.stringify(value);
}

export function wasmCoreSchemaVersion(): string {
  return callCore("precono_schema_version", []) as string;
}

export function coreValidate(target: string, inputJson: string): ValidationError[] {
  return callCore("precono_validate", [target, inputJson]) as ValidationError[];
}

export function coreValidateProfile(profileJson: string): ValidationError[] {
  return callCore("precono_validate_profile", [profileJson]) as ValidationError[];
}

export function coreValidateWithRegistry(
  target: string,
  inputJson: string,
  profilesJson: string,
  strict: boolean,
): ValidationError[] {
  return callCore(
    "precono_validate_with_registry",
    [target, inputJson, profilesJson],
    strict,
  ) as ValidationError[];
}

export function coreCanonicalJson(inputJson: string): string {
  return callCore("precono_canonical_json", [inputJson]) as string;
}

export function coreEnumValues(name: string): string[] {
  return callCore("precono_enum_values", [name]) as string[];
}

export function coreSchemaTargets(): string[] {
  return callCore("precono_schema_targets", []) as string[];
}

export function coreSchemaDocument(name: string): unknown {
  return callCore("precono_schema_document", [name]);
}

export function wasmCoreReady(): boolean {
  return wasmCoreSchemaVersion().length > 0;
}
