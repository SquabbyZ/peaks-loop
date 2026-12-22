// tests/unit/services/context/main-session-monitor.test.ts
//
// Pure threshold mapping, IDE pathway selection, trigger selection ordering and
// audit-log formatting for the main-session context monitor.
// Dimensions covered: behavior, render, a11y.
// a11y: warnings, refusal errors and the human-readable log line.
// integration omitted: the module is pure; the IDE adapter lookup is an
// in-memory registry read with no filesystem, subprocess or network boundary.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  MAIN_SESSION_THRESHOLD_RATIOS,
  compactPathwayForIde,
  evaluateMainSessionThreshold,
  formatMainSessionTriggerLogLine,
  pickMainSessionTrigger,
  type MainSessionTrigger
} from '../../../../src/services/context/main-session-monitor.js';
import type { IdeKind } from '../../../../src/services/context/ide-detect.js';
import { CONTEXT_CAPACITY_DEFAULT_BYTES } from '../../../../src/services/context/threshold.js';

declareDimensions(
  'tests/unit/services/context/main-session-monitor.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure module: IDE lookup is an in-memory registry read with no IO boundary'
    }
  ]
);

function procEnv(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return values as NodeJS.ProcessEnv;
}

describe('behavior — threshold tier mapping', () => {
  it('when the prompt ratio crosses each tier boundary, should map all five inner tiers to the four main-session tiers', () => {
    // given: a 1000-byte capacity and prompt sizes on each threshold boundary
    // when: evaluateMainSessionThreshold runs for each size
    // then: ok/soft-warn/near-limit/hard-reject/emergency map as documented
    const capacity = 1000;
    const cases: Array<[number, string, string[]]> = [
      [100, 'ok', []],
      [500, 'soft-warn', ['CONTEXT_SOFT_WARN']],
      [750, 'near-limit', ['CONTEXT_NEAR_LIMIT']],
      [800, 'near-limit', ['PROMPT_TOO_LARGE']],
      [900, 'emergency', ['PROMPT_EMERGENCY']]
    ];

    for (const [size, expectedTier, expectedWarnings] of cases) {
      const result = evaluateMainSessionThreshold(size, capacity);
      expect(result.tier).toBe(expectedTier);
      expect(result.warnings).toEqual(expectedWarnings);
      expect(result.bytesUsed).toBe(size);
      expect(result.capacityBytes).toBe(capacity);
      expect(result.ratio).toBeCloseTo(size / capacity);
    }
  });

  it('when no capacity is supplied, should default to the shared 256K proxy capacity', () => {
    // given: a prompt size equal to 60% of the default capacity
    // when: evaluateMainSessionThreshold is called without a capacity argument
    // then: it reports the default capacity and the soft-warn tier
    const result = evaluateMainSessionThreshold(Math.floor(CONTEXT_CAPACITY_DEFAULT_BYTES * 0.6));

    expect(result.capacityBytes).toBe(CONTEXT_CAPACITY_DEFAULT_BYTES);
    expect(result.tier).toBe('soft-warn');
  });

  it('when the prompt size is invalid, should propagate the threshold validation error', () => {
    // given: negative and non-finite prompt sizes
    // when: evaluateMainSessionThreshold runs for each
    // then: the shared threshold guard message is raised
    expect(() => evaluateMainSessionThreshold(-1, 1000)).toThrow(
      'evaluateThresholdTier: promptSize must be ≥ 0 (got -1)'
    );
    expect(() => evaluateMainSessionThreshold(Number.NaN, 1000)).toThrow(
      'evaluateThresholdTier: promptSize must be ≥ 0 (got NaN)'
    );
  });

  it('when the ratio table is read, should expose the four tier ratios in tier order', () => {
    // given: the exported MAIN_SESSION_THRESHOLD_RATIOS table
    // when: it is inspected
    // then: ok is zero and the other three match the documented 50/75/90 thresholds
    expect(MAIN_SESSION_THRESHOLD_RATIOS).toEqual({
      ok: 0,
      'soft-warn': 0.5,
      'near-limit': 0.75,
      emergency: 0.9
    });
  });
});

describe('behavior — compact pathway selection', () => {
  it('when the IDE declares an ide-native compact pathway, should choose ide-native', () => {
    // given: the claude-code adapter declares ide-native compaction
    // when: compactPathwayForIde runs for claude-code
    // then: the ide-native pathway is returned
    expect(compactPathwayForIde('claude-code')).toBe('ide-native');
  });

  it('when the IDE has no registered adapter or no native declaration, should fall back to llm-self-compress', () => {
    // given: trae (registered without a native declaration), opencode (unregistered) and unknown
    // when: compactPathwayForIde runs for each IDE
    // then: every non-native case reports the llm-self-compress fallback
    const ides: IdeKind[] = ['trae', 'opencode', 'unknown'];
    for (const ide of ides) {
      expect(compactPathwayForIde(ide)).toBe('llm-self-compress');
    }
  });
});

describe('behavior — trigger selection precedence', () => {
  it('when the tier is ok, should return no trigger regardless of IDE detection', () => {
    // given: a very small prompt and an env that would detect claude-code
    // when: pickMainSessionTrigger runs without an explicit IDE
    // then: none is returned
    const trigger = pickMainSessionTrigger({
      promptSize: 10,
      capacityBytes: 1000,
      env: procEnv({ CLAUDE_CODE_ENTRYPOINT: 'cli' })
    });

    expect(trigger).toEqual({ kind: 'none' });
  });

  it('when the tier is soft-warn with an in-flight batch, should still return soft-warn before deferral', () => {
    // given: a soft-warn prompt size and an in-flight batch probe
    // when: pickMainSessionTrigger runs
    // then: the soft warning wins over the batch deferral
    const trigger = pickMainSessionTrigger({
      promptSize: 600,
      capacityBytes: 1000,
      ide: 'claude-code',
      inFlightBatch: { hasInFlightBatch: true, sharedChannelEntries: 3 }
    });

    expect(trigger).toEqual({ kind: 'soft-warn', promptSize: 600, ratio: 0.6 });
  });

  it('when a near-limit tier has an in-flight batch, should defer for the in-flight batch', () => {
    // given: a near-limit prompt and hasInFlightBatch true
    // when: pickMainSessionTrigger runs with an explicit IDE
    // then: the in-flight batch deferral is returned before any IDE check
    const trigger = pickMainSessionTrigger({
      promptSize: 780,
      capacityBytes: 1000,
      ide: 'claude-code',
      inFlightBatch: { hasInFlightBatch: true, sharedChannelEntries: 1 }
    });

    expect(trigger).toEqual({ kind: 'defer', reason: 'in-flight-batch' });
  });

  it('when the IDE cannot be detected and the batch is empty, should defer for an unsupported IDE', () => {
    // given: a near-limit prompt, an empty env and a non-blocking batch probe
    // when: pickMainSessionTrigger detects the IDE from env
    // then: unknown detection yields the unsupported-ide deferral
    const trigger = pickMainSessionTrigger({
      promptSize: 780,
      capacityBytes: 1000,
      env: procEnv({}),
      inFlightBatch: { hasInFlightBatch: false, sharedChannelEntries: 0 }
    });

    expect(trigger).toEqual({ kind: 'defer', reason: 'unsupported-ide' });
  });

  it('when the IDE is explicit unknown, should defer as unsupported even without env signals', () => {
    // given: an explicit unknown IDE and no in-flight probe
    // when: pickMainSessionTrigger runs
    // then: the unsupported-ide deferral is returned
    const trigger = pickMainSessionTrigger({
      promptSize: 780,
      capacityBytes: 1000,
      ide: 'unknown'
    });

    expect(trigger).toEqual({ kind: 'defer', reason: 'unsupported-ide' });
  });

  it('when the tier is near-limit with a known IDE, should compact with the declared pathway and near-limit code', () => {
    // given: near-limit claude-code and near-limit trae inputs
    // when: pickMainSessionTrigger runs for each
    // then: claude-code takes ide-native and trae takes llm-self-compress, both with CONTEXT_NEAR_LIMIT
    const claude = pickMainSessionTrigger({
      promptSize: 800,
      capacityBytes: 1000,
      ide: 'claude-code'
    });
    const trae = pickMainSessionTrigger({
      promptSize: 760,
      capacityBytes: 1000,
      ide: 'trae'
    });

    expect(claude).toEqual({
      kind: 'compact',
      ide: 'claude-code',
      path: 'ide-native',
      promptSize: 800,
      ratio: 0.8,
      code: 'CONTEXT_NEAR_LIMIT'
    });
    expect(trae).toEqual({
      kind: 'compact',
      ide: 'trae',
      path: 'llm-self-compress',
      promptSize: 760,
      ratio: 0.76,
      code: 'CONTEXT_NEAR_LIMIT'
    });
  });

  it('when the IDE comes from env detection and the tier is emergency, should compact with PROMPT_EMERGENCY', () => {
    // given: emergency prompt size and CLAUDE_CODE_ENTRYPOINT in the injected env
    // when: pickMainSessionTrigger runs without an explicit IDE
    // then: it detects claude-code and emits the emergency compact code
    const trigger = pickMainSessionTrigger({
      promptSize: 950,
      capacityBytes: 1000,
      env: procEnv({ CLAUDE_CODE_ENTRYPOINT: 'cli' })
    });

    expect(trigger).toEqual({
      kind: 'compact',
      ide: 'claude-code',
      path: 'ide-native',
      promptSize: 950,
      ratio: 0.95,
      code: 'PROMPT_EMERGENCY'
    });
  });

  it('when an opencode IDE is detected and the tier is near-limit, should compact via the fallback pathway', () => {
    // given: an OPENCODE env signal at the near-limit tier
    // when: pickMainSessionTrigger runs
    // then: opencode is not unknown so compaction proceeds through llm-self-compress
    const trigger = pickMainSessionTrigger({
      promptSize: 800,
      capacityBytes: 1000,
      env: procEnv({ OPENCODE: '1' })
    });

    expect(trigger).toEqual({
      kind: 'compact',
      ide: 'opencode',
      path: 'llm-self-compress',
      promptSize: 800,
      ratio: 0.8,
      code: 'CONTEXT_NEAR_LIMIT'
    });
  });

  it('when capacity is omitted, should evaluate against the default capacity', () => {
    // given: an emergency prompt size relative to the default 256K capacity
    // when: pickMainSessionTrigger runs without capacityBytes
    // then: the emergency trigger uses the default capacity ratio
    const size = Math.ceil(CONTEXT_CAPACITY_DEFAULT_BYTES * 0.91);
    const trigger = pickMainSessionTrigger({ promptSize: size, ide: 'claude-code' });

    expect(trigger.kind).toBe('compact');
    if (trigger.kind === 'compact') {
      expect(trigger.code).toBe('PROMPT_EMERGENCY');
      expect(trigger.ratio).toBeCloseTo(size / CONTEXT_CAPACITY_DEFAULT_BYTES);
    }
  });
});

describe('a11y and render — audit log line formatting', () => {
  it('when formatting each trigger kind, should render the documented one-line audit entry', () => {
    // given: one trigger literal for each of the four trigger kinds
    // when: formatMainSessionTriggerLogLine runs for each
    // then: each line matches the documented compact human-readable form
    const compact: MainSessionTrigger = {
      kind: 'compact',
      ide: 'claude-code',
      path: 'ide-native',
      promptSize: 800,
      ratio: 0.75,
      code: 'CONTEXT_NEAR_LIMIT'
    };

    expect(formatMainSessionTriggerLogLine({ kind: 'none' }, 'ctx-1')).toBe(
      'context ctx-1: ok (no trigger)'
    );
    expect(
      formatMainSessionTriggerLogLine({ kind: 'soft-warn', promptSize: 600, ratio: 0.6 }, 'ctx-2')
    ).toBe('context ctx-2: warning 50% threshold (ratio=0.60)');
    expect(
      formatMainSessionTriggerLogLine({ kind: 'defer', reason: 'in-flight-batch' }, 'ctx-3')
    ).toBe('context ctx-3: deferred (in-flight-batch)');
    expect(
      formatMainSessionTriggerLogLine({ kind: 'defer', reason: 'unsupported-ide' }, 'ctx-4')
    ).toBe('context ctx-4: deferred (unsupported-ide)');
    expect(formatMainSessionTriggerLogLine(compact, 'ctx-5')).toBe(
      'context ctx-5: threshold=75% trigger=ide-native ide=claude-code code=CONTEXT_NEAR_LIMIT'
    );
  });
});
