// tests/unit/ide/claude-code-adapter-statusline.test.ts
//
// Statusline-key parsing and env-model resolution for the Claude Code adapter.
// Covers the statusline keys and the env-model resolver precedence; the
// explicit context-window override lives in claude-code-adapter-override.test.ts.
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
  'tests/unit/ide/claude-code-adapter-statusline.test.ts',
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

describe('Scenario: behavior — statusline key parsing', () => {
  it('when statusline has contextPercent (0..1), should read it directly', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(
      join(home, '.claude', 'statusline-state.json'),
      JSON.stringify({ contextPercent: 0.42 }),
      'utf8'
    );

    const probe = fallback()({ projectRoot: '/tmp/x', sessionId: 'peaks-sid' });
    expect(probe).not.toBeNull();
    expect(probe!.source).toBe('statusline-poll');
    expect(probe!.ratio).toBeCloseTo(0.42);
    expect(probe!.ide).toBe('claude-code');
  });

  it('when statusline has context_usage_percent (>1.5), should divide by 100', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(
      join(home, '.claude', 'statusline-state.json'),
      JSON.stringify({ context_usage_percent: 72 }),
      'utf8'
    );

    const probe = fallback()({ projectRoot: '/tmp/x', sessionId: 'peaks-sid' });
    expect(probe!.source).toBe('statusline-poll');
    expect(probe!.ratio).toBeCloseTo(0.72);
  });

  it('when statusline has contextPercentUsed, should clamp to [0,1]', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(
      join(home, '.claude', 'statusline-state.json'),
      JSON.stringify({ contextPercentUsed: 1.2 }),
      'utf8'
    );

    const probe = fallback()({ projectRoot: '/tmp/x', sessionId: 'peaks-sid' });
    expect(probe!.source).toBe('statusline-poll');
    expect(probe!.ratio).toBe(1);
  });

  it('when statusline JSON is broken, should surface SyntaxError (not swallowed)', () => {
    __fsMocks.existsSync = () => true;
    __fsMocks.readFileSync = () => '{ broken json';
    try {
      expect(() => fallback()({ projectRoot: '/tmp/x', sessionId: 'peaks-sid' })).toThrow(
        SyntaxError
      );
    } finally {
      __fsMocks.existsSync = null;
      __fsMocks.readFileSync = null;
    }
  });
});

describe('Scenario: behavior — env-model resolver precedence + [1M] suffix window', () => {
  it('when ANTHROPIC_MODEL is set alongside later candidates, should resolve it first', () => {
    // given: env carries ANTHROPIC_MODEL plus later-precedence candidate vars
    // when: resolveClaudeModelFromEnv runs
    // then: the ANTHROPIC_MODEL value wins (documented precedence #1)
    expect(
      resolveClaudeModelFromEnv({
        ANTHROPIC_MODEL: 'deepseek-v4-flash[1M]',
        ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-4-5',
        CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-4-5'
      })
    ).toBe('deepseek-v4-flash[1M]');
  });

  it('when ANTHROPIC_MODEL is absent, should resolve the first non-empty default', () => {
    // given: only ANTHROPIC_DEFAULT_SONNET_MODEL is set
    // when: resolveClaudeModelFromEnv runs
    // then: returns the sonnet default id
    expect(
      resolveClaudeModelFromEnv({
        ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-4-5[1M]'
      })
    ).toBe('claude-sonnet-4-5[1M]');
  });

  it('when only CLAUDE_CODE_SUBAGENT_MODEL is set, should resolve it', () => {
    // given: only the sub-agent model var is present
    // when: resolveClaudeModelFromEnv runs
    // then: returns the sub-agent model id
    expect(
      resolveClaudeModelFromEnv({
        CLAUDE_CODE_SUBAGENT_MODEL: 'deepseek-v4-flash[1M]'
      })
    ).toBe('deepseek-v4-flash[1M]');
  });

  it('when a higher-precedence value is whitespace-only, should skip to the next non-empty candidate', () => {
    // given: ANTHROPIC_MODEL is blank and a later default is a real id
    // when: resolveClaudeModelFromEnv runs
    // then: skips the blank value and resolves the later default
    expect(
      resolveClaudeModelFromEnv({
        ANTHROPIC_MODEL: '   ',
        ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-4-5-20251001'
      })
    ).toBe('claude-haiku-4-5-20251001');
  });

  it('when env is empty or undefined, should return undefined so the transcript model drives the window', () => {
    // given: no model env vars in an empty map, and an undefined env
    // when: resolveClaudeModelFromEnv runs
    // then: returns undefined for both (transcript fallback path)
    expect(resolveClaudeModelFromEnv({})).toBeUndefined();
    expect(resolveClaudeModelFromEnv(undefined)).toBeUndefined();
  });

  it('when the model id carries an uppercase [1M] suffix marker, modelContextWindowTokens should return 1,000,000', () => {
    // given: a Claude Code model id with the [1M] suffix (e.g. deepseek-v4-flash[1M])
    // when: modelContextWindowTokens runs
    // then: returns the 1M window (matches `1m` case-insensitively)
    expect(modelContextWindowTokens('deepseek-v4-flash[1M]')).toBe(1_000_000);
  });

  it('when the model id is unknown with no suffix and not on the allowlist, should keep the 200K safe default', () => {
    // given: an unknown suffix-less model id that is not an allowlisted 1M model
    // when: modelContextWindowTokens runs
    // then: returns the 200_000 safe default
    expect(modelContextWindowTokens('deepseek-v4-flash')).toBe(200_000);
  });
});
