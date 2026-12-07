/**
 * rid `2026-09-13-statusline-window-witness` — AC1: capture the harness's OWN
 * context numbers into the session runtime path, with its refusals and its
 * atomic write. Split out of harness-context-witness.test.ts (5.0.8); every
 * case is moved verbatim. The comparison itself lives in the sibling file.
 *
 * Dimensions covered: behavior (parse), integration (real fs boundary).
 * Omitted: render (the comparison envelope lives in the sibling file), a11y
 * (no human-visible surface beyond the one-way sentence asserted there).
 *
 * Style: BDD given/when/then per peaks-loop 4.0.11+ contract.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { normalizePath } from '~/src/shared/path-utils';
import { parseJson } from '~/src/shared/json-parse';
import type { StatusLineStdin } from '~/src/services/skills/skill-statusline-service';
import {
  WITNESS_SCHEMA_VERSION,
  harnessWitnessPath,
  parseHarnessWitness,
  writeHarnessWitness
} from '~/src/services/context/harness-context-witness';
import {
  PAYLOAD_USAGE_TOKENS,
  SID,
  WINDOW,
  cleanupTmpRoots,
  harnessWitnessFile,
  makeProject,
  payloadOf,
  witnessAt,
  withSessionDir
} from './_harness-context-witness-helpers.js';

// One switch, off by default: makes `renameSync` fail the way Windows fails it
// when the reader holds the target open. Every other `node:fs` export is the
// real one, so the case below is the only one that sees it.
const __rename = vi.hoisted(() => ({ fail: false }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      if (__rename.fail)
        throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
      return actual.renameSync(...args);
    }
  };
});

declareDimensions(
  'tests/unit/services/context/harness-context-witness-capture.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the comparison envelope lives in the sibling file' },
    {
      dim: 'a11y',
      reason:
        'No human-visible output beyond the one-way sentence, asserted in the sibling behavior suite.'
    }
  ]
);

afterEach(cleanupTmpRoots);

describe('harness context witness — capture (AC1)', () => {
  describe('(behavior)', () => {
    it('when the payload carries a context_window, should parse it into the recorded shape', () => {
      // given / when
      const parsed = parseHarnessWitness({
        stdin: payloadOf(),
        nowMs: Date.parse('2026-09-13T10:00:00.000Z')
      });
      // then: every field the comparison needs, and the raw usage components
      // summed the same way peaks-loop sums its own transcript estimate.
      expect(parsed).not.toBeNull();
      expect(parsed!.usedPercentage).toBeCloseTo(0.3, 10);
      expect(parsed!.modelWindowTokens).toBe(WINDOW);
      expect(parsed!.usageTokens).toBe(PAYLOAD_USAGE_TOKENS);
      expect(parsed!.outerSessionId).toBe('outer-harness-sid');
      expect(parsed!.capturedAt).toBe('2026-09-13T10:00:00.000Z');
    });

    it('when used_percentage is already a fraction, should keep it (unit is inferred, not assumed)', () => {
      // given: a payload whose own token snapshot agrees with the fraction
      // reading — 300,000 tokens of a 1,000,000 window is the 0.3 it reports
      const payload = payloadOf({
        context_window: {
          context_window_size: WINDOW,
          used_percentage: 0.3,
          current_usage: { input_tokens: 300_000 }
        }
      });
      // then
      const parsed = parseHarnessWitness({ stdin: payload, nowMs: 0 })!;
      expect(parsed.usedPercentage).toBeCloseTo(0.3, 10);
      expect(parsed.usedPercentageRaw).toBe(0.3);
      expect(parsed.usedPercentageUnit).toBe('fraction');
    });

    it('should read a bare `1` as 1%, not as a full window (the witness settles the unit)', () => {
      // given: an integer-percent payload reporting 1% — 10,000 of 1,000,000.
      // Read as a fraction this is 100% of the window, which is a state the
      // harness does not report, and it would turn a unit misread into a
      // confident 70-point "disagreement" with a probe reading 30%.
      const payload = payloadOf({
        context_window: {
          context_window_size: WINDOW,
          used_percentage: 1,
          current_usage: { input_tokens: 10_000 }
        }
      });
      // when
      const parsed = parseHarnessWitness({ stdin: payload, nowMs: 0 })!;
      // then: the one reading consistent with the payload's own tokens
      expect(parsed.usedPercentage).toBeCloseTo(0.01, 10);
      expect(parsed.usedPercentageRaw).toBe(1);
      expect(parsed.usedPercentageUnit).toBe('percent');
    });

    it('should read a value above 1 as a percent by range alone, and keep it', () => {
      // given: 1.2 is out of range as a fraction and in range as a percent —
      // it is not refused (the old (1, 1.5] hole), and the snapshot agreeing
      // makes this the easy case
      const payload = payloadOf({
        context_window: {
          context_window_size: WINDOW,
          used_percentage: 1.2,
          current_usage: { input_tokens: 12_000 }
        }
      });
      // when / then
      const parsed = parseHarnessWitness({ stdin: payload, nowMs: 0 })!;
      expect(parsed.usedPercentage).toBeCloseTo(0.012, 10);
      expect(parsed.usedPercentageUnit).toBe('percent');
    });

    it('should read a value just above 1 as a percent by range alone, even when the snapshot points the other way', () => {
      // THE PIN ON `FRACTION_MAX`. Its value decides anything only on a payload
      // that contradicts itself: 1.0001 has exactly one in-range reading
      // (percent), and a snapshot saying 20% of the window fits neither
      // reading. The rule is that RANGE outranks the snapshot above this
      // threshold, and the threshold is 1 — at the repo's env / statusline
      // threshold of 1.5 this payload falls to the snapshot instead and is
      // stored as 1.0001, i.e. 100.01% of the window.
      const payload = payloadOf({
        context_window: {
          context_window_size: WINDOW,
          used_percentage: 1.0001,
          current_usage: { input_tokens: 200_000 }
        }
      });
      // when / then
      const parsed = parseHarnessWitness({ stdin: payload, nowMs: 0 })!;
      expect(parsed.usedPercentageUnit).toBe('percent');
      expect(parsed.usedPercentage).toBeCloseTo(0.010001, 10);
    });

    it('should take the nearer of the two readings when the snapshot sits between them', () => {
      // THE PIN ON THE MIDPOINT. The two in-range readings of a raw value differ
      // by exactly 100x, so the boundary between them is their geometric
      // midpoint — `raw / 10`, which is 0.05 for this 0.5. Neither payload below
      // is self-consistent (0.5 is neither 3% nor 70% of the window); what they
      // pin is which side of that boundary the snapshot falls on, and therefore
      // that the boundary is where the doc says it is.
      const nearerThePercent = parseHarnessWitness({
        stdin: payloadOf({
          context_window: {
            context_window_size: WINDOW,
            used_percentage: 0.5,
            current_usage: { input_tokens: 30_000 }
          }
        }),
        nowMs: 0
      })!;
      const nearerTheFraction = parseHarnessWitness({
        stdin: payloadOf({
          context_window: {
            context_window_size: WINDOW,
            used_percentage: 0.5,
            current_usage: { input_tokens: 70_000 }
          }
        }),
        nowMs: 0
      })!;
      expect(nearerThePercent.usedPercentageUnit).toBe('percent');
      expect(nearerThePercent.usedPercentage).toBeCloseTo(0.005, 10);
      expect(nearerTheFraction.usedPercentageUnit).toBe('fraction');
      expect(nearerTheFraction.usedPercentage).toBeCloseTo(0.5, 10);
    });

    it('should refuse a percentage below zero as well as above the scale, and keep it', () => {
      // Only the upper bound of the scale had a case. Without the lower one a
      // negative reading falls through to the unit rule, is stored as a
      // negative ratio, and compares as a confident disagreement.
      const payload = payloadOf({
        context_window: {
          context_window_size: WINDOW,
          used_percentage: -1,
          current_usage: { input_tokens: 10_000 }
        }
      });
      const parsed = parseHarnessWitness({ stdin: payload, nowMs: 0 })!;
      expect(parsed.usedPercentage).toBeNull();
      expect(parsed.usedPercentageRaw).toBe(-1);
      expect(parsed.usedPercentageUnit).toBeNull();
    });

    it('when nothing in the payload settles the scale, should record the value without taking a reading', () => {
      // given: `used_percentage` with no token snapshot at all — no
      // `context_window_size` and no `current_usage`. 1 is in range as a
      // fraction (100%) and as a percent (1%), and the two readings differ by
      // 100x. The repo's convention elsewhere is fraction-first; applying it
      // here is what read a "used 1%" payload as a full window and produced a
      // confident disagreement — with a sentence blaming the two denominators —
      // against a probe reading 90%.
      const payload = payloadOf({
        context_window: { context_window_size: WINDOW, used_percentage: 1 }
      });
      // when
      const parsed = parseHarnessWitness({ stdin: payload, nowMs: 0 })!;
      // then: the value is kept and NO reading is taken. The control is the
      // bare-`1` case above: the same payload WITH a snapshot resolves.
      expect(parsed.usedPercentage).toBeNull();
      expect(parsed.usedPercentageRaw).toBe(1);
      expect(parsed.usedPercentageUnit).toBe('unestablished');
    });

    it('when used_percentage is on neither scale, should keep the raw value and refuse to compare', () => {
      // given
      const payload = payloadOf({
        context_window: { context_window_size: WINDOW, used_percentage: 150, current_usage: {} }
      });
      // when
      const parsed = parseHarnessWitness({ stdin: payload, nowMs: 0 });
      // then: the value is NOT discarded — a refused payload and a render that
      // never happened must not look the same on disk
      expect(parsed).not.toBeNull();
      expect(parsed!.usedPercentage).toBeNull();
      expect(parsed!.usedPercentageRaw).toBe(150);
      expect(parsed!.usedPercentageUnit).toBeNull();
    });

    it('when the payload has no context_window, should record the render without inventing a number', () => {
      const parsed = parseHarnessWitness({
        stdin: { session_id: 'x' },
        nowMs: 0
      });
      expect(parsed).not.toBeNull();
      expect(parsed!.usedPercentage).toBeNull();
      expect(parsed!.usedPercentageRaw).toBeNull();
      expect(parsed!.modelWindowTokens).toBeNull();
      expect(parsed!.usageTokens).toBeNull();
    });

    it('when context_window is `null`, should read it as "no context block" rather than throw', () => {
      // REGRESSION (repair cycle 3). `null` is what a JSON producer writes for
      // "present key, no value", and this field's value is the harness's to
      // choose. The guard tested only `undefined`, so `null.context_window_size`
      // threw — out of this function, past `writeHarnessWitness`'s only `try`,
      // out of `runDefaultStatuslineRender` and out of the commander action,
      // with NO line emitted: measured against the real CLI, exit 1, empty
      // stdout, UNHANDLED_ERROR, and the user's status bar blank for the
      // session. The control is the case above — the key absent — which must
      // produce the identical record, and does.
      const parsed = parseHarnessWitness({
        stdin: { session_id: 'x', context_window: null } as unknown as StatusLineStdin,
        nowMs: 0
      });
      expect(parsed).not.toBeNull();
      expect(parsed!.usedPercentage).toBeNull();
      expect(parsed!.usedPercentageRaw).toBeNull();
      expect(parsed!.modelWindowTokens).toBeNull();
      expect(parsed!.usageTokens).toBeNull();
      expect(parsed).toEqual(parseHarnessWitness({ stdin: { session_id: 'x' }, nowMs: 0 }));
    });

    it('when there is no payload at all, should record nothing (a TTY render is not a harness render)', () => {
      expect(parseHarnessWitness({ stdin: null, nowMs: 0 })).toBeNull();
    });
  });

  describe('(integration)', () => {
    it('when the session dir exists, should write the witness under `.peaks/_runtime/<sid>/`', () => {
      // given
      const root = makeProject();
      const sessionDir = withSessionDir(root);
      // when
      const written = writeHarnessWitness({
        projectRoot: root,
        sessionId: SID,
        stdin: payloadOf(),
        nowMs: 0
      });
      // then: on disk, under the session runtime path (normalised), and readable back
      expect(written).toBe(true);
      const path = harnessWitnessPath(root, SID);
      expect(existsSync(path)).toBe(true);
      expect(normalizePath(path).startsWith(normalizePath(sessionDir))).toBe(true);
      // ...and NOT anywhere the harness owns
      expect(existsSync(join(root, '.claude', 'settings.json'))).toBe(false);
      expect(witnessAt(root)!.usageTokens).toBe(PAYLOAD_USAGE_TOKENS);
      // ...and no partial state is left behind: the write goes through a temp
      // file, so a concurrent reader can never see half a witness
      expect(readdirSync(dirname(path)).filter((name) => name.includes('.tmp-'))).toEqual([]);
    });

    it('when the session dir is missing, should not create it and not write', () => {
      const root = makeProject();
      expect(
        writeHarnessWitness({ projectRoot: root, sessionId: SID, stdin: payloadOf(), nowMs: 0 })
      ).toBe(false);
      expect(existsSync(join(root, '.peaks'))).toBe(false);
    });

    it('when the payload has no context_window, should still record the render, without a number', () => {
      // given
      const root = makeProject();
      withSessionDir(root);
      // when
      const written = writeHarnessWitness({
        projectRoot: root,
        sessionId: SID,
        stdin: { session_id: 'x' },
        nowMs: 0
      });
      // then: a render DID happen here, and the file says so — that is what
      // separates "the payload had nothing to read" from "nothing rendered"
      expect(written).toBe(true);
      const read = witnessAt(root);
      expect(read).not.toBeNull();
      expect(read!.usedPercentage).toBeNull();
      expect(read!.usedPercentageRaw).toBeNull();
    });

    it('when a second render happens, should overwrite — the latest render is the witness', () => {
      const root = makeProject();
      withSessionDir(root);
      writeHarnessWitness({ projectRoot: root, sessionId: SID, stdin: payloadOf(), nowMs: 0 });
      const changed = payloadOf({
        context_window: {
          context_window_size: WINDOW,
          used_percentage: 61,
          current_usage: { input_tokens: 610_000 }
        }
      });
      writeHarnessWitness({ projectRoot: root, sessionId: SID, stdin: changed, nowMs: 1 });
      const read = witnessAt(root);
      expect(read!.usedPercentage).toBeCloseTo(0.61, 10);
      expect(read!.usageTokens).toBe(610_000);
      // then: exactly one file, not an append log
      expect(
        parseJson(readFileSync(harnessWitnessPath(root, SID), 'utf8'), harnessWitnessFile)
          .schemaVersion
      ).toBe(WITNESS_SCHEMA_VERSION);
    });

    it('when the rename cannot replace the file, should still land the sample', () => {
      // given: the rename failing the way it fails on Windows when the reader
      // — the probe, in another process — holds the target open. The control
      // for this case is the case above: unmocked, the temp path is used and
      // no `.tmp-` file is left behind.
      const root = makeProject();
      const dir = withSessionDir(root);
      writeFileSync(
        harnessWitnessPath(root, SID),
        '{"schemaVersion":2,"usedPercentage":0.99}\n',
        'utf8'
      );
      __rename.fail = true;
      try {
        // when
        const written = writeHarnessWitness({
          projectRoot: root,
          sessionId: SID,
          stdin: payloadOf(),
          nowMs: 0
        });
        // then: the observation survives — dropping it here would be the exact
        // silent loss the temp+rename exists to remove
        expect(written).toBe(true);
      } finally {
        __rename.fail = false;
      }
      expect(witnessAt(root)!.usageTokens).toBe(PAYLOAD_USAGE_TOKENS);
      expect(readdirSync(dir).filter((name) => name.includes('.tmp-'))).toEqual([]);
    });
  });
});
