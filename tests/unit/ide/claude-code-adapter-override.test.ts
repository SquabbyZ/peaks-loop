// tests/unit/ide/claude-code-adapter-override.test.ts
//
// Explicit context-window override precedence and its source tag, plus the
// E2 pin-above-model-estimate warning, for the Claude Code adapter.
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
  'tests/unit/ide/claude-code-adapter-override.test.ts',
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

describe('Scenario: behavior — explicit context-window override precedence + source', () => {
  const ENV = CONTEXT_WINDOW_TOKENS_ENV_VAR;

  it('when both env and config overrides are set, should let the env override win (env > config)', () => {
    // given: env + config carry different positive integers
    // when: resolveContextWindow runs
    // then: the env value + source 'env-override' win
    const out = resolveContextWindow('deepseek-v4-flash', {
      env: { [ENV]: '800000' },
      configWindowTokens: 500_000
    });
    expect(out.tokens).toBe(800_000);
    expect(out.source).toBe('env-override');
  });

  it('when only the config override is set, should beat the model heuristic (config > heuristic)', () => {
    // given: a model the heuristic would map to 1M, plus a config override of 300K
    // when: resolveContextWindow runs
    // then: the config value wins with source 'config' (explicit beats heuristic)
    const out = resolveContextWindow('deepseek-v4-flash[1M]', { configWindowTokens: 300_000 });
    expect(out.tokens).toBe(300_000);
    expect(out.source).toBe('config');
  });

  it('when no override is set, should report the heuristic source for a known 1M model', () => {
    // given: no env / config override and a `[1M]`-suffixed model id
    // when: resolveContextWindow runs
    // then: source is 'model-heuristic' with the 1M window
    expect(resolveContextWindow('deepseek-v4-flash[1M]', { env: {} })).toEqual({
      tokens: 1_000_000,
      source: 'model-heuristic'
    });
    expect(resolveContextWindow('claude-opus-4-5-20251101', { env: {} }).source).toBe(
      'model-heuristic'
    );
    // regression: the documented allowlist ids still resolve to 1M
    expect(modelContextWindowTokens('claude-opus-4')).toBe(1_000_000);
    expect(modelContextWindowTokens('claude-sonnet-4')).toBe(1_000_000);
  });

  it('when no override is set and the model is unknown, should report source default with 200K', () => {
    // given: no override and an unrecognised suffix-less model id
    // when: resolveContextWindow runs
    // then: source is 'default' with the 200_000 safe default
    expect(resolveContextWindow('deepseek-v4-flash', { env: {} })).toEqual({
      tokens: 200_000,
      source: 'default'
    });
    expect(resolveContextWindow('', { env: {} }).source).toBe('default');
  });

  it('when the env override is invalid (0 / negative / non-numeric / NaN), should warn and fall through', () => {
    // given: invalid env override values and a config override of 400K
    // when: resolveContextWindow runs
    // then: each invalid value is ignored with a warning; config still wins
    for (const bad of ['0', '-1', 'abc', 'NaN', '', '1.5', 'Infinity']) {
      const warnings: string[] = [];
      const out = resolveContextWindow('deepseek-v4-flash', {
        env: { [ENV]: bad },
        configWindowTokens: 400_000,
        onInvalidOverride: (m) => warnings.push(m)
      });
      expect(out).toEqual({ tokens: 400_000, source: 'config' });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(ENV);
    }
  });

  it('when the config override is invalid, should warn and fall through to the heuristic', () => {
    // given: an invalid config override and a `[1M]` model id
    // when: resolveContextWindow runs
    // then: the config value is ignored with a warning; the heuristic wins
    const warnings: string[] = [];
    const out = resolveContextWindow('deepseek-v4-flash[1M]', {
      env: {},
      configWindowTokens: 0,
      onInvalidOverride: (m) => warnings.push(m)
    });
    expect(out).toEqual({ tokens: 1_000_000, source: 'model-heuristic' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('context.windowTokens');
  });

  it('when both overrides are invalid, should warn twice and fall through to the default', () => {
    // given: invalid env AND config overrides
    // when: resolveContextWindow runs
    // then: both are ignored (2 warnings) and the 200K default wins
    const warnings: string[] = [];
    const out = resolveContextWindow('deepseek-v4-flash', {
      env: { [ENV]: 'nope' },
      configWindowTokens: -5,
      onInvalidOverride: (m) => warnings.push(m)
    });
    expect(out).toEqual({ tokens: 200_000, source: 'default' });
    expect(warnings).toHaveLength(2);
  });

  it('when the harness window is out of band, should warn once and fall through to the heuristic (keeping the no-crash contract)', () => {
    // given: a number at the harness seam that is not a window
    const warnings: string[] = [];
    // when: resolveContextWindow runs
    const out = resolveContextWindow('deepseek-v4-flash[1M]', {
      env: {},
      harnessWindowTokens: -1,
      onInvalidOverride: (m) => warnings.push(m)
    });
    // then: the bad layer is ignored with one warning naming it, and the
    //       heuristic answers — a bad harness number must not crash the probe,
    //       and the warning never echoes settings-file text (MED-2)
    expect(out).toEqual({ tokens: 1_000_000, source: 'model-heuristic' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('harness auto-compact window');
    expect(warnings[0]).not.toContain('500k');
  });

  it('when the harness window is valid, should outrank the model heuristic but lose to BOTH human pins', () => {
    // given: no pins at all, and a harness window above a model-name guess
    // when: resolveContextWindow runs
    const harnessOnly = resolveContextWindow('deepseek-v4-flash', {
      env: {},
      harnessWindowTokens: 850_000
    });
    // then: harness-env wins (it is the number the harness itself fires against)
    expect(harnessOnly).toEqual({ tokens: 850_000, source: 'harness-env' });
    // given: a config pin alongside the harness window
    const withConfig = resolveContextWindow('deepseek-v4-flash', {
      env: {},
      harnessWindowTokens: 850_000,
      configWindowTokens: 400_000
    });
    // then: the human pin wins — a pin shadowed by an earlier peaks write is
    //       a setting the user cannot see taking effect
    expect(withConfig).toEqual({ tokens: 400_000, source: 'config' });
    // given: the explicit env pin is present too
    const withEnv = resolveContextWindow('deepseek-v4-flash', {
      env: { [ENV]: '300000' },
      harnessWindowTokens: 850_000,
      configWindowTokens: 400_000
    });
    // then: the existing top-precedence contract is unchanged
    expect(withEnv).toEqual({ tokens: 300_000, source: 'env-override' });
  });

  // E2 (rid 2026-09-13-defects-e). The harness does not take the window on
  // faith: it reduces it with `Math.min(native, override)`, so a pin ABOVE the
  // model's own context size is accepted by peaks-loop and silently capped by
  // the harness. peaks-loop's ratio then divides by a number the harness is not
  // compacting on — the E1 drift from the other direction, and the same class of
  // defect A1 spent a whole slice deleting.
  //
  // peaks-loop CANNOT read the native window (no API, no env var carries it), so
  // the detector is `modelContextWindowTokens` — a name heuristic that is wrong
  // for exactly the proxied models the pin exists for. The warning therefore
  // says what peaks-loop actually knows, and no more.
  describe("Scenario: behavior — E2 a pin above peaks-loop's model estimate", () => {
    it('when the env pin is larger than the model estimate, should warn and name both numbers', () => {
      // given: a proxied id the heuristic cannot see past 200K, pinned to 500K
      const warnings: string[] = [];
      // when: resolveContextWindow runs
      const out = resolveContextWindow('deepseek-v4-flash', {
        env: { [ENV]: '500000' },
        onAboveModelEstimate: (m) => warnings.push(m)
      });
      // then: the pin still WINS — refusing would delete the escape hatch the
      //       pin exists for...
      expect(out).toEqual({ tokens: 500_000, source: 'env-override' });
      // ...but peaks-loop says out loud that it cannot verify the number, that
      //    the harness caps at the model's native size, and both values
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('500000');
      expect(warnings[0]).toContain('200000');
      expect(warnings[0]).toContain(ENV);
      expect(warnings[0]).toContain('cannot');
    });

    it('when the config pin is larger than the model estimate, should warn too', () => {
      // given: the machine-wide twin of the env pin
      const warnings: string[] = [];
      // when: resolveContextWindow runs
      const out = resolveContextWindow('deepseek-v4-flash', {
        configWindowTokens: 400_000,
        onAboveModelEstimate: (m) => warnings.push(m)
      });
      expect(out).toEqual({ tokens: 400_000, source: 'config' });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('context.windowTokens');
      expect(warnings[0]).toContain('400000');
    });

    it('when the pin is AT OR BELOW the model estimate, should stay quiet (control)', () => {
      // given: a pin the harness will honour as-is, and a 1M model pinned to 1M.
      //        Without this case the warnings above would be indistinguishable
      //        from a notice that fires on every pin.
      const warnings: string[] = [];
      const atEstimate = resolveContextWindow('deepseek-v4-flash', {
        configWindowTokens: 200_000,
        onAboveModelEstimate: (m) => warnings.push(m)
      });
      const below = resolveContextWindow('deepseek-v4-flash', {
        configWindowTokens: 150_000,
        onAboveModelEstimate: (m) => warnings.push(m)
      });
      const oneMillionModel = resolveContextWindow('deepseek-v4-flash[1M]', {
        configWindowTokens: 1_000_000,
        onAboveModelEstimate: (m) => warnings.push(m)
      });
      // then: no notice at all — an ordinary pin is not news
      expect(atEstimate).toEqual({ tokens: 200_000, source: 'config' });
      expect(below).toEqual({ tokens: 150_000, source: 'config' });
      expect(oneMillionModel).toEqual({ tokens: 1_000_000, source: 'config' });
      expect(warnings).toEqual([]);
    });
  });

  it('when parseContextWindowOverride runs, should accept only positive integers', () => {
    // given: a spread of candidate override values
    // when: parseContextWindowOverride runs
    // then: only positive finite integers (number or numeric string) pass
    expect(parseContextWindowOverride(1_000_000)).toBe(1_000_000);
    expect(parseContextWindowOverride('1000000')).toBe(1_000_000);
    expect(parseContextWindowOverride(' 1000000 ')).toBe(1_000_000);
    for (const bad of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '',
      '  ',
      'abc',
      null,
      undefined,
      {},
      [],
      true
    ]) {
      expect(parseContextWindowOverride(bad)).toBeNull();
    }
  });
});
