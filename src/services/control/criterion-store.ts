/**
 * The project-level full-criterion store: one JSON document per criterion.
 *
 * A criterion is the asset the control loop injects into a dispatch, so this
 * store keeps the whole validated criterion — not the ref-only registry —
 * under `.peaks/control/criteria/<lane>/<id>.json`.
 *
 * Reading is fail-closed. A missing, unreadable, malformed or invalid document
 * resolves to `null`, and `listCriteria` skips a file it cannot validate rather
 * than throwing — so a damaged store cannot take a dispatch down with it.
 *
 * Storage is project-scoped. A lane or an id becomes a path segment here, so an
 * unsafe one is refused before any filesystem call rather than silently
 * escaping the project.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { validateCriterion, type Criterion } from './criterion.js';

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

type CriterionSource = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function isSafeSegment(name: string): boolean {
  return SAFE_SEGMENT.test(name) && name !== '.' && name !== '..';
}

function compareById(a: Criterion, b: Criterion): number {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** The on-disk directory of a lane's criteria. An unsafe lane is refused. */
export function criterionDir(projectRoot: string, lane: string): string {
  if (!isSafeSegment(lane)) throw new Error(`lane must be a safe path segment: ${lane}`);
  return join(projectRoot, '.peaks', 'control', 'criteria', lane);
}

function criterionPath(projectRoot: string, lane: string, id: string): string {
  if (!isSafeSegment(id)) throw new Error(`criterion id must be a safe path segment: ${id}`);
  return join(criterionDir(projectRoot, lane), `${id}.json`);
}

function readSource(filePath: string): CriterionSource {
  try {
    return { ok: true, value: JSON.parse(readFileSync(filePath, 'utf8')) as unknown };
  } catch {
    // Missing, unreadable or unparseable: there is no criterion to trust.
    return { ok: false };
  }
}

/** A validated criterion from a file, or null when the file cannot be trusted. */
function criterionFrom(filePath: string): Criterion | null {
  const source = readSource(filePath);
  if (!source.ok) return null;
  const verdict = validateCriterion(source.value);
  return verdict.ok ? verdict.value : null;
}

/** Persist a validated criterion as pretty JSON, creating the lane directory. */
export function writeCriterion(projectRoot: string, lane: string, criterion: Criterion): void {
  const verdict = validateCriterion(criterion);
  if (!verdict.ok) {
    throw new Error(`refusing to write an invalid criterion: ${verdict.errors.join(', ')}`);
  }
  const filePath = criterionPath(projectRoot, lane, criterion.id);
  mkdirSync(criterionDir(projectRoot, lane), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(verdict.value, null, 2)}\n`, 'utf8');
}

/** The criterion, or null when none can be read without guessing. */
export function readCriterion(projectRoot: string, lane: string, id: string): Criterion | null {
  if (!isSafeSegment(lane) || !isSafeSegment(id)) return null;
  return criterionFrom(criterionPath(projectRoot, lane, id));
}

/** Every valid criterion in a lane, sorted by id; unreadable files are skipped. */
export function listCriteria(projectRoot: string, lane: string): readonly Criterion[] {
  if (!isSafeSegment(lane)) return [];
  const dir = criterionDir(projectRoot, lane);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    // The lane directory does not exist (or is unreadable): no criteria.
    return [];
  }
  const criteria: Criterion[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const criterion = criterionFrom(join(dir, name));
    if (criterion !== null) criteria.push(criterion);
  }
  return criteria.sort(compareById);
}
