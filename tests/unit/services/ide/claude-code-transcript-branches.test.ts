// tests/unit/services/ide/claude-code-transcript-branches.test.ts
//
// Branch coverage for the Claude Code transcript estimator: jsonl line
// parsing (missing/primitive/corrupt shapes, token-field validation, model
// fallbacks), reverse chunk scanning across the 64 KiB boundary, fault
// handling in the file probe, and every context-window override layer.
//
// Dimensions:
//   - behavior:    ratio/window resolution and line parsing outcomes
//   - integration: real temp transcript files under a mocked homedir plus
//                  mocked fs faults for stat/open/read/close paths
//   - render:      returned estimate shape (ratio, tokens, capacitySource)
//   - a11y:        omitted — no user-visible text; errors are swallowed or
//                  rethrown as typed exceptions asserted in behavior tests

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const __home = vi.hoisted(() => ({ value: '' }));
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, homedir: () => __home.value };
});

const __fsHooks = vi.hoisted(() => ({
  statSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  openSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  readSync: null as unknown as ((...args: unknown[]) => unknown) | null,
  closeSync: null as unknown as ((...args: unknown[]) => unknown) | null
}));
vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  const pass = (name: 'statSync' | 'openSync' | 'readSync' | 'closeSync') => {
    return (...args: unknown[]) => {
      const hook = __fsHooks[name];
      if (hook) return hook(...args);
      return (actual[name] as unknown as (...a: unknown[]) => unknown)(...args);
    };
  };
  return {
    ...actual,
    statSync: pass('statSync'),
    openSync: pass('openSync'),
    readSync: pass('readSync'),
    closeSync: pass('closeSync')
  };
});

import { readClaudeTranscriptEstimate } from '../../../../src/services/ide/adapters/claude-code-transcript.js';

declareDimensions(
  'tests/unit/services/ide/claude-code-transcript-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason:
        'no user-visible text; the estimator returns data or a typed throw asserted in behavior'
    }
  ]
);

let home: string;
const OUTER = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'peaks-transcript-branch-'));
  __home.value = home;
  __fsHooks.statSync = null;
  __fsHooks.openSync = null;
  __fsHooks.readSync = null;
  __fsHooks.closeSync = null;
});

afterEach(() => {
  __home.value = '';
  __fsHooks.statSync = null;
  __fsHooks.openSync = null;
  __fsHooks.readSync = null;
  __fsHooks.closeSync = null;
  rmSync(home, { recursive: true, force: true });
});

function transcriptPath(outer: string): string {
  const dir = join(home, '.claude', 'projects', '-hash-dir');
  mkdirSync(dir, { recursive: true });
  return join(dir, `${outer}.jsonl`);
}

function writeRaw(outer: string, body: string): void {
  writeFileSync(transcriptPath(outer), body, 'utf8');
}

function writeLines(outer: string, lines: string[]): void {
  writeRaw(outer, lines.join('\n') + '\n');
}

function usageLine(model: unknown, usage: Record<string, unknown>, topModel?: unknown): string {
  const message: Record<string, unknown> = { usage };
  if (model !== undefined) message['model'] = model;
  const record: Record<string, unknown> = { type: 'assistant', message };
  if (topModel !== undefined) record['model'] = topModel;
  return JSON.stringify(record);
}

describe('readClaudeTranscriptEstimate — missing and malformed inputs', () => {
  it('when the projects directory is absent, should return null', () => {
    // given: a homedir with no .claude/projects tree
    // when: the estimator runs
    // then: it reports no estimate
    expect(readClaudeTranscriptEstimate(OUTER)).toBeNull();
  });

  it('when the transcript is empty, should return null', () => {
    // given: a zero-byte transcript file for the outer session id
    // when: the estimator runs
    // then: the size===0 guard returns null before opening
    writeRaw(OUTER, '');
    expect(readClaudeTranscriptEstimate(OUTER)).toBeNull();
  });

  it('when every line lacks usable usage or tokens, should return null', () => {
    // given: blank, corrupt, primitive, missing-usage and non-numeric token lines
    // when: the reverse scan parses each line
    // then: no line yields a usage entry and the estimate is null
    writeLines(OUTER, [
      '',
      'not json at all',
      'null',
      '42',
      '{"message":null}',
      '{"message":{"usage":null}}',
      '{"message":{"usage":{"input_tokens":"100","cache_read_input_tokens":-5}}}',
      '{"message":{"usage":{"input_tokens":1e400,"cache_creation_input_tokens":"x"}}}'
    ]);
    expect(readClaudeTranscriptEstimate(OUTER)).toBeNull();
  });

  it('when the newest line is malformed, should fall back to the older usable line', () => {
    // given: a valid usage line followed by an unusable newest line
    // when: the reverse scan runs
    // then: the older line supplies the ratio
    writeLines(OUTER, [
      usageLine('unknown-model', { input_tokens: 50_000 }),
      '{"message":{"usage":{"input_tokens":"nope"}}}'
    ]);
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.contextTokens).toBe(50_000);
    expect(estimate?.ratio).toBeCloseTo(0.25, 5);
  });
});

describe('readClaudeTranscriptEstimate — token and model parsing', () => {
  it('when only cache tokens are numeric, should sum the numeric fields with zero defaults', () => {
    // given: a line with numeric cache read, non-finite input and numeric cache creation
    // when: the estimator parses it
    // then: non-numeric fields contribute zero to the summed token count
    writeLines(OUTER, [
      usageLine('unknown-model', {
        input_tokens: '100',
        cache_read_input_tokens: 1_000,
        cache_creation_input_tokens: 500
      })
    ]);
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.contextTokens).toBe(1_500);
    expect(estimate?.contextWindowTokens).toBe(200_000);
    expect(estimate?.capacitySource).toBe('default');
  });

  it('when message.model is absent, should fall back to top-level model', () => {
    // given: a usage line whose model only sits at the top level
    // when: the estimator resolves the window
    // then: the top-level model drives the 1M heuristic
    writeLines(OUTER, [
      usageLine(undefined, { input_tokens: 10_000 }, 'claude-sonnet-4-5-20250929')
    ]);
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.contextWindowTokens).toBe(1_000_000);
    expect(estimate?.capacitySource).toBe('model-heuristic');
  });

  it('when no model is named anywhere, should fall back to the 200K default', () => {
    // given: a usage line with neither message.model nor top-level model
    // when: the estimator resolves the window
    // then: the empty model yields the default source and 200K window
    writeLines(OUTER, [usageLine(undefined, { input_tokens: 10_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.contextWindowTokens).toBe(200_000);
    expect(estimate?.capacitySource).toBe('default');
  });

  it('when envModel is blank whitespace, should use the transcript model instead', () => {
    // given: a transcript naming a 1M model and a whitespace-only envModel
    // when: the estimator runs
    // then: envModel is ignored and the transcript model wins
    writeLines(OUTER, [usageLine('claude-opus-4-20250101', { input_tokens: 10_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER, '   ');
    expect(estimate?.contextWindowTokens).toBe(1_000_000);
  });

  it('when envModel is provided, should drive the window before the transcript model', () => {
    // given: an unknown transcript model and an envModel carrying the 1M suffix
    // when: the estimator runs
    // then: the envModel window is used
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 10_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER, 'unknown-model[1M]');
    expect(estimate?.contextWindowTokens).toBe(1_000_000);
    expect(estimate?.ratio).toBeCloseTo(0.01, 5);
  });

  it('when tokens exceed the 1M window, should clamp the ratio to 1', () => {
    // given: a transcript usage well above one million tokens
    // when: the estimator computes the ratio
    // then: the ratio is clamped at 1
    writeLines(OUTER, [usageLine('unknown-model[1M]', { input_tokens: 2_000_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.ratio).toBe(1);
    expect(estimate?.contextWindowTokens).toBe(1_000_000);
  });
});

describe('readClaudeTranscriptEstimate — context window overrides', () => {
  it('when an env override is set, should pin the window and skip the 1M rescue', () => {
    // given: 500K observed tokens and PEAKS_CONTEXT_WINDOW_TOKENS=400000
    // when: the estimator runs
    // then: the pinned window wins and is tagged env-override
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 500_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER, undefined, {
      env: { PEAKS_CONTEXT_WINDOW_TOKENS: '400000' }
    });
    expect(estimate?.contextWindowTokens).toBe(400_000);
    expect(estimate?.capacitySource).toBe('env-override');
    expect(estimate?.ratio).toBe(1);
  });

  it('when a config override is set, should pin the window and skip the 1M rescue', () => {
    // given: 500K observed tokens and configWindowTokens=300000
    // when: the estimator runs
    // then: the config window wins and is tagged config
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 500_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER, undefined, {
      configWindowTokens: 300_000
    });
    expect(estimate?.contextWindowTokens).toBe(300_000);
    expect(estimate?.capacitySource).toBe('config');
  });

  it('when a human-set harness window is too small, should not bump it', () => {
    // given: harnessWindowTokens=250000 without peaks-written provenance
    // when: observed tokens exceed that window
    // then: the human pin is preserved
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 500_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER, undefined, {
      harnessWindowTokens: 250_000,
      harnessWindowPeakWritten: false
    });
    expect(estimate?.contextWindowTokens).toBe(250_000);
    expect(estimate?.capacitySource).toBe('harness-env');
    expect(estimate?.ratio).toBe(1);
  });

  it('when a peaks-written harness window is exceeded, should apply the late 1M rescue', () => {
    // given: harnessWindowTokens=250000 with peaks-written provenance true
    // when: observed tokens exceed 250000
    // then: the window bumps to 1M while keeping the harness-env source
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 500_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER, undefined, {
      harnessWindowTokens: 250_000,
      harnessWindowPeakWritten: true
    });
    expect(estimate?.contextWindowTokens).toBe(1_000_000);
    expect(estimate?.capacitySource).toBe('harness-env');
    expect(estimate?.ratio).toBeCloseTo(0.5, 5);
  });

  it('when a peaks-written harness window is not exceeded, should keep the pinned value', () => {
    // given: harnessWindowTokens=250000 peaks-written and only 100K observed tokens
    // when: the estimator runs
    // then: no rescue fires
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 100_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER, undefined, {
      harnessWindowTokens: 250_000,
      harnessWindowPeakWritten: true
    });
    expect(estimate?.contextWindowTokens).toBe(250_000);
    expect(estimate?.capacitySource).toBe('harness-env');
  });

  it('when tokens exceed the default window on an unknown model, should rescue to 1M keeping source', () => {
    // given: 300K observed tokens for an unknown model resolving via default
    // when: the estimator runs without overrides
    // then: the rescue bumps to 1M and keeps the default source tag
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 300_000 })]);
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.contextWindowTokens).toBe(1_000_000);
    expect(estimate?.capacitySource).toBe('default');
  });
});

describe('readClaudeTranscriptEstimate — chunk scan and filesystem faults', () => {
  it('when the latest usage sits beyond one reverse chunk, should keep scanning older chunks', () => {
    // given: a transcript with a usage line followed by more than 64 KiB of noise lines
    // when: the reverse scan reads backward in chunks
    // then: the older usage line is still found and the ratio computed
    const noise = '{"message":{"usage":{}}}';
    const lines = [
      usageLine('unknown-model', { input_tokens: 80_000 }),
      ...Array.from({ length: 2500 }, () => noise)
    ];
    writeLines(OUTER, lines);
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.contextTokens).toBe(80_000);
    expect(estimate?.ratio).toBeCloseTo(0.4, 5);
  });

  it('when statSync throws SyntaxError or ReferenceError, should rethrow the programming bug', () => {
    // given: transcripts present and statSync mocked to throw each bug class
    // when: the estimator probes the transcript
    // then: the error escapes instead of being swallowed as an IO failure
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 10 })]);
    __fsHooks.statSync = () => {
      throw new SyntaxError('parse bug');
    };
    expect(() => readClaudeTranscriptEstimate(OUTER)).toThrow(SyntaxError);
    __fsHooks.statSync = () => {
      throw new ReferenceError('module bug');
    };
    expect(() => readClaudeTranscriptEstimate(OUTER)).toThrow(ReferenceError);
  });

  it('when statSync or openSync throws a generic IO error, should return null', () => {
    // given: transcripts present and statSync or openSync rejecting with Error
    // when: the estimator probes the transcript
    // then: the IO failure is swallowed as no estimate
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 10 })]);
    __fsHooks.statSync = () => {
      throw new Error('cannot stat');
    };
    expect(readClaudeTranscriptEstimate(OUTER)).toBeNull();
    __fsHooks.statSync = null;
    __fsHooks.openSync = () => {
      throw new Error('cannot open');
    };
    expect(readClaudeTranscriptEstimate(OUTER)).toBeNull();
  });

  it('when readSync yields no bytes, should stop the scan and return null', () => {
    // given: a non-empty transcript and a readSync hook returning zero
    // when: the reverse scan reads
    // then: the loop breaks and the empty carry yields null
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 10 })]);
    __fsHooks.readSync = () => 0;
    expect(readClaudeTranscriptEstimate(OUTER)).toBeNull();
  });

  it('when closeSync throws, should still return the parsed estimate', () => {
    // given: a valid transcript and a closeSync hook that throws
    // when: the estimator finishes reading
    // then: the close failure is swallowed and the estimate is returned
    writeLines(OUTER, [usageLine('unknown-model', { input_tokens: 10_000 })]);
    __fsHooks.closeSync = () => {
      throw new Error('close failed');
    };
    const estimate = readClaudeTranscriptEstimate(OUTER);
    expect(estimate?.contextTokens).toBe(10_000);
  });
});
