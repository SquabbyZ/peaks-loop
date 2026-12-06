// tests/unit/ide/claude-code-adapter-self-lock.test.ts
//
// The acceptance table for the self-lock, plus the conservative-fallback and
// reverse-scan cases from the transcript integration suite.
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
  'tests/unit/ide/claude-code-adapter-self-lock.test.ts',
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

  // The acceptance table, reproduced end to end through the SAME composition
  // the CLI uses: `readContextPercent` (which resolves the harness window from
  // the adapter's own declarations) followed by `syncHarnessWindowForProject`
  // (the probe sync). The RATIO follows the evidence; a window the file already
  // configures stays put, because a probe may only fill an empty slot.
  describe('Scenario: acceptance — the self-lock, row by row', () => {
    const WINDOW_KEY = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW';

    function makeProject(): string {
      const project = mkdtempSync(join(tmpdir(), 'peaks-ratchet-'));
      projects.push(project);
      return project;
    }

    /** One probe + sync, exactly as `peaks code context-now` performs them. */
    function probeAndSync(project: string, env: NodeJS.ProcessEnv = {}) {
      const probe = readContextPercent({
        projectRoot: project,
        sessionId: 'peaks-sid',
        outerSessionId: outer,
        env
      });
      const sync = syncHarnessWindowForProject({
        projectRoot: project,
        env,
        tokens: probe.capacityTokens ?? null
      });
      return { probe, sync };
    }

    function windowOnDisk(project: string): string | undefined {
      const raw = readFileSync(join(project, '.claude', 'settings.local.json'), 'utf8');
      return (JSON.parse(raw) as { env?: Record<string, string> }).env?.[WINDOW_KEY];
    }

    it('row 1 — a 30K-token session resolves the 200K default and writes it to the harness', () => {
      const project = makeProject();
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 30_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      const { probe, sync } = probeAndSync(project);
      // then: the unrecognised model defaults to 200K, and BOTH sides get it
      expect(probe.capacityTokens).toBe(200_000);
      expect(probe.capacitySource).toBe('default');
      expect(sync!.action).toBe('written');
      expect(windowOnDisk(project)).toBe('200000');
    });

    it('row 2 — the SAME session grows to 500K: must resolve 1M without rewriting the configured file', () => {
      const project = makeProject();
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 30_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      probeAndSync(project);
      expect(windowOnDisk(project)).toBe('200000');
      // when: the same session grows 16× (the transcript's latest usage entry)
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 500_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      const { probe, sync } = probeAndSync(project);
      // then: the late 1M rescue fires through the harness layer (no ratchet)...
      expect(probe.capacityTokens).toBe(1_000_000);
      expect(probe.ratio).toBeCloseTo(0.5, 5);
      // ...and the probe STILL may not rewrite the configured file:
      expect(sync!.action).toBe('skipped');
      expect(sync!.reason).toBe('file-configures-window');
      expect(sync!.previousTokens).toBe(200_000);
      expect(windowOnDisk(project)).toBe('200000');
    });

    it('row 3 — control: with the key deleted, the resolution is unchanged (1M)', () => {
      const project = makeProject();
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 30_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      probeAndSync(project);
      // given: the key removed, as the QA control does
      writeFileSync(
        join(project, '.claude', 'settings.local.json'),
        `${JSON.stringify({ env: {} }, null, 2)}\n`,
        'utf8'
      );
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 500_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      // when: the probe runs with no harness window at all
      const { probe } = probeAndSync(project);
      // then: identical to row 2 — 1M, ratio 0.5 (the harness layer added
      //       nothing to the answer; it is not the source of the pin)
      expect(probe.capacityTokens).toBe(1_000_000);
      expect(probe.ratio).toBeCloseTo(0.5, 5);
    });

    it('row 4 — a running session whose env is frozen at the OLD window must not flip back or ratchet', () => {
      const project = makeProject();
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 30_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      probeAndSync(project);
      // given: the session's process env, which the harness captured at
      //        start-up and which does NOT change when the file does
      const frozen: NodeJS.ProcessEnv = { [WINDOW_KEY]: '200000' };
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 500_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      // when: the session probes again with the stale env still in place
      const second = probeAndSync(project, frozen);
      expect(second.probe.capacityTokens).toBe(1_000_000);
      expect(second.sync!.action).toBe('skipped');
      expect(second.sync!.reason).toBe('file-configures-window');
      // then: the NEXT probe re-derives the same 1M (no decay, no ratchet),
      //       and the project file stays the configuration
      const third = probeAndSync(project, frozen);
      expect(third.probe.capacityTokens).toBe(1_000_000);
      expect(third.probe.ratio).toBeCloseTo(0.5, 5);
      expect(third.sync!.action).toBe('skipped');
      expect(windowOnDisk(project)).toBe('200000');
    });

    // Defect 2 of the round-2 dispatch: the write must REACH A HUMAN. The
    // user accepted peaks-loop writing their harness settings on one condition
    // — 要告知. `peaks code auto-compact` syncs the same file as
    // `context-now`, so it must say so too; a write only one of the two
    // commands reports is not a notice.
    it('the auto-compact path reports the write too (the notice cannot live in only one command)', async () => {
      const project = makeProject();
      writeTranscript(outer, [
        usageLine('deepseek-v4-flash', {
          input_tokens: 30_000,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0
        })
      ]);
      // when: the orchestrator runs (below threshold — the sync still writes).
      // `PEAKS_OUTER_SESSION_ID` is how the transcript (and so a token window)
      // is reached; without it the probe has no window and there is nothing to
      // sync, which is a different path.
      const result = await runAutoCompact({
        projectRoot: project,
        sessionId: 'peaks-sid',
        env: { PEAKS_OUTER_SESSION_ID: outer }
      });
      // then: the message names the key, the value and the rollback command
      expect(result.code).toBe('AUTO_COMPACT_SKIP');
      expect(result.message).toContain('WROTE CLAUDE_CODE_AUTO_COMPACT_WINDOW=200000');
      expect(result.message).toContain('Rollback: `peaks compact harness-window --reset`');
      expect(windowOnDisk(project)).toBe('200000');
    });
  });

  it('when the harness window is unparseable, should resolve no harness layer and fall through, never crash', () => {
    // given: a hand-edited key the reader resolves to no harness layer (`null`)
    // when: the fallback resolves the window without a harness layer
    // then: it answers from the heuristic — no crash, no override
    writeTranscript(outer, [usageLine('deepseek-v4-flash[1M]', { input_tokens: 100_000 })]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: {}
    });
    expect(probe!.capacityTokens).toBe(1_000_000);
    expect(probe!.capacitySource).toBe('model-heuristic');
  });

  it('when no entry carries a numeric message.usage, should return null (conservative)', () => {
    const noUsage = JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: 'hello' }
    });
    writeTranscript(outer, [noUsage, noUsage]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe).toBeNull();
  });

  it('when usage fields are non-numeric, should return null (conservative)', () => {
    writeTranscript(outer, [
      JSON.stringify({
        type: 'assistant',
        message: {
          model: 'claude-3-5-sonnet-20241022',
          usage: { input_tokens: 'a lot', cache_read_input_tokens: null }
        }
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe).toBeNull();
  });

  it('large-file reverse-scan reads only a tail chunk, not the whole file', () => {
    const big = '12e57453-9999-8888-7777-666655554444';
    const hashDir = join(home, '.claude', 'projects', '-Users-large');
    mkdirSync(hashDir, { recursive: true });
    const junkLine = JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: 'x'.repeat(200) }
    });
    const tailLine = usageLine('claude-3-5-sonnet-20241022', {
      input_tokens: 100_000,
      cache_read_input_tokens: 50_000,
      cache_creation_input_tokens: 10_000
    });
    const lines: string[] = [];
    for (let i = 0; i < 10_000; i++) lines.push(junkLine);
    lines.push(tailLine);
    writeFileSync(join(hashDir, `${big}.jsonl`), lines.join('\n') + '\n', 'utf8');

    __fsMocks.readFileSyncPaths.length = 0;
    __fsMocks.readSyncTotalBytes = 0;

    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: big
    });
    expect(probe).not.toBeNull();
    expect(probe!.rawTokens).toBe(160_000);

    // The transcript jsonl was NOT loaded whole via readFileSync.
    const transcriptReads = __fsMocks.readFileSyncPaths.filter((p) => p.endsWith(`${big}.jsonl`));
    expect(transcriptReads).toHaveLength(0);

    // Reverse scan read only a bounded tail (≤ one 64KB chunk), far less than
    // the multi-MB file.
    expect(__fsMocks.readSyncTotalBytes).toBeGreaterThan(0);
    expect(__fsMocks.readSyncTotalBytes).toBeLessThanOrEqual(64 * 1024);
  });

  it('when outerSessionId present, should find the transcript keyed on the OUTER id (not the peaks sid)', () => {
    const outerId = '12e57453-1111-2222-3333-444455556666';
    const peaksSid = '2026-09-01-session-ABCD';
    const hashDir = join(home, '.claude', 'projects', '-Users-bar');
    mkdirSync(hashDir, { recursive: true });
    // Claude names the transcript by the OUTER session UUID.
    writeFileSync(
      join(hashDir, `${outerId}.jsonl`),
      usageLine('claude-3-5-sonnet-20241022', {
        input_tokens: 10_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      }) + '\n',
      'utf8'
    );

    const found = fallback()({
      projectRoot: '/tmp/x',
      sessionId: peaksSid,
      outerSessionId: outerId
    });
    expect(found).not.toBeNull();
    expect(found!.source).toBe('transcript-estimate');

    // outerSessionId absent → transcript lookup skipped → null (the mismatch bug:
    // searching by the peaks sid would never match the OUTER-id transcript).
    const missing = fallback()({ projectRoot: '/tmp/x', sessionId: peaksSid });
    expect(missing).toBeNull();
  });

  it('when no matching transcript exists, should return null (caller → conservative-fallback)', () => {
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: '12e57453-absent'
    });
    expect(probe).toBeNull();
  });

  it('when readdirSync raises ReferenceError, should surface to caller (not swallowed)', () => {
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
    __fsMocks.readdirSync = () => {
      throw new ReferenceError('require is not defined in ES module scope');
    };
    try {
      expect(() =>
        fallback()({ projectRoot: '/tmp/x', sessionId: 'peaks-sid', outerSessionId: 'outer-1' })
      ).toThrow(ReferenceError);
    } finally {
      __fsMocks.readdirSync = null;
    }
  });
});
