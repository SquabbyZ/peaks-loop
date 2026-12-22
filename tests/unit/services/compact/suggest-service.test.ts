// tests/unit/services/compact/suggest-service.test.ts
//
// Behavior coverage for the strategic-compact service layer: threshold
// resolution, usage-row vs env signal selection, 200k/1m window detection,
// suggestion evaluation and the dry-run recommend/survival composition.
//
// Dimensions covered: behavior, integration (temp usage.jsonl under
// os.tmpdir()), render (dry-run envelope fields), a11y (reason strings).

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_CONTEXT_INTERVAL,
  DEFAULT_CONTEXT_THRESHOLD_200K,
  DEFAULT_CONTEXT_THRESHOLD_1M,
  DEFAULT_TOOL_CALL_THRESHOLD,
  SURVIVAL_TABLE,
  buildRecommendEnvelopePure,
  dryRunCompact,
  suggestCompact
} from '../../../../src/services/compact/suggest-service.js';

declareDimensions('tests/unit/services/compact/suggest-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let projectRoot: string;
let cleanupDirs: string[];

const ENV_KEYS = [
  'COMPACT_CONTEXT_THRESHOLD',
  'COMPACT_CONTEXT_INTERVAL',
  'COMPACT_THRESHOLD',
  'PEAKS_CONTEXT_TOKENS',
  'PEAKS_TOOL_CALLS',
  'PEAKS_MODEL_KIND'
] as const;

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function writeUsage(sessionId: string, content: string): void {
  const path = join(projectRoot, '.peaks', '_runtime', sessionId, 'usage.jsonl');
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function withCleanProcessEnv<T>(run: () => T): T {
  const saved = new Map<string, string | undefined>();
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  try {
    return run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

beforeEach(() => {
  cleanupDirs = [];
  projectRoot = makeDir('peaks-suggest-service-');
});

afterEach(() => {
  for (const dir of cleanupDirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  cleanupDirs = [];
});

describe('behavior — default thresholds and data-unavailable results', () => {
  it('when neither usage nor env provides signals, should report data unavailable with defaults', () => {
    // given: a null session id and an empty environment
    // when: the suggestion runs
    // then: the defaults are surfaced and no suggestion fires
    const result = suggestCompact({ projectRoot, sessionId: null, env: {} });
    expect(result).toMatchObject({
      shouldSuggest: false,
      reason: 'below-threshold',
      ratio: 0,
      windowKind: '200k',
      tokensUsed: 0,
      toolCalls: 0,
      dataUnavailable: true,
      source: 'none',
      thresholds: {
        contextTokens: DEFAULT_CONTEXT_THRESHOLD_200K,
        contextInterval: DEFAULT_CONTEXT_INTERVAL,
        toolCalls: DEFAULT_TOOL_CALL_THRESHOLD
      }
    });
  });

  it('when a usage row has zero tokens and zero tool calls, should report data unavailable from usage-jsonl', () => {
    // given: a usage row with both counters at zero
    // when: the suggestion runs
    // then: the source is usage-jsonl yet dataUnavailable is true
    writeUsage('sess-zero', '{"tokens":0,"toolCalls":0}\n');
    const result = suggestCompact({ projectRoot, sessionId: 'sess-zero', env: {} });
    expect(result.dataUnavailable).toBe(true);
    expect(result.source).toBe('usage-jsonl');
    expect(result.shouldSuggest).toBe(false);
  });

  it('when only env tokens are set, should treat the data as available and source env-vars', () => {
    // given: PEAKS_CONTEXT_TOKENS with no tool calls
    // when: the suggestion runs
    // then: data is available, source is env-vars, and the ratio reflects 200k
    const result = suggestCompact({
      projectRoot,
      sessionId: null,
      env: { PEAKS_CONTEXT_TOKENS: '100' }
    });
    expect(result.dataUnavailable).toBe(false);
    expect(result.source).toBe('env-vars');
    expect(result.tokensUsed).toBe(100);
    expect(result.toolCalls).toBe(0);
    expect(result.ratio).toBeCloseTo(0.0005);
    expect(result.shouldSuggest).toBe(false);
  });

  it('when only env tool calls cross the threshold, should suggest with the tool-call reason', () => {
    // given: PEAKS_TOOL_CALLS at the default threshold and zero tokens
    // when: the suggestion runs
    // then: the secondary signal fires
    const result = suggestCompact({
      projectRoot,
      sessionId: null,
      env: { PEAKS_TOOL_CALLS: '50' }
    });
    expect(result.dataUnavailable).toBe(false);
    expect(result.source).toBe('env-vars');
    expect(result.shouldSuggest).toBe(true);
    expect(result.reason).toBe('tool-calls >= 50 (count=50)');
  });

  it('when env threshold overrides are supplied, should surface them in the thresholds block', () => {
    // given: custom interval and tool-call threshold env values
    // when: the suggestion runs
    // then: the custom values replace the defaults
    const result = suggestCompact({
      projectRoot,
      sessionId: null,
      env: {
        COMPACT_CONTEXT_INTERVAL: '12345',
        COMPACT_THRESHOLD: '10',
        PEAKS_TOOL_CALLS: '12'
      }
    });
    expect(result.thresholds).toEqual({
      contextTokens: DEFAULT_CONTEXT_THRESHOLD_200K,
      contextInterval: 12345,
      toolCalls: 10
    });
    expect(result.shouldSuggest).toBe(true);
    expect(result.reason).toBe('tool-calls >= 10 (count=12)');
  });
});

describe('integration — context threshold and window-kind resolution', () => {
  it('when the explicit context threshold is unset, should ignore the context signal by default', () => {
    // given: 160k tokens on a 200k window and no COMPACT_CONTEXT_THRESHOLD
    // when: the suggestion runs
    // then: the context rule is skipped because the parsed threshold is zero
    writeUsage('sess-ctx-default', '{"tokens":160000,"toolCalls":0}\n');
    const result = suggestCompact({ projectRoot, sessionId: 'sess-ctx-default', env: {} });
    expect(result.windowKind).toBe('200k');
    expect(result.thresholds.contextTokens).toBe(DEFAULT_CONTEXT_THRESHOLD_200K);
    expect(result.ratio).toBeCloseTo(0.8);
    expect(result.shouldSuggest).toBe(false);
    expect(result.reason).toBe('below-threshold');
  });

  it('when an explicit context threshold is set and reached, should suggest with the overshoot', () => {
    // given: tokens 600, an explicit threshold of 500, and tool calls below threshold
    // when: the suggestion runs
    // then: the context rule fires with the over-by amount
    writeUsage('sess-ctx-explicit', '{"tokens":600,"toolCalls":1}\n');
    const result = suggestCompact({
      projectRoot,
      sessionId: 'sess-ctx-explicit',
      env: { COMPACT_CONTEXT_THRESHOLD: '500' }
    });
    expect(result.thresholds.contextTokens).toBe(500);
    expect(result.windowKind).toBe('200k');
    expect(result.shouldSuggest).toBe(true);
    expect(result.reason).toBe('context >= 500 on 200k window (over by 100 tokens)');
  });

  it('when observed tokens exceed the 200k threshold, should switch to the 1m window defaults', () => {
    // given: 170k tokens with no window marker and no explicit threshold
    // when: the suggestion runs
    // then: the observed-token heuristic selects 1m and its 250k default threshold
    writeUsage('sess-heuristic-1m', '{"tokens":170000,"toolCalls":0}\n');
    const result = suggestCompact({ projectRoot, sessionId: 'sess-heuristic-1m', env: {} });
    expect(result.windowKind).toBe('1m');
    expect(result.thresholds.contextTokens).toBe(DEFAULT_CONTEXT_THRESHOLD_1M);
    expect(result.ratio).toBeCloseTo(0.17);
  });

  it('when the env declares a 1m model kind, should use the 1m window and capacity', () => {
    // given: PEAKS_MODEL_KIND=1m with 100 env tokens
    // when: the suggestion runs
    // then: the 1m window and 1M capacity drive the ratio and threshold
    const result = suggestCompact({
      projectRoot,
      sessionId: null,
      env: { PEAKS_MODEL_KIND: '1m', PEAKS_CONTEXT_TOKENS: '100' }
    });
    expect(result.windowKind).toBe('1m');
    expect(result.thresholds.contextTokens).toBe(DEFAULT_CONTEXT_THRESHOLD_1M);
    expect(result.ratio).toBeCloseTo(0.0001);
  });

  it('when the usage row carries a 1m model kind, should detect the 1m window', () => {
    // given: a usage row with modelKind 1m and a small token count
    // when: the suggestion runs
    // then: the row marker selects 1m even below the observed-token heuristic
    writeUsage('sess-row-1m', '{"tokens":100,"toolCalls":0,"modelKind":"1m"}\n');
    const result = suggestCompact({ projectRoot, sessionId: 'sess-row-1m', env: {} });
    expect(result.windowKind).toBe('1m');
    expect(result.thresholds.contextTokens).toBe(DEFAULT_CONTEXT_THRESHOLD_1M);
    expect(result.source).toBe('usage-jsonl');
  });

  it('when the tool-call count reaches the threshold, should prefer the context rule only when it fires', () => {
    // given: tool calls at 50 with tokens below the explicit context threshold
    // when: the suggestion runs
    // then: the tool-call rule fires
    writeUsage('sess-toolcalls', '{"tokens":10,"toolCalls":50}\n');
    const result = suggestCompact({
      projectRoot,
      sessionId: 'sess-toolcalls',
      env: { COMPACT_CONTEXT_THRESHOLD: '1000' }
    });
    expect(result.shouldSuggest).toBe(true);
    expect(result.reason).toBe('tool-calls >= 50 (count=50)');
  });

  it('when no env option is passed, should read the process environment', () => {
    // given: a clean process environment and no explicit env option
    // when: the suggestion runs
    // then: process.env is used and its absence yields source none
    const result = withCleanProcessEnv(() => suggestCompact({ projectRoot, sessionId: null }));
    expect(result.source).toBe('none');
    expect(result.dataUnavailable).toBe(true);
    expect(result.thresholds.toolCalls).toBe(DEFAULT_TOOL_CALL_THRESHOLD);
  });
});

describe('render — dryRunCompact composition', () => {
  it('when no phase pair is given, should return an empty recommend block and skip', () => {
    // given: a dry-run with no from/to phases and no signals
    // when: the dry-run runs
    // then: the recommend block is null-filled, action is skip, survival is the table
    const result = dryRunCompact({ projectRoot, sessionId: null, env: {} });
    expect(result.action).toBe('skip');
    expect(result.recommend).toEqual({
      from: null,
      to: null,
      shouldCompact: false,
      severity: null,
      rationale: null,
      suggestedMessage: null
    });
    expect(result.survival).toEqual({
      persists: SURVIVAL_TABLE.persists,
      lost: SURVIVAL_TABLE.lost
    });
  });

  it('when only one of from or to is given, should still return the empty recommend block', () => {
    // given: a dry-run with only from set
    // when: the dry-run runs
    // then: hasPhase is false and the recommend block stays null-filled
    const result = dryRunCompact({
      projectRoot,
      sessionId: null,
      from: 'research',
      env: {}
    });
    expect(result.recommend.from).toBeNull();
    expect(result.recommend.to).toBeNull();
    expect(result.action).toBe('skip');
  });

  it('when a yes or maybe phase transition is given, should recommend compaction', () => {
    // given: research→planning (yes) and implementation→testing (maybe)
    // when: each dry-run runs with no suggest signals
    // then: recommend.shouldCompact is true and action is compact
    const yes = dryRunCompact({
      projectRoot,
      sessionId: null,
      from: 'research',
      to: 'planning',
      env: {}
    });
    expect(yes.action).toBe('compact');
    expect(yes.recommend).toMatchObject({
      from: 'research',
      to: 'planning',
      shouldCompact: true,
      severity: 'yes',
      rationale: 'Research context is bulky; plan is the distilled output'
    });
    expect(yes.recommend.suggestedMessage).toContain('/compact Focus on planning:');

    const maybe = dryRunCompact({
      projectRoot,
      sessionId: null,
      from: 'implementation',
      to: 'testing',
      env: {}
    });
    expect(maybe.action).toBe('compact');
    expect(maybe.recommend.shouldCompact).toBe(true);
    expect(maybe.recommend.severity).toBe('maybe');
    expect(maybe.recommend.suggestedMessage).toContain('/compact Focus on completing testing');
  });

  it('when a documented no transition is given, should skip and use the no-compact rationale', () => {
    // given: implementation→implementation (documented no row)
    // when: the dry-run runs with no signals
    // then: shouldCompact is false, action is skip, and the no-transition rationale is used
    const result = dryRunCompact({
      projectRoot,
      sessionId: null,
      from: 'implementation',
      to: 'implementation',
      env: {}
    });
    expect(result.action).toBe('skip');
    expect(result.recommend.shouldCompact).toBe(false);
    expect(result.recommend.severity).toBe('no');
    expect(result.recommend.rationale).toContain('Mid-implementation');
    expect(result.recommend.suggestedMessage).toContain(
      '/compact Preserve context for ongoing implementation work'
    );
  });

  it('when a phase pair is not in the tables, should return the unknown-transition rationale', () => {
    // given: testing→research, which is in neither table
    // when: the recommend envelope is built directly
    // then: severity is no and the default rationale is used
    const envelope = buildRecommendEnvelopePure('testing', 'research');
    expect(envelope.shouldCompact).toBe(false);
    expect(envelope.severity).toBe('no');
    expect(envelope.rationale).toBe('No documented transition; preserve context');
    expect(envelope.suggestedMessage).toBe(
      '/compact Preserve context for ongoing testing work; do not abandon in-flight state.'
    );
  });

  it('when only the suggest signal fires, should still choose compact', () => {
    // given: tool calls over threshold with no phase pair
    // when: the dry-run runs
    // then: the composite action is compact while recommend stays false
    const result = dryRunCompact({
      projectRoot,
      sessionId: null,
      env: { PEAKS_TOOL_CALLS: '60' }
    });
    expect(result.suggest.shouldSuggest).toBe(true);
    expect(result.recommend.shouldCompact).toBe(false);
    expect(result.action).toBe('compact');
  });

  it('when both signals fire, should choose compact', () => {
    // given: tool calls over threshold and a research→planning transition
    // when: the dry-run runs
    // then: both envelopes are positive and action is compact
    const result = dryRunCompact({
      projectRoot,
      sessionId: null,
      from: 'research',
      to: 'planning',
      env: { PEAKS_TOOL_CALLS: '60' }
    });
    expect(result.suggest.shouldSuggest).toBe(true);
    expect(result.recommend.shouldCompact).toBe(true);
    expect(result.action).toBe('compact');
  });

  it('when the env option is omitted, should fall back to the process environment', () => {
    // given: a clean process environment with no env option passed
    // when: the dry-run runs
    // then: suggest reads process.env and action is skip
    const result = withCleanProcessEnv(() => dryRunCompact({ projectRoot, sessionId: null }));
    expect(result.suggest.source).toBe('none');
    expect(result.action).toBe('skip');
  });
});
