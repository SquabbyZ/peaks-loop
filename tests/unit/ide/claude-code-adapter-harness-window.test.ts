// tests/unit/ide/claude-code-adapter-harness-window.test.ts
//
// Harness-window precedence and the self-lock regression (the second half of the
// transcript integration suite).
// Split out of claude-code-adapter-compact.test.ts (5.0.7). Every case is moved
// verbatim; the vi.mock scaffold is duplicated per file by design (vitest hoists
// it per module).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

const __home = vi.hoisted(() => ({ value: '' }));
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, homedir: () => __home.value };
});

const __fsMocks = vi.hoisted(() => ({
  readdirSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  existsSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  readFileSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  openSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  readSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  closeSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  // Instrumentation for the reverse-scan bounded-read assertion.
  readFileSyncPaths: [] as string[],
  readSyncTotalBytes: 0
}));
vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    readdirSync: (...args: unknown[]) => {
      if (__fsMocks.readdirSync) return __fsMocks.readdirSync(...args);
      return (actual.readdirSync as (...a: unknown[]) => unknown)(...args);
    },
    existsSync: (...args: unknown[]) => {
      if (__fsMocks.existsSync) return __fsMocks.existsSync(...args);
      return (actual.existsSync as (...a: unknown[]) => unknown)(...args);
    },
    readFileSync: (...args: unknown[]) => {
      if (__fsMocks.readFileSync) return __fsMocks.readFileSync(...args);
      __fsMocks.readFileSyncPaths.push(String((args as unknown[])[0]));
      return (actual.readFileSync as (...a: unknown[]) => unknown)(...args);
    },
    openSync: (...args: unknown[]) => {
      if (__fsMocks.openSync) return __fsMocks.openSync(...args);
      return (actual.openSync as (...a: unknown[]) => unknown)(...args);
    },
    readSync: (...args: unknown[]) => {
      if (__fsMocks.readSync) return __fsMocks.readSync(...args);
      const n = (actual.readSync as (...a: unknown[]) => unknown)(...args) as number;
      __fsMocks.readSyncTotalBytes += n;
      return n;
    },
    closeSync: (...args: unknown[]) => {
      if (__fsMocks.closeSync) return __fsMocks.closeSync(...args);
      return (actual.closeSync as (...a: unknown[]) => unknown)(...args);
    }
  };
});

declareDimensions(
  'tests/unit/ide/claude-code-adapter-harness-window.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'adapter fallback returns a probe; shape is asserted inside behavior cases'
    },
    { dim: 'a11y', reason: 'no human-facing text in the fallback path' }
  ]
);

import {
  CLAUDE_CODE_ADAPTER,
  CONTEXT_WINDOW_TOKENS_ENV_VAR,
  modelContextWindowTokens,
  parseContextWindowOverride,
  resolveClaudeModelFromEnv,
  resolveContextWindow
} from '~/src/services/ide/adapters/claude-code-adapter';
import {
  readContextPercent,
  syncHarnessWindowForProject
} from '~/src/services/context/auto-compact-reader';
import { runAutoCompact } from '~/src/services/code/auto-compact-orchestrator';

/** Temp project roots created by the acceptance-table cases. */
const projects: string[] = [];

const fallback = () => CLAUDE_CODE_ADAPTER.compact!.readContextPercentFallback!;

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'peaks-cc-adapter-'));
  __home.value = home;
  __fsMocks.readFileSyncPaths.length = 0;
  __fsMocks.readSyncTotalBytes = 0;
});

afterEach(() => {
  __home.value = '';
  for (const root of projects) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
  projects.length = 0;
  __fsMocks.readdirSync = null;
  __fsMocks.existsSync = null;
  __fsMocks.readFileSync = null;
  __fsMocks.openSync = null;
  __fsMocks.readSync = null;
  __fsMocks.closeSync = null;
  setImmediate(() => {
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  });
});

describe('Scenario: integration — transcript outer-session-id lookup + token ratio', () => {
  const outer = '12e57453-aaaa-bbbb-cccc-ddddeeeeffff';

  /** Write a transcript under the mocked homedir's projects tree. */
  function writeTranscript(outerId: string, lines: string[]): void {
    const hashDir = join(home, '.claude', 'projects', '-Users-foo-bar');
    mkdirSync(hashDir, { recursive: true });
    writeFileSync(join(hashDir, `${outerId}.jsonl`), lines.join('\n') + '\n', 'utf8');
  }

  /** A single jsonl line carrying a `message.usage` + `message.model`. */
  function usageLine(model: string, usage: Record<string, number>): string {
    return JSON.stringify({ type: 'assistant', message: { model, usage } });
  }

  it('regression: the late 1M rescue still fires when the window came from the heuristic/default layer', () => {
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash', {
        input_tokens: 500_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: {}
    });
    expect(probe!.capacityTokens).toBe(1_000_000);
    expect(probe!.capacitySource).toBe('default');
  });

  // Slice 2026-09-13-auto-compact-trigger-ownership (T1) — the window
  // peaks-loop configured for the harness is a resolution LAYER, and it must
  // outrank config + the model heuristic or the two sides drift (the user's
  // 1M-window model was being measured against a 200K default, so peaks-loop's
  // "95%" landed at 190K while the harness waited for ~967K).
  it('when the harness window is set and no human pin exists, should beat the model heuristic', () => {
    // given: a `[1M]` model and a harness window written by an earlier probe
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash[1M]', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    // when: the transcript fallback runs
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: {},
      harnessWindowTokens: 850_000
    });
    // then: the window both sides actually use wins over the model-name guess
    expect(probe!.capacityTokens).toBe(850_000);
    expect(probe!.capacitySource).toBe('harness-env');
    expect(probe!.ratio).toBeCloseTo(100_000 / 850_000, 5);
  });

  it('when a human pin also exists, should let the pin win over the harness window (propagation, not shadowing)', () => {
    // given: a config pin of 500K while a stale 850K harness window is in force
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    // when: the transcript fallback runs
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: {},
      configWindowTokens: 500_000,
      harnessWindowTokens: 850_000
    });
    // then: the pin decides — and the probe's own denominator is what the
    //       caller then syncs into the harness, so the conflict closes on the
    //       same command instead of leaving the setting silently ignored
    expect(probe!.capacityTokens).toBe(500_000);
    expect(probe!.capacitySource).toBe('config');
  });

  it('when both PEAKS_CONTEXT_WINDOW_TOKENS and the harness window are set, should keep the explicit pin on top', () => {
    // given: a hand-exported pin plus the window peaks-loop wrote
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    // when: the transcript fallback runs
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: { PEAKS_CONTEXT_WINDOW_TOKENS: '300000' },
      harnessWindowTokens: 850_000
    });
    // then: the existing top-precedence contract is unchanged
    expect(probe!.capacityTokens).toBe(300_000);
    expect(probe!.capacitySource).toBe('env-override');
  });

  // Slice 2026-09-13-auto-compact-trigger-ownership, ROUND 2 — the self-lock.
  //
  // Round 1 exempted `harness-env` from the late 1M rescue outright, on the
  // grounds that the harness key is the number the harness compacts against.
  // That reasoning has a hole: the key is written FROM peaks-loop's own
  // resolution, so exempting it means peaks-loop only ever believes its own
  // earlier output. A first-time mis-resolution (unrecognised model → the
  // 200_000 default) then becomes permanent — written to disk, read back, and
  // never correctable, leaving the ratio saturated at 1.0 while the session
  // grows past the pin. The exemption is now conditional on PROVENANCE: a
  // value peaks-loop wrote may be corrected by evidence, a value a human set
  // may not (rewriting that one would destroy an explicit setting, and persist
  // the destruction).
  describe('Scenario: regression — the harness window must not lock peaks-loop out', () => {
    it('when peaks-loop WROTE the window and the session outgrows it, should bump to 1M (the self-lock broken)', () => {
      // given: the QA table's row 2 — 500K observed, a 200K window that
      //        peaks-loop itself wrote (an unrecognised model's default)
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 500_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      // when: the fallback resolves with the provenance marker matching
      const probe = fallback()({
        projectRoot: '/tmp/x',
        sessionId: 'peaks-sid',
        outerSessionId: outer,
        env: {},
        harnessWindowTokens: 200_000,
        harnessWindowPeakWritten: true
      });
      // then: evidence overrules peaks-loop's own output — the caller then
      //       syncs this very number back, so both sides move together
      expect(probe!.capacityTokens).toBe(1_000_000);
      expect(probe!.capacitySource).toBe('harness-env');
      expect(probe!.ratio).toBeCloseTo(500_000 / 1_000_000, 5);
    });

    it("when a HUMAN set the window, should NOT fight it — an explicit pin is not peaks-loop's to rewrite", () => {
      // given: the same 500K observed against a hand-set 200K window
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 500_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      // when: the fallback resolves with no peaks provenance
      const probe = fallback()({
        projectRoot: '/tmp/x',
        sessionId: 'peaks-sid',
        outerSessionId: outer,
        env: {},
        harnessWindowTokens: 200_000,
        harnessWindowPeakWritten: false
      });
      // then: the pin stands — bumping (and persisting the bump) would replace
      //       a window the user chose with one peaks-loop prefers. The ratio
      //       saturates, and that is the honest reading: relative to the window
      //       the harness will actually fire at, this session IS over it.
      expect(probe!.capacityTokens).toBe(200_000);
      expect(probe!.capacitySource).toBe('harness-env');
      expect(probe!.ratio).toBe(1);
    });

    it('when provenance is unknown (no marker), should default to NOT bumping', () => {
      // given: a bare window value with no provenance information at all
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 500_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      // when: the fallback resolves without the flag
      const probe = fallback()({
        projectRoot: '/tmp/x',
        sessionId: 'peaks-sid',
        outerSessionId: outer,
        env: {},
        harnessWindowTokens: 200_000
      });
      // then: the safe direction — do not rewrite what you did not write
      expect(probe!.capacityTokens).toBe(200_000);
      expect(probe!.capacitySource).toBe('harness-env');
    });
  });
});
