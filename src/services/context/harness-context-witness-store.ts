// src/services/context/harness-context-witness-store.ts
//
// The render ledger's read and write halves. The statusline calls the writer
// once per render; the probe calls the reader. Parsing and comparison live in
// siblings.

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getSessionDir } from '../session/getSessionDir.js';
import type { StatusLineStdin } from '../skills/skill-statusline-service.js';
import {
  HARNESS_CONTEXT_WITNESS_FILE,
  WITNESS_SCHEMA_VERSION,
  finiteNumber,
  type HarnessContextWitness,
  type PercentageUnit
} from './harness-context-witness-model.js';
import { parseHarnessWitness } from './harness-context-witness-parse.js';

export function harnessWitnessPath(projectRoot: string, sessionId: string): string {
  return `${getSessionDir(projectRoot, sessionId)}/${HARNESS_CONTEXT_WITNESS_FILE}`;
}

/**
 * What a read found.
 *
 * This used to be `HarnessContextWitness | null`, which collapsed four file
 * states — absent, unreadable, not JSON, not the shape this module writes —
 * into one `null`. The caller then had to guess the cause from the directory
 * alone and picked `not-rendered` whenever the directory existed, so a render
 * whose record was merely unreadable was reported as "the statusline has not
 * rendered here". The states are named here instead of re-derived by a second
 * look at the disk.
 */
export type HarnessWitnessRead =
  | { readonly kind: 'missing' }
  | { readonly kind: 'valid'; readonly witness: HarnessContextWitness }
  | { readonly kind: 'invalid' };

/** The parsed value as a plain record, or `null` when it is not one. */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function isPercentageUnit(value: unknown): value is PercentageUnit {
  return value === 'fraction' || value === 'percent' || value === 'unestablished';
}

/** The witness shape this module writes, read tolerantly from a plain record. */
function witnessFromRecord(record: Record<string, unknown>): HarnessContextWitness {
  const unit = record['usedPercentageUnit'];
  return {
    schemaVersion: finiteNumber(record['schemaVersion']) ?? WITNESS_SCHEMA_VERSION,
    capturedAt: typeof record['capturedAt'] === 'string' ? record['capturedAt'] : '',
    usedPercentage: finiteNumber(record['usedPercentage']),
    usedPercentageRaw: finiteNumber(record['usedPercentageRaw']),
    usedPercentageUnit: isPercentageUnit(unit) ? unit : null,
    modelWindowTokens: finiteNumber(record['modelWindowTokens']),
    usageTokens: finiteNumber(record['usageTokens']),
    outerSessionId: typeof record['outerSessionId'] === 'string' ? record['outerSessionId'] : null
  };
}

/**
 * Read the record for a session. Anything that exists but cannot be used as a
 * record reads as `invalid` — never as `missing`, which would erase the one
 * fact the file's existence carries: a render happened here.
 */
export function readHarnessWitness(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
}): HarnessWitnessRead {
  const path = harnessWitnessPath(input.projectRoot, input.sessionId);
  if (!existsSync(path)) return { kind: 'missing' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // Unreadable (permissions, a directory where the file belongs, a torn
    // read) and unparseable both land here. They are one fact for the caller:
    // the file is there and no record can be taken from it.
    return { kind: 'invalid' };
  }
  const record = asRecord(parsed);
  if (record === null) return { kind: 'invalid' };
  return { kind: 'valid', witness: witnessFromRecord(record) };
}

type WitnessParse =
  { readonly ok: true; readonly witness: HarnessContextWitness | null } | { readonly ok: false };

/**
 * Parse inside a try. The module's contract is that a render never throws, and
 * a payload shape the guards do not anticipate must become a missing
 * observation rather than a killed render.
 */
function safeParseWitness(input: {
  readonly stdin: StatusLineStdin | null;
  readonly nowMs: number;
}): WitnessParse {
  try {
    return { ok: true, witness: parseHarnessWitness({ stdin: input.stdin, nowMs: input.nowMs }) };
  } catch {
    return { ok: false };
  }
}

/**
 * A lower-information record does not replace a higher-information one. The
 * render that carries no readable percentage is still recorded when nothing
 * better is on disk — that is what tells "rendered, nothing usable" apart from
 * "never rendered" — but it does not overwrite a record whose percentage IS
 * readable, because that would silence a real comparison.
 */
function isLowerInformation(
  witness: HarnessContextWitness,
  projectRoot: string,
  sessionId: string
): boolean {
  if (witness.usedPercentage !== null) return false;
  const existing = readHarnessWitness({ projectRoot, sessionId });
  return existing.kind === 'valid' && existing.witness.usedPercentage !== null;
}

/** The in-place fallback used when the temp+rename path is unavailable. */
function writeWitnessInPlace(path: string, json: string): boolean {
  try {
    writeFileSync(path, json, 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Write the record, temp + rename first. A reader runs in ANOTHER process and
 * treats unreadable JSON as "no witness", so a torn read would be a silent
 * loss of the comparison. On Windows the rename can throw EPERM while the
 * reader holds the target open; the write then falls back to in-place, which
 * gives up atomicity for that one write rather than losing the sample.
 */
function writeWitnessFile(path: string, witness: HarnessContextWitness): boolean {
  const json = `${JSON.stringify(witness, null, 2)}\n`;
  const tempPath = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(tempPath, json, 'utf8');
    renameSync(tempPath, path);
    return true;
  } catch {
    rmSync(tempPath, { force: true });
    return writeWitnessInPlace(path, json);
  }
}

/**
 * Write this render's record. Returns whether a file was written.
 *
 * This is the only side effect on the statusline render path: one small file,
 * inside peaks-loop's own session directory, unable to influence any decision.
 * There is no `mkdir`: the session directory is created by the session layer,
 * and its absence is one of the honest reasons the witness can be missing.
 */
export function writeHarnessWitness(input: {
  readonly projectRoot: string | null;
  readonly sessionId: string | null;
  readonly stdin: StatusLineStdin | null;
  readonly nowMs: number;
}): boolean {
  const projectRoot = input.projectRoot;
  const sessionId = input.sessionId;
  if (projectRoot === null || sessionId === null) return false;
  const parsed = safeParseWitness(input);
  if (!parsed.ok || parsed.witness === null) return false;
  const path = harnessWitnessPath(projectRoot, sessionId);
  if (!existsSync(dirname(path))) return false;
  if (isLowerInformation(parsed.witness, projectRoot, sessionId)) return false;
  return writeWitnessFile(path, parsed.witness);
}
