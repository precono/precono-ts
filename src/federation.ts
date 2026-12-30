/** Federation helpers: schema-version negotiation and signed-profile trust. */

import { profileDigest } from "./derived.js";
import { isPlainObject } from "./validation.js";

const SCHEMA_VERSION_PATTERN = /^([0-9]+)\.([0-9]+)\.[0-9]+$/;

function minorKeys(versions: Iterable<string>): Map<string, [number, number]> {
  const keys = new Map<string, [number, number]>();
  for (const version of versions) {
    if (typeof version !== "string") {
      continue;
    }
    const match = SCHEMA_VERSION_PATTERN.exec(version);
    if (match === null) {
      continue;
    }
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const key = `${major}.${minor}`;
    if (!keys.has(key)) {
      keys.set(key, [major, minor]);
    }
  }
  return keys;
}

/**
 * Negotiate the highest common `<major>.<minor>` schema version between two
 * version lists, compared numerically (`0.10` > `0.9`). Entries that are not
 * `major.minor.patch` strings are ignored; returns null when nothing overlaps.
 */
export function negotiateSchema(
  offered: Iterable<string>,
  supported: Iterable<string>,
): string | null {
  const offeredKeys = minorKeys(offered);
  const supportedKeys = minorKeys(supported);
  let best: [number, number] | null = null;
  for (const [key, pair] of offeredKeys) {
    if (!supportedKeys.has(key)) {
      continue;
    }
    if (
      best === null ||
      pair[0] > best[0] ||
      (pair[0] === best[0] && pair[1] > best[1])
    ) {
      best = pair;
    }
  }
  return best === null ? null : `${best[0]}.${best[1]}`;
}

/** Trust status of a signed profile against pinned digests and revocations. */
export type ProfileTrust =
  | "unsigned"
  | "revoked"
  | "unknown_key"
  | "digest_mismatch"
  | "trusted";

/**
 * Determine a profile's trust status from its `signature` object, a map of
 * trusted key ids to pinned profile digests, and a list of revoked key ids.
 * Precedence: unsigned, revoked, unknown_key, digest_mismatch, trusted.
 */
export function profileTrust(
  profile: Record<string, unknown>,
  trustedKeys: Record<string, string>,
  revokedKeyids: Iterable<string>,
): ProfileTrust {
  const signature = isPlainObject(profile) ? profile.signature : undefined;
  if (!isPlainObject(signature)) {
    return "unsigned";
  }
  const keyid = typeof signature.keyid === "string" ? signature.keyid : undefined;
  const revoked = new Set<string>(revokedKeyids);
  if (keyid !== undefined && revoked.has(keyid)) {
    return "revoked";
  }
  if (
    keyid === undefined ||
    !Object.prototype.hasOwnProperty.call(trustedKeys, keyid)
  ) {
    return "unknown_key";
  }
  const pinned = trustedKeys[keyid];
  const actual = profileDigest(profile);
  if (typeof pinned !== "string" || pinned.toLowerCase() !== actual.toLowerCase()) {
    return "digest_mismatch";
  }
  return "trusted";
}
