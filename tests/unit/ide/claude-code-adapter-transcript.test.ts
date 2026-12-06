// tests/unit/ide/claude-code-adapter-transcript.test.ts
//
// Transcript outer-session-id lookup and token-ratio resolution for the Claude
// Code adapter (the first half of the integration suite).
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
  'tests/unit/ide/claude-code-adapter-transcript.test.ts',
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

  it('when transcript has a usage entry, should return transcript-estimate with token ratio (200K window)', () => {
    // Non-1M model → 200K window; 100K + 50K + 10K = 160K → ratio 0.8
    writeTranscript(outer, [
      usageLine('claude-3-5-sonnet-20241022', {
        input_tokens: 100_000,
        cache_read_input_tokens: 50_000,
        cache_creation_input_tokens: 10_000
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe).not.toBeNull();
    expect(probe!.source).toBe('transcript-estimate');
    expect(probe!.ratio).toBeCloseTo(160_000 / 200_000, 5);
    expect(probe!.rawTokens).toBe(160_000);
    expect(probe!.capacityTokens).toBe(200_000);
  });

  it('when transcript exists under a Mac-nested hash dir, should still find + parse it', () => {
    const deep = join(home, '.claude', 'projects', '-Users-foo-bar', 'nested-level');
    mkdirSync(deep, { recursive: true });
    writeFileSync(
      join(deep, `${outer}.jsonl`),
      usageLine('claude-3-5-sonnet-20241022', {
        input_tokens: 40_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      }) + '\n',
      'utf8'
    );
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe).not.toBeNull();
    expect(probe!.source).toBe('transcript-estimate');
    expect(probe!.ratio).toBeCloseTo(40_000 / 200_000, 5);
  });

  it('should use the LATEST usage entry, not an older one (reverse scan)', () => {
    writeTranscript(outer, [
      usageLine('claude-3-5-sonnet-20241022', {
        input_tokens: 10,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      }),
      usageLine('claude-3-5-sonnet-20241022', {
        input_tokens: 100_000,
        cache_read_input_tokens: 50_000,
        cache_creation_input_tokens: 10_000
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe!.rawTokens).toBe(160_000);
    expect(probe!.ratio).toBeCloseTo(0.8, 5);
  });

  it('when model is a known 1M-context model (allowlist), should use 1,000,000 window', () => {
    writeTranscript(outer, [
      usageLine('claude-sonnet-4-5-20250929', {
        input_tokens: 500_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe!.capacityTokens).toBe(1_000_000);
    expect(probe!.ratio).toBeCloseTo(500_000 / 1_000_000, 5);
  });

  it('when model id carries a "1m" suffix, should use 1,000,000 window', () => {
    writeTranscript(outer, [
      usageLine('some-vendor-model-2025-1m', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe!.capacityTokens).toBe(1_000_000);
    expect(probe!.ratio).toBeCloseTo(100_000 / 1_000_000, 5);
  });

  it('when env ANTHROPIC_MODEL carries a [1M] suffix but the transcript model drops it, should use the 1M window env-first', () => {
    // given: a transcript whose message.model is the suffix-less id, and env ANTHROPIC_MODEL=<model>[1M]
    // when: the transcript fallback runs with that env
    // then: capacityTokens is 1_000_000 (env-first), not the 200_000 the transcript model alone would imply
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: { ANTHROPIC_MODEL: 'deepseek-v4-flash[1M]' }
    });
    expect(probe).not.toBeNull();
    expect(probe!.source).toBe('transcript-estimate');
    expect(probe!.capacityTokens).toBe(1_000_000);
    expect(probe!.ratio).toBeCloseTo(100_000 / 1_000_000, 5);
  });

  it('when env has no model vars, should fall back to the transcript message.model window', () => {
    // given: a transcript whose message.model is a known 1M allowlist model, and an env with no model vars
    // when: the transcript fallback runs with an empty env map
    // then: the transcript model drives the window (1_000_000), preserving the pre-env behavior
    writeTranscript(outer, [
      usageLine('claude-sonnet-4-5-20250929', {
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
    expect(probe).not.toBeNull();
    expect(probe!.capacityTokens).toBe(1_000_000);
    expect(probe!.ratio).toBeCloseTo(500_000 / 1_000_000, 5);
  });

  it('when tokens exceed 200K on an unknown model, should infer a ≥1M window', () => {
    writeTranscript(outer, [
      usageLine('unknown-future-model', {
        input_tokens: 300_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe!.capacityTokens).toBe(1_000_000);
    expect(probe!.ratio).toBeCloseTo(300_000 / 1_000_000, 5);
  });

  it('should clamp ratio to 1 when tokens exceed even the 1M window', () => {
    writeTranscript(outer, [
      usageLine('claude-sonnet-4-5-20250929', {
        input_tokens: 1_500_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer
    });
    expect(probe!.ratio).toBe(1);
  });

  // Slice 2026-09-09-context-window-override — the user report: a third-party
  // model id with no `[1M]` suffix reports a 5×-inflated ratio because the
  // window silently defaults to 200K. The explicit override + capacitySource
  // make that diagnosable and fixable in one read.
  it('when PEAKS_CONTEXT_WINDOW_TOKENS is set, should use it as the window and tag capacitySource env-override', () => {
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: { PEAKS_CONTEXT_WINDOW_TOKENS: '400000' }
    });
    expect(probe).not.toBeNull();
    expect(probe!.capacityTokens).toBe(400_000);
    expect(probe!.capacitySource).toBe('env-override');
    expect(probe!.ratio).toBeCloseTo(100_000 / 400_000, 5);
  });

  it('when config context.windowTokens is set (env absent), should tag capacitySource config', () => {
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const probe = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: {},
      configWindowTokens: 400_000
    });
    expect(probe!.capacityTokens).toBe(400_000);
    expect(probe!.capacitySource).toBe('config');
    expect(probe!.ratio).toBeCloseTo(0.25, 5);
  });

  it('when no override is set, should tag capacitySource from the winning heuristic layer', () => {
    writeTranscript(outer, [
      usageLine('deepseek-v4-flash[1M]', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const known = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: outer,
      env: {}
    });
    expect(known!.capacitySource).toBe('model-heuristic');

    const unknownOuter = '12e57453-default-source-0000-000000000000';
    writeTranscript(unknownOuter, [
      usageLine('deepseek-v4-flash', {
        input_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0
      })
    ]);
    const unknown = fallback()({
      projectRoot: '/tmp/x',
      sessionId: 'peaks-sid',
      outerSessionId: unknownOuter,
      env: {}
    });
    expect(unknown!.capacitySource).toBe('default');
    expect(unknown!.capacityTokens).toBe(200_000);
  });

  it('when an explicit override is in effect, the late 1M rescue must NOT fight it', () => {
    // given: 500K observed tokens (which would trigger the ≥1M rescue) and a
    //        pinned 400K window
    // when: the transcript fallback runs
    // then: the pinned window wins — no silent bump to 1M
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
      env: { PEAKS_CONTEXT_WINDOW_TOKENS: '400000' }
    });
    expect(probe!.capacityTokens).toBe(400_000);
    expect(probe!.capacitySource).toBe('env-override');
    expect(probe!.ratio).toBe(1);
  });
});
