/**
 * `src/services/observability/benchmark-hash.ts`
 *
 * A deterministic content hash for benchmark artifacts and measurement
 * records. Keys are sorted recursively before hashing, so the hash follows the
 * value rather than the order its object literal happened to use; no clock or
 * machine identity enters the digest.
 */

import { createHash } from 'node:crypto';

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const pairs = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
    return `{${pairs.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** The sha256 of a value's canonical JSON form. */
export function stableContentHash(value: unknown): string {
  return createHash('sha256').update(stableStringify(value), 'utf8').digest('hex');
}

/** The hash of a record without its own `contentHash` field. */
export function hashWithoutField(record: Record<string, unknown>, field: string): string {
  const rest: Record<string, unknown> = { ...record };
  delete rest[field];
  return stableContentHash(rest);
}
