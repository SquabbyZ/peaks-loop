// tests/unit/services/context/_harness-context-witness-helpers.ts
//
// Shared fixtures for the harness-context-witness unit tests, split out of
// harness-context-witness.test.ts (5.0.8). Every fixture is moved verbatim;
// the afterEach cleanup became an explicitly-called function so each test file
// owns its lifecycle hook.

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { StatusLineStdin } from '~/src/services/skills/skill-statusline-service';
import {
  WITNESS_NUMERATOR_FRACTION,
  WITNESS_PERCENT_ROUNDING_FRACTION,
  WITNESS_SCHEMA_VERSION,
  compareHarnessWitness,
  readHarnessWitness,
  type HarnessContextWitness
} from '~/src/services/context/harness-context-witness';

export const SID = '2026-09-13-session-witness';
export const WINDOW = 1_000_000;

export const tmpRoots: string[] = [];

/** Remove every tmp project a case created; called from each file's afterEach. */
export function cleanupTmpRoots(): void {
  for (const root of tmpRoots) {
    try {
      if (existsSync(root)) rmSync(root, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
  tmpRoots.length = 0;
}

export function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-witness-'));
  tmpRoots.push(root);
  return root;
}

export function withSessionDir(root: string, sid = SID): string {
  const dir = join(root, '.peaks', '_runtime', sid);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export interface HarnessPayload {
  readonly session_id?: string;
  readonly context_window?: {
    readonly context_window_size?: unknown;
    readonly used_percentage?: unknown;
    readonly current_usage?: Record<string, unknown>;
  };
}

export function payloadOf(overrides: HarnessPayload = {}): StatusLineStdin {
  return {
    session_id: 'outer-harness-sid',
    workspace: { current_dir: '/tmp/project' },
    context_window: {
      context_window_size: WINDOW,
      used_percentage: 30,
      current_usage: {
        input_tokens: 200_000,
        cache_read_input_tokens: 90_000,
        cache_creation_input_tokens: 10_000,
        output_tokens: 4_000
      }
    },
    ...overrides
  };
}

/** The `usageTokens` the payload above must parse to (output_tokens excluded). */
export const PAYLOAD_USAGE_TOKENS = 300_000;

/**
 * The comparison fixtures read 90% of the window, and 900,000 of its tokens.
 *
 * IT USED TO BE 30%, AND THAT WAS PART OF THE DEFECT (repair cycle 2). The
 * guard's residual for a window difference carries the WITNESS's ratio, so a
 * sample at 30% of the window cannot separate the smallest real difference from
 * the budget's uncertainty, and `agree` there was a claim it could not support.
 * Every fixture in this file sat at 30% — the one region where the guard was
 * quiet about a real gap — so no case here could have caught it. 90% is also
 * where the guard actually runs: the probe's consumers care about the band
 * around the auto-compact threshold, not about an early session.
 */
export const PEAKS_RATIO_FIXTURE = 0.9;
export const PEAKS_TOKENS_FIXTURE = 900_000;

export function witnessOf(overrides: Partial<HarnessContextWitness> = {}): HarnessContextWitness {
  const usedPercentage =
    overrides.usedPercentage === undefined ? PEAKS_RATIO_FIXTURE : overrides.usedPercentage;
  return {
    schemaVersion: WITNESS_SCHEMA_VERSION,
    capturedAt: '2026-09-13T10:00:00.000Z',
    usedPercentage,
    // consistent with `usedPercentage` unless a case is specifically about the
    // raw value / the reading taken from it
    usedPercentageRaw: usedPercentage,
    usedPercentageUnit: usedPercentage === null ? null : 'fraction',
    modelWindowTokens: WINDOW,
    usageTokens: PEAKS_TOKENS_FIXTURE,
    outerSessionId: null,
    ...overrides
  };
}

/**
 * The witness a read found, or `null` — the shape most cases here assert on.
 * The read itself returns a tagged union (`missing` / `valid` / `invalid`)
 * because those are three different facts; a case that is ABOUT the difference
 * calls `readHarnessWitness` directly.
 */
export function witnessAt(root: string, sid = SID): HarnessContextWitness | null {
  const read = readHarnessWitness({ projectRoot: root, sessionId: sid });
  return read.kind === 'valid' ? read.witness : null;
}

/** Probe side: peaks-loop measured 900,000 tokens against a 1,000,000 window. */
export function compareWith(
  witness: HarnessContextWitness | null,
  overrides: Record<string, unknown> = {}
) {
  return compareHarnessWitness({
    witness,
    peaksRatio: PEAKS_RATIO_FIXTURE,
    peaksTokens: PEAKS_TOKENS_FIXTURE,
    peaksWindowTokens: WINDOW,
    outerSessionId: null,
    ...overrides
  });
}

// The tolerance this fixture must produce. Written as the formula, not as a
// literal, so a change to either contributor shows up as a failing case rather
// than as a silently different budget.
export const FRESH_TOLERANCE =
  (WITNESS_PERCENT_ROUNDING_FRACTION * WINDOW + WITNESS_NUMERATOR_FRACTION * PEAKS_TOKENS_FIXTURE) /
  WINDOW;

/**
 * The field this case reads back off the witness file on disk.
 *
 * The case is "the sample landed in exactly one file, not an append log", and
 * the file's own `schemaVersion` is how the read path decides it is talking to
 * a v1 witness. Naming it keeps the read from being an `any` read against
 * nothing the moment the writer stops stamping it.
 */
export const harnessWitnessFile = z.looseObject({ schemaVersion: z.number() });
