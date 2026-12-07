// src/services/scan/api-diff-recorded-pairing.ts
//
// Name pairing and endpoint normalization for `peaks scan api-diff`. Split out
// of `api-diff-recorded.ts`, which re-exports this module's public surface.

import type { DocOperation, InterfaceRole } from './api-diff-types.js';

/**
 * Which half of an operation an interface describes, from the suffix its name
 * carries. `unknown` is a refusal, not a default: diffing an interface against
 * a location it does not describe is how a request field got reported at a
 * response location, and how a response-shaped `*Dto` got reported at the
 * requestBody.
 *
 * Only suffixes that actually name a side are accepted. `Dto` names neither
 * side (a `UserDto` is as likely to be a response), and a bare `Body` does not
 * say which side it belongs to either — `GetThingResponseBody` ends in `Body`.
 * `...RequestBody` still classifies as a request via the `request` suffix. A
 * suffix that carries no information must not receive LESS caution than no
 * suffix at all, so both become `unknown` and are refused with a note.
 */
export function roleOf(name: string): InterfaceRole {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (key.endsWith('response')) return 'response';
  for (const suffix of ['request', 'payload']) {
    if (key.endsWith(suffix)) return 'request';
  }
  return 'unknown';
}

/** Locations of `operation` that `role` is allowed to describe. */
export function locationsForRole(operation: DocOperation, role: InterfaceRole): string[] {
  const keys = [...operation.locations.keys()];
  if (role === 'request') return keys.includes('request') ? ['request'] : [];
  if (role === 'response') return keys.filter((key) => key.startsWith('response.')).sort();
  return [];
}

/**
 * Key used to pair a document operation with a recorded interface. Deliberately
 * conservative: only lowercasing, punctuation removal, and one trailing
 * `Response`/`Request`/`Dto`/`Payload`/`Body` strip. Verb stripping (`getUser`
 * -> `user`) was considered and rejected — a false pairing produces a
 * confidently wrong diff, which is worse than the visible false negative of an
 * unpaired interface (design §2.3).
 */
export function pairingKey(name: string): string {
  let key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const suffix of ['response', 'request', 'payload', 'dto', 'body']) {
    if (key.length > suffix.length && key.endsWith(suffix)) {
      key = key.slice(0, -suffix.length);
      break;
    }
  }
  return key;
}

export function operationKey(operation: DocOperation): string {
  if (operation.operationId !== undefined) return pairingKey(operation.operationId);
  return pairingKey(`${operation.method}${operation.path.replace(/[{}]/g, '')}`);
}

/**
 * Canonical endpoint path for comparison: `{id}` and `:id` are the same
 * endpoint spelled two ways, and raw equality reported them as an exact
 * ADDED + REMOVED pair. Parameter NAMES are collapsed too — `/users/{id}` and
 * `/users/{userId}` are one endpoint.
 */
export function normalizeEndpointPath(path: string): string {
  const collapsed = path.replace(/\{[^/}]*\}/g, '{}').replace(/:[^/]+/g, '{}');
  return collapsed.replace(/\/+$/, '') || '/';
}
