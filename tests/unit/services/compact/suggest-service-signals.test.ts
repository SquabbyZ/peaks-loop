// tests/unit/services/compact/suggest-service-signals.test.ts
//
// Behavior coverage for the compact-suggest signal collection module:
// usage.jsonl reading, env-var parsing, window-kind detection, signal
// resolution, and the two-signal suggestion rule.
//
// Dimensions covered: behavior (signal resolution, window detection,
// suggestion decisions), integration (real temp usage.jsonl files under
// os.tmpdir()), a11y (reason strings).
// Omitted: render (returns typed signal objects, not rendered output).

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  detectWindowKind,
  evaluateSuggestion,
  parseIntEnv,
  readLatestUsageRow,
  readSignals
} from '../../../../src/services/compact/suggest-service-signals.js';
import { DEFAULT_CONTEXT_THRESHOLD_200K } from '../../../../src/services/compact/suggest-types.js';

declareDimensions(
  'tests/unit/services/compact/suggest-service-signals.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns typed signal objects, not rendered output' }]
);

let projectRoot: string;
let cleanupDirs: string[];

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function sessionUsagePath(sessionId: string): string {
  return join(projectRoot, '.peaks', '_runtime', sessionId, 'usage.jsonl');
}

function writeUsage(sessionId: string, content: string): void {
  const path = sessionUsagePath(sessionId);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

beforeEach(() => {
  cleanupDirs = [];
  projectRoot = makeDir('peaks-suggest-root-');
});

afterEach(() => {
  for (const dir of cleanupDirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  cleanupDirs = [];
});

describe('integration — readLatestUsageRow', () => {
  it('when the session id is not a single path segment, should return null', () => {
    // given: an invalid session id carrying a path separator
    // when: the latest usage row is read
    // then: the unresolvable id is reported as no row
    expect(readLatestUsageRow(projectRoot, 'bad/id')).toBeNull();
    expect(readLatestUsageRow(projectRoot, '..')).toBeNull();
  });

  it('when usage.jsonl does not exist, should return null', () => {
    // given: a valid session id whose runtime directory has no usage file
    // when: the latest usage row is read
    // then: null is returned
    expect(readLatestUsageRow(projectRoot, 'sess-missing')).toBeNull();
  });

  it('when usage.jsonl contains only blank lines, should return null', () => {
    // given: a usage file with two empty lines
    // when: the latest usage row is read
    // then: no non-empty lines remain and null is returned
    writeUsage('sess-blank', '\n\n');
    expect(readLatestUsageRow(projectRoot, 'sess-blank')).toBeNull();
  });

  it('when usage.jsonl contains several CRLF rows, should return the last row', () => {
    // given: two JSON rows separated by CRLF with a trailing newline
    // when: the latest usage row is read
    // then: the final row is parsed and returned
    writeUsage(
      'sess-multi',
      '{"tokens":10,"toolCalls":1}\r\n{"tokens":20,"toolCalls":4,"modelKind":"1m"}\r\n'
    );
    expect(readLatestUsageRow(projectRoot, 'sess-multi')).toEqual({
      tokens: 20,
      toolCalls: 4,
      modelKind: '1m'
    });
  });

  it('when the last line is malformed JSON, should return null instead of throwing', () => {
    // given: a usage file whose final line is not valid JSON
    // when: the latest usage row is read
    // then: the parse failure degrades to null
    writeUsage('sess-bad-json', '{"tokens":5}\n{not-json\n');
    expect(readLatestUsageRow(projectRoot, 'sess-bad-json')).toBeNull();
  });

  it('when usage.jsonl is a directory, should return null instead of throwing', () => {
    // given: a directory occupying the usage.jsonl path
    // when: the latest usage row is read
    // then: the read failure degrades to null
    mkdirSync(sessionUsagePath('sess-dir'), { recursive: true });
    expect(readLatestUsageRow(projectRoot, 'sess-dir')).toBeNull();
  });
});

describe('behavior — parseIntEnv and detectWindowKind', () => {
  it('when the env key is missing, empty, or not a string, should return the fallback', () => {
    // given: environments where the key is absent, empty, or a non-string
    // when: the integer env value is parsed
    // then: every case falls back to the supplied default
    expect(parseIntEnv({}, 'PEAKS_X', 7)).toBe(7);
    expect(parseIntEnv({ PEAKS_X: '' }, 'PEAKS_X', 7)).toBe(7);
    expect(parseIntEnv({ PEAKS_X: 42 as unknown as string }, 'PEAKS_X', 7)).toBe(7);
  });

  it('when the env value is non-numeric, should return the fallback', () => {
    // given: a value that parseInt cannot turn into a number
    // when: the integer env value is parsed
    // then: NaN is rejected and the fallback is returned
    expect(parseIntEnv({ PEAKS_X: 'abc' }, 'PEAKS_X', 7)).toBe(7);
  });

  it('when the env value starts with digits, should return the parsed integer', () => {
    // given: decimal, prefixed, negative, and suffixed values
    // when: the integer env value is parsed
    // then: parseInt semantics are preserved
    expect(parseIntEnv({ PEAKS_X: '12' }, 'PEAKS_X', 7)).toBe(12);
    expect(parseIntEnv({ PEAKS_X: '012' }, 'PEAKS_X', 7)).toBe(12);
    expect(parseIntEnv({ PEAKS_X: '-3' }, 'PEAKS_X', 7)).toBe(-3);
    expect(parseIntEnv({ PEAKS_X: '12.9' }, 'PEAKS_X', 7)).toBe(12);
  });

  it('when the usage row reports a 1m model kind, should detect a 1m window', () => {
    // given: a 1m model kind on the row and tiny observed tokens
    // when: the window kind is detected
    // then: 1m wins over every env or token signal
    expect(detectWindowKind({}, 10, '1m')).toBe('1m');
  });

  it('when the env declares a 1m model kind, should detect a 1m window', () => {
    // given: PEAKS_MODEL_KIND set to 1m and no row kind
    // when: the window kind is detected
    // then: the env marker selects 1m
    expect(detectWindowKind({ PEAKS_MODEL_KIND: '1m' }, 10, undefined)).toBe('1m');
  });

  it('when observed tokens exceed the 200k threshold, should detect a 1m window', () => {
    // given: observed tokens just above the 200k threshold
    // when: the window kind is detected
    // then: the token heuristic selects 1m
    expect(detectWindowKind({}, DEFAULT_CONTEXT_THRESHOLD_200K + 1, '200k')).toBe('1m');
  });

  it('when observed tokens equal the threshold with no 1m marker, should detect a 200k window', () => {
    // given: observed tokens exactly at the threshold and a 200k marker
    // when: the window kind is detected
    // then: the comparison is strictly greater so 200k is returned
    expect(
      detectWindowKind({ PEAKS_MODEL_KIND: '200k' }, DEFAULT_CONTEXT_THRESHOLD_200K, '200k')
    ).toBe('200k');
    expect(detectWindowKind({}, 0, undefined)).toBe('200k');
  });
});

describe('behavior — readSignals', () => {
  it('when a session usage row exists, should return its numeric fields with source usage-jsonl', () => {
    // given: a usage row with tokens, toolCalls, and a modelKind
    // when: signals are read for that session
    // then: all three fields are surfaces from the row
    writeUsage('sess-ok', '{"tokens":1234,"toolCalls":7,"modelKind":"1m"}\n');
    expect(readSignals({ projectRoot, sessionId: 'sess-ok' }, {})).toEqual({
      tokensUsed: 1234,
      toolCalls: 7,
      modelKind: '1m',
      source: 'usage-jsonl'
    });
  });

  it('when the usage row has malformed field types, should coerce them to zero or undefined', () => {
    // given: a row whose tokens is a string, toolCalls is null, and modelKind is a number
    // when: signals are read for that session
    // then: non-finite counts become zero and a non-string model kind is dropped
    writeUsage('sess-typed', '{"tokens":"many","toolCalls":null,"modelKind":5}\n');
    expect(readSignals({ projectRoot, sessionId: 'sess-typed' }, {})).toEqual({
      tokensUsed: 0,
      toolCalls: 0,
      modelKind: undefined,
      source: 'usage-jsonl'
    });
  });

  it('when no usage row is available, should fall back to env vars', () => {
    // given: a session with no usage file and env tokens and tool calls
    // when: signals are read
    // then: the env values are returned with source env-vars
    expect(
      readSignals(
        { projectRoot, sessionId: 'no-row' },
        { PEAKS_CONTEXT_TOKENS: '900', PEAKS_TOOL_CALLS: '12' }
      )
    ).toEqual({
      tokensUsed: 900,
      toolCalls: 12,
      modelKind: undefined,
      source: 'env-vars'
    });
  });

  it('when only env tokens are valid, should return tokens with zero tool calls', () => {
    // given: a null session id, valid env tokens, and a negative env call count
    // when: signals are read
    // then: the negative call count is rejected and the source is env-vars
    expect(
      readSignals(
        { projectRoot, sessionId: null },
        { PEAKS_CONTEXT_TOKENS: '450', PEAKS_TOOL_CALLS: '-2' }
      )
    ).toEqual({
      tokensUsed: 450,
      toolCalls: 0,
      modelKind: undefined,
      source: 'env-vars'
    });
  });

  it('when only env tool calls are valid, should return calls with zero tokens', () => {
    // given: a null session id with only PEAKS_TOOL_CALLS set
    // when: signals are read
    // then: tool calls are reported and the source is env-vars
    expect(readSignals({ projectRoot, sessionId: null }, { PEAKS_TOOL_CALLS: '8' })).toEqual({
      tokensUsed: 0,
      toolCalls: 8,
      modelKind: undefined,
      source: 'env-vars'
    });
  });

  it('when env values are absent or invalid, should report source none with zero counts', () => {
    // given: no session and env vars that are empty or non-numeric
    // when: signals are read
    // then: defaults are returned with source none
    expect(
      readSignals(
        { projectRoot, sessionId: null },
        { PEAKS_CONTEXT_TOKENS: 'abc', PEAKS_TOOL_CALLS: '' }
      )
    ).toEqual({
      tokensUsed: 0,
      toolCalls: 0,
      modelKind: undefined,
      source: 'none'
    });
    expect(readSignals({ projectRoot, sessionId: null }, {})).toEqual({
      tokensUsed: 0,
      toolCalls: 0,
      modelKind: undefined,
      source: 'none'
    });
  });
});

describe('behavior — evaluateSuggestion', () => {
  it('when data is unavailable, should not suggest even if counts are above thresholds', () => {
    // given: dataUnavailable true with large tokens and tool calls
    // when: the suggestion rule is evaluated
    // then: it returns below-threshold
    expect(
      evaluateSuggestion({
        dataUnavailable: true,
        contextThreshold: 0,
        tokensUsed: 999_999,
        effectiveContextThreshold: 160_000,
        windowKind: '200k',
        toolCalls: 999,
        toolCallThreshold: 50
      })
    ).toEqual({ shouldSuggest: false, reason: 'below-threshold' });
  });

  it('when tokens equal the effective context threshold, should suggest with over-by zero', () => {
    // given: a nonzero explicit threshold and tokens equal to the effective threshold
    // when: the suggestion rule is evaluated
    // then: the suggestion fires and reports an over-by of zero
    expect(
      evaluateSuggestion({
        dataUnavailable: false,
        contextThreshold: 1000,
        tokensUsed: 1000,
        effectiveContextThreshold: 1000,
        windowKind: '200k',
        toolCalls: 0,
        toolCallThreshold: 50
      })
    ).toEqual({
      shouldSuggest: true,
      reason: 'context >= 1000 on 200k window (over by 0 tokens)'
    });
  });

  it('when tokens exceed the effective context threshold, should report the over-by amount', () => {
    // given: tokens 500 above the effective threshold on a 1m window
    // when: the suggestion rule is evaluated
    // then: the reason names the window and the overshoot
    expect(
      evaluateSuggestion({
        dataUnavailable: false,
        contextThreshold: 2000,
        tokensUsed: 2500,
        effectiveContextThreshold: 2000,
        windowKind: '1m',
        toolCalls: 0,
        toolCallThreshold: 50
      })
    ).toEqual({
      shouldSuggest: true,
      reason: 'context >= 2000 on 1m window (over by 500 tokens)'
    });
  });

  it('when the context threshold is zero, should skip the context rule and check tool calls', () => {
    // given: contextThreshold zero with high tokens but tool calls below threshold
    // when: the suggestion rule is evaluated
    // then: the context signal is ignored and no suggestion fires
    expect(
      evaluateSuggestion({
        dataUnavailable: false,
        contextThreshold: 0,
        tokensUsed: 999_999,
        effectiveContextThreshold: 160_000,
        windowKind: '200k',
        toolCalls: 10,
        toolCallThreshold: 50
      })
    ).toEqual({ shouldSuggest: false, reason: 'below-threshold' });
  });

  it('when tool calls reach the threshold, should suggest with the call-count reason', () => {
    // given: tokens below threshold and tool calls equal to the threshold
    // when: the suggestion rule is evaluated
    // then: the tool-call signal fires
    expect(
      evaluateSuggestion({
        dataUnavailable: false,
        contextThreshold: 0,
        tokensUsed: 10,
        effectiveContextThreshold: 160_000,
        windowKind: '200k',
        toolCalls: 50,
        toolCallThreshold: 50
      })
    ).toEqual({
      shouldSuggest: true,
      reason: 'tool-calls >= 50 (count=50)'
    });
  });

  it('when both signals are below threshold, should return below-threshold', () => {
    // given: tokens and tool calls both under their thresholds
    // when: the suggestion rule is evaluated
    // then: no suggestion is emitted
    expect(
      evaluateSuggestion({
        dataUnavailable: false,
        contextThreshold: 1000,
        tokensUsed: 999,
        effectiveContextThreshold: 1000,
        windowKind: '200k',
        toolCalls: 49,
        toolCallThreshold: 50
      })
    ).toEqual({ shouldSuggest: false, reason: 'below-threshold' });
  });
});
