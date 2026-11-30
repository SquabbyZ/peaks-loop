/**
 * The project-level criteria registry: one hashable bundle per lane.
 *
 * A bundle is the set of criteria in force when a dispatch was made, so a
 * record can later be replayed against the criteria that produced it. The hash
 * is order-insensitive: object keys are sorted at every level before the
 * sha256, so a semantically equal bundle always yields the same id.
 *
 * Reading is fail-closed. A missing, unreadable, malformed or wrongly shaped
 * bundle resolves to `null` — never to an empty bundle and never to an error —
 * so a broken registry cannot take a dispatch down with it.
 *
 * Storage is project-scoped, under `.peaks/control/` in the project root, so a
 * project's criteria history replays against that project alone.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface CriterionRef {
  readonly id: string;
  readonly layer: 'method' | 'implementation';
  readonly status: 'active' | 'suspect';
}

export interface CriteriaBundle {
  readonly version: string;
  readonly lane: string;
  readonly criteria: readonly CriterionRef[];
}

const HASH_HEX_LENGTH = 16;
const EMPTY_BUNDLE_VERSION = '1';
const SAFE_LANE = /^[A-Za-z0-9._-]+$/;

type BundleSource = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCriterionRef(value: unknown): value is CriterionRef {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    (value.layer === 'method' || value.layer === 'implementation') &&
    (value.status === 'active' || value.status === 'suspect')
  );
}

function isCriteriaBundle(value: unknown): value is CriteriaBundle {
  if (!isRecord(value)) return false;
  if (typeof value.version !== 'string' || typeof value.lane !== 'string') return false;
  return Array.isArray(value.criteria) && value.criteria.every(isCriterionRef);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isRecord(value)) {
    const pairs = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${pairs.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** The bundle a lane starts with: versioned, empty, and ready to be hashed. */
export function emptyCriteriaBundle(lane: string): CriteriaBundle {
  return { version: EMPTY_BUNDLE_VERSION, lane, criteria: [] };
}

/**
 * A 16-character sha256 prefix that is stable across key insertion order.
 *
 * `version` is excluded: the version IS this digest, so hashing it would make
 * the stamp impossible to re-derive from a stored bundle.
 */
export function hashCriteriaBundle(bundle: CriteriaBundle): string {
  const content: Record<string, unknown> = { ...bundle };
  delete content.version;
  const digest = createHash('sha256').update(stableStringify(content), 'utf8').digest('hex');
  return digest.slice(0, HASH_HEX_LENGTH);
}

/**
 * The on-disk location of a lane's bundle. A lane becomes a filename here, so
 * it must be a single safe path segment — an unsafe lane is refused before any
 * filesystem call rather than silently escaping the project.
 */
export function criteriaRegistryPath(projectRoot: string, lane: string): string {
  if (!SAFE_LANE.test(lane) || lane === '.' || lane === '..') {
    throw new Error(`lane must be a safe path segment: ${lane}`);
  }
  return join(projectRoot, '.peaks', 'control', 'criteria', `${lane}.json`);
}

function readBundleSource(projectRoot: string, lane: string): BundleSource {
  try {
    const filePath = criteriaRegistryPath(projectRoot, lane);
    return { ok: true, value: JSON.parse(readFileSync(filePath, 'utf8')) as unknown };
  } catch {
    // Missing, unreadable, unparseable, or an unsafe lane: there is no bundle
    // to trust, and the caller falls back to the empty one.
    return { ok: false };
  }
}

/** The lane's bundle, or `null` when none can be read without guessing. */
export function readCriteriaBundle(projectRoot: string, lane: string): CriteriaBundle | null {
  const source = readBundleSource(projectRoot, lane);
  if (!source.ok) return null;
  return isCriteriaBundle(source.value) ? source.value : null;
}

/** Persist a lane's bundle as pretty JSON, creating the registry directory. */
export function writeCriteriaBundle(
  projectRoot: string,
  lane: string,
  bundle: CriteriaBundle
): void {
  const filePath = criteriaRegistryPath(projectRoot, lane);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
}
