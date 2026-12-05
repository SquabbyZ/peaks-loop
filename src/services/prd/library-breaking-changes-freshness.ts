/**
 * F15 — the freshness check for the hand-curated breaking-changes table.
 *
 * `schemas/library-breaking-changes.meta.json` already carried
 * `lastUpdated` + `freshnessPolicyDays`, but nothing read them: the table sat
 * 184 days old while the policy said 180, and it was missing React 19 /
 * Tailwind 4 / React Router 7 entirely. A policy field no code checks is a
 * comment. This module makes staleness a named outcome a caller can act on
 * (re-run the version search) without turning it into a hard failure — a stale
 * table is still better than no table.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `schemas/` ships inside the peaks-loop package; a consumer project does
 *  not have one while still running `peaks scan libraries`. */
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const DEFAULT_FRESHNESS_POLICY_DAYS = 180;
export const LIBRARY_BREAKING_CHANGES_STALE = 'LIBRARY_BREAKING_CHANGES_STALE';
export const LIBRARY_BREAKING_CHANGES_META_INVALID = 'LIBRARY_BREAKING_CHANGES_META_INVALID';

export type BreakingChangesFreshness = {
  readonly available: boolean;
  readonly lastUpdated: string | null;
  readonly ageInDays: number | null;
  readonly thresholdDays: number;
  readonly stale: boolean;
  readonly code: string | null;
  readonly warning: string | null;
};

type MetaLike = {
  readonly lastUpdated?: unknown;
  readonly freshnessPolicyDays?: unknown;
};

const MS_PER_DAY = 86_400_000;

function thresholdFrom(meta: MetaLike): number {
  const raw = meta.freshnessPolicyDays;
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0
    ? raw
    : DEFAULT_FRESHNESS_POLICY_DAYS;
}

/** UTC-day age, so a run at any hour of the day yields the same integer. */
function ageInDays(lastUpdated: string, now: Date): number | null {
  const updatedMs = Date.parse(`${lastUpdated}T00:00:00Z`);
  if (!Number.isFinite(updatedMs)) return null;
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((todayMs - updatedMs) / MS_PER_DAY);
}

/**
 * Pure: judge a parsed meta object against a caller-supplied `now`. Stale and
 * invalid are different outcomes — invalid means the meta cannot support the
 * check at all, not that the table is fresh.
 */
export function assessLibraryBreakingChangesFreshness(
  meta: MetaLike,
  now: Date
): BreakingChangesFreshness {
  const thresholdDays = thresholdFrom(meta);
  const lastUpdated = typeof meta.lastUpdated === 'string' ? meta.lastUpdated.trim() : '';
  const age = lastUpdated.length > 0 ? ageInDays(lastUpdated, now) : null;
  if (age === null) {
    return {
      available: true,
      lastUpdated: lastUpdated.length > 0 ? lastUpdated : null,
      ageInDays: null,
      thresholdDays,
      stale: true,
      code: LIBRARY_BREAKING_CHANGES_META_INVALID,
      warning:
        'schemas/library-breaking-changes.meta.json has no usable lastUpdated date, so the ' +
        'table freshness cannot be verified. Re-verify the entries against the libraries’ ' +
        'official changelogs or `npm view <pkg> version` before relying on them.'
    };
  }
  const stale = age > thresholdDays;
  return {
    available: true,
    lastUpdated,
    ageInDays: age,
    thresholdDays,
    stale,
    code: stale ? LIBRARY_BREAKING_CHANGES_STALE : null,
    warning: stale
      ? `schemas/library-breaking-changes.data.json is ${age} days old (last touched ` +
        `${lastUpdated}, threshold ${thresholdDays} days). Re-run the library-version search ` +
        '(`npm view <pkg> version`, official changelog) before relying on these entries.'
      : null
  };
}

function isMetaLike(value: unknown): value is MetaLike {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseMeta(text: string): MetaLike | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Unparseable JSON is "cannot tell", not a silent success — the value falls
    // through to the single null return below, where the caller can see it.
    parsed = undefined;
  }
  return isMetaLike(parsed) ? parsed : null;
}

export type ResolvedBreakingChangesFreshness = BreakingChangesFreshness & {
  readonly path: string | null;
};

/**
 * Read the meta from the project (a repo may override it) or from the packaged
 * copy, then judge it. A missing/unreadable file reports `available: false`
 * with no warning — the caller's normal flow must not fail because a
 * hand-curated table is absent.
 */
export function readLibraryBreakingChangesFreshness(
  projectRoot: string,
  now: Date = new Date()
): ResolvedBreakingChangesFreshness {
  const candidates = [
    join(projectRoot, 'schemas', 'library-breaking-changes.meta.json'),
    join(PACKAGE_ROOT, 'schemas', 'library-breaking-changes.meta.json')
  ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (path === undefined) {
    return {
      available: false,
      lastUpdated: null,
      ageInDays: null,
      thresholdDays: DEFAULT_FRESHNESS_POLICY_DAYS,
      stale: false,
      code: null,
      warning: null,
      path: null
    };
  }
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return {
      available: false,
      lastUpdated: null,
      ageInDays: null,
      thresholdDays: DEFAULT_FRESHNESS_POLICY_DAYS,
      stale: false,
      code: null,
      warning: null,
      path
    };
  }
  const meta = parseMeta(text);
  if (meta === null) {
    return {
      ...assessLibraryBreakingChangesFreshness({}, now),
      path
    };
  }
  return { ...assessLibraryBreakingChangesFreshness(meta, now), path };
}
