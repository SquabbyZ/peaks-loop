// tests/unit/cli/statusline-cli-integration-render.test.ts
//
// Primary `peaks statusline` rendering, the 10-second completed expiry and the
// ASCII env override, split out of statusline-cli-integration.test.ts (5.0.7).
// Every case is moved verbatim; the harness/RPC plumbing lives in the sibling
// helper modules.
//
// Dimensions covered: render, behavior, integration (real subprocess + fs).
// Omitted: a11y (rendered-label hygiene lives in the compact file).

import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import {
  DIST_ENTRY,
  TEST_NOW_MS,
  active,
  basename,
  makeRecord,
  seedLifecycle,
  writePresence,
  writeSessionFile
} from './_statusline-cli-harness.js';
import {
  registerStatuslineSuiteHooks,
  runStatuslineStdin,
  stripped
} from './_statusline-cli-rpc.js';

declareDimensions(
  'tests/unit/cli/statusline-cli-integration-render.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'rendered-label hygiene lives in the compact file' }]
);

registerStatuslineSuiteHooks();

describe('Scenario: suite guards', () => {
  it(
    'when invoked, should dist/cli/index.js exists at suite start (rejection #5: build before subprocess tests)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      expect(existsSync(DIST_ENTRY)).toBe(true);
    }
  );
});

describe('Scenario: render — primary `peaks statusline` with stdin renders the documented full line per state', () => {
  beforeEach(() => {
    if (!active) return;
    writeSessionFile(active);
    writePresence(active);
    // Clear any compact records left over from a previous test so
    // the "no lifecycle" baseline case is truly free of compact state.
    // Includes the canonical lifecycle AND every legacy fallback path
    // that decideCompactStatusline reads when lifecycle is missing:
    //   <sessionDir>/auto-compact-pending.json     (legacy v1)
    //   <sessionDir>/compact-history.jsonl        (legacy v1)
    //   <sessionDir>/txt/auto-compact-pending.json (legacy v2)
    const sessionDir = dirname(active.lifecyclePath);
    rmSync(active.lifecyclePath, { force: true });
    rmSync(join(sessionDir, 'auto-compact-pending.json'), { force: true });
    rmSync(join(sessionDir, 'compact-history.jsonl'), { force: true });
    rmSync(join(sessionDir, 'txt', 'auto-compact-pending.json'), { force: true });
  });

  it(
    'when invoked, should normal C1 (no lifecycle): "Peaks ● peaks-rd › <basename>"',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      rmSync(active.lifecyclePath, { force: true });
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      // The brand prefix + a breathing active glyph + skill + (gate hidden
      // — `implementation` is not in ATTENTION_GATE_LABELS) + root label.
      // CLI appends a trailing newline; the primary line consumer (Claude
      // Code) reads it as-is. The active glyph rotates through the
      // breathing set every 480ms (`●◐◑◒◓`), so we assert on the stable
      // substrings rather than pinning the exact glyph.
      //
      // Slice 2026-08-04 rid-005 + slice 4-B/C: the renderer dropped the
      // `↑peaks-code` bee-tier parent marker. With NO in-flight leaf
      // dispatch seeded, `activeLeaf === null` and the line collapses to
      // `${dot} ${skill}${modeToken}` — so the expected shape is
      // `● peaks-rd [full-auto]`.
      expect(stripped(r.stdout)).toMatch(/^Peaks [●◐◑◒◓] peaks-rd \[full-auto\] → /);
      expect(stripped(r.stdout)).toContain(basename(active.projectRoot));
    }
  );

  it(
    'when invoked, should queued lifecycle: primary line carries the queued compact segment',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      seedLifecycle(
        active,
        makeRecord({ stage: 'queued', updatedAt: new Date(TEST_NOW_MS).toISOString() })
      );
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(stripped(r.stdout)).toContain('queued');
      expect(stripped(r.stdout)).toContain('[░░░░░░░░]');
    }
  );

  it(
    'when invoked, should compacting lifecycle: primary line carries the 4-cell compact segment',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      seedLifecycle(
        active,
        makeRecord({ stage: 'compacting', updatedAt: new Date(TEST_NOW_MS).toISOString() })
      );
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(stripped(r.stdout)).toContain('[████░░░░]');
      expect(stripped(r.stdout)).toContain('compacting');
    }
  );

  it(
    'when invoked, should completed lifecycle (within 10s window): primary line carries the 8-cell compact segment with after-ratio',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      // Slice 2026-08-07-statusline-flake: pin `updatedAt` to the suite's
      // pinned `TEST_NOW_MS` (same clock the subprocess receives via
      // `--now`) so the 10s completed-expiry window check is in-range by
      // construction, not by race. The subprocess may sit descheduled
      // for several seconds under full-suite concurrency, which previously
      // aged the lifecycle out of the window and collapsed the primary
      // line to the C1 baseline.
      const updatedAt = new Date(TEST_NOW_MS).toISOString();
      seedLifecycle(active, makeRecord({ stage: 'completed', afterRatio: 0.42, updatedAt }));
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(stripped(r.stdout)).toContain('[████████]');
      // The primary line formats the after-ratio as a percentage (`.toFixed(0)`),
      // not the raw 0..1 decimal. The compact subcommand path preserves the
      // raw decimal (`→ 0.42`); the primary line strips the leading zero for
      // visual density.
      expect(stripped(r.stdout)).toContain('42%');
    }
  );

  it(
    'when invoked, should failed lifecycle: primary line carries the failed segment + failedAt (errorSummary is in the compact subcommand, not the primary line)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      seedLifecycle(
        active,
        makeRecord({
          stage: 'failed',
          failedAt: 'compacting',
          errorSummary: 'synthetic failure for integration test',
          updatedAt: new Date(TEST_NOW_MS).toISOString()
        })
      );
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      // The primary line shows the failed segment + failedAt cell. The
      // errorSummary is intentionally NOT in the primary line (it's a noisy
      // long field) — it surfaces on the compact subcommand via
      // `peaks statusline compact`, which IS what the diagnostic surface is.
      expect(stripped(r.stdout)).toContain('[████░░░░]');
      expect(stripped(r.stdout)).toContain('failed');
      expect(stripped(r.stdout)).toContain('compacting');
    }
  );

  it(
    'when invoked, should back to normal (lifecycle removed): primary line returns to the C1 baseline',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      seedLifecycle(
        active,
        makeRecord({
          stage: 'completed',
          afterRatio: 0.5,
          updatedAt: new Date(TEST_NOW_MS).toISOString()
        })
      );
      // Remove the lifecycle to simulate "compact done, indicator expires".
      // The 10s expiry is tested separately below.
      rmSync(active.lifecyclePath, { force: true });
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(stripped(r.stdout)).toMatch(/^Peaks [●◐◑◒◓] peaks-rd \[full-auto\] → /);
      expect(stripped(r.stdout)).toContain(basename(active.projectRoot));
    }
  );
});

// ---------------------------------------------------------------------------
// behavior — 10-second completed expiry
// ---------------------------------------------------------------------------

describe('Scenario: behavior — completed lifecycle EXPIRES after 10s in the primary state (rejection design requirement)', () => {
  it(
    'when invoked, should completed lifecycle recorded 15s ago → primary line falls back to C1 baseline (no green ✓)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      // Use 15s ago (well past the 10s expiry) so the test is robust to
      // wall-clock elapsed during the suite. Slice 2026-08-07-statusline-
      // flake: offset from the suite's pinned `TEST_NOW_MS` (NOT from
      // `Date.now()`) so the offset is measured against the subprocess's
      // `--now` clock, not the test runner's wall clock.
      const fifteenSecondsAgo = new Date(TEST_NOW_MS - 15_000).toISOString();
      seedLifecycle(
        active,
        makeRecord({
          stage: 'completed',
          afterRatio: 0.42,
          updatedAt: fifteenSecondsAgo
        })
      );
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      // The 10-second expiry has elapsed: the compact segment is suppressed,
      // the primary line returns to the C1 baseline (active presence + brand).
      expect(stripped(r.stdout)).toMatch(/^Peaks [●◐◑◒◓] peaks-rd \[full-auto\] → /);
      expect(stripped(r.stdout)).toContain(basename(active.projectRoot));
      expect(stripped(r.stdout)).not.toContain('✓');
      expect(stripped(r.stdout)).not.toMatch(/\[[█░]+]/);
    }
  );

  it(
    'when invoked, should completed lifecycle recorded 1s ago → primary line STILL shows the compact segment (within window)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      // Use 1s ago (not 9s) so the test is robust to the 30+ second
      // wall-clock the full 24-test suite can take. The 9s case would
      // race the 10s expiry on a slow CI run. Slice 2026-08-07-statusline-
      // flake: offset from the suite's pinned `TEST_NOW_MS` so the offset
      // is measured against the subprocess's `--now` clock.
      const oneSecondAgo = new Date(TEST_NOW_MS - 1_000).toISOString();
      seedLifecycle(
        active,
        makeRecord({
          stage: 'completed',
          afterRatio: 0.42,
          updatedAt: oneSecondAgo
        })
      );
      const r = await runStatuslineStdin(active);
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(stripped(r.stdout)).toContain('[████████]');
    }
  );
});

// ---------------------------------------------------------------------------
// behavior — PEAKS_STATUSLINE_ASCII=1 adapter-internal env override
// ---------------------------------------------------------------------------

describe('Scenario: behavior — PEAKS_STATUSLINE_ASCII=1 env override drops the renderer to the ASCII palette (rejection #2)', () => {
  it(
    'when invoked, should primary line under PEAKS_STATUSLINE_ASCII=1 is byte-identical ASCII (no Unicode-extra glyphs)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      seedLifecycle(
        active,
        makeRecord({ stage: 'compacting', updatedAt: new Date(TEST_NOW_MS).toISOString() })
      );
      const r = await runStatuslineStdin(active, { PEAKS_STATUSLINE_ASCII: '1' });
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      // ASCII palette uses `+` for compacting and `#`/`-` for the bar.
      // No `●`, no `█`, no `░` — those are Unicode-extra glyphs.
      expect(r.stdout).toContain('+');
      expect(r.stdout).toContain('####');
      expect(r.stdout).not.toContain('●');
      expect(r.stdout).not.toContain('█');
      expect(r.stdout).not.toContain('░');
    }
  );

  it(
    'when invoked, should NO_COLOR=1 takes precedence over PEAKS_STATUSLINE_ASCII="": default unicode, no ANSI',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      const r = await runStatuslineStdin(active, {
        NO_COLOR: '1',
        PEAKS_STATUSLINE_ASCII: ''
      });
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      // Breathing glyph rotates through ●◐◑◒◓ every 480ms; assert the
      // set rather than pinning the exact glyph.
      expect(stripped(r.stdout)).toMatch(/[●◐◑◒◓]/);
      expect(r.stdout).not.toContain('\x1b[');
    }
  );

  it(
    'when invoked, should PEAKS_STATUSLINE_ASCII=0 is treated as "unset" (does not force ASCII)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the test setup
      // when:  the function under test is invoked
      // then:  the result matches the expectation
      if (!active) throw new Error('harness not active');
      writeSessionFile(active);
      writePresence(active);
      const r = await runStatuslineStdin(active, { PEAKS_STATUSLINE_ASCII: '0' });
      expect(r.status === 0 || r.signal === 'SIGTERM').toBe(true);
      expect(stripped(r.stdout)).toMatch(/[●◐◑◒◓]/);
    }
  );
});
