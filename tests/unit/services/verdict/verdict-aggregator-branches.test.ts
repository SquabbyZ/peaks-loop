// tests/unit/services/verdict/verdict-aggregator-branches.test.ts
//
// The pure multi-signal verdict aggregator: precedence, CRITICAL/fix reason
// projection, cross-source (file, line, hint) dedup, mut thresholds and QA
// return/blocked signals.
//
// Dimensions covered: render, behavior, a11y.
// Omitted: integration — pure aggregation over already-verified envelopes with
// no filesystem, clock or network access.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  VERDICT_PRECEDENCE,
  aggregateVerdict,
  type AggregatorInput,
  type QaEnvelope,
  type MutEnvelope,
  type KarpathyEnvelope
} from '../../../../src/services/verdict/verdict-aggregator.js';
import type {
  PerfAuditEnvelope,
  SecurityAuditEnvelope
} from '../../../../src/services/audit-independent/index.js';

declareDimensions(
  'tests/unit/services/verdict/verdict-aggregator-branches.test.ts',
  ['render', 'behavior', 'a11y'],
  [{ dim: 'integration', reason: 'pure aggregation over in-memory envelopes; no external IO' }]
);

function security(
  verdict: SecurityAuditEnvelope['verdict'],
  violations: SecurityAuditEnvelope['violations'] = []
): SecurityAuditEnvelope {
  return { verdict, violations, summary: 'security summary' };
}

function perf(
  verdict: PerfAuditEnvelope['verdict'],
  violations: PerfAuditEnvelope['violations'] = []
): PerfAuditEnvelope {
  return { verdict, violations, summary: 'perf summary' };
}

function karpathy(
  gateAction: KarpathyEnvelope['gateAction'],
  violations: KarpathyEnvelope['violations'] = []
): KarpathyEnvelope {
  return { passed: gateAction === 'pass', violations, gateAction };
}

function mut(passed: boolean, violations: MutEnvelope['violations'] = []): MutEnvelope {
  return { passed, killRate: 0.95, weakRate: 0.01, violations };
}

function qa(verdict: QaEnvelope['verdict'], reportPath?: string): QaEnvelope {
  return reportPath === undefined ? { verdict } : { verdict, reportPath };
}

const fix = (
  file: string,
  line: number,
  hint: string,
  severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW' = 'HIGH'
): {
  dimension: string;
  severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
  file: string;
  line: number;
  hint: string;
} => ({
  dimension: 'dim',
  severity,
  file,
  line,
  hint
});

describe('Scenario: render — result shape and precedence table', () => {
  it('when aggregateVerdict receives no envelopes, should return pass with no reasons', () => {
    // given: an empty aggregator input
    // when: aggregateVerdict runs
    // then: the top verdict is pass and the reason list is empty
    expect(aggregateVerdict({})).toEqual({ verdict: 'pass', reasons: [] });
  });

  it('when every envelope reports pass, should expose the documented precedence order', () => {
    // given: five pass-only envelopes and an input with every field present
    // when: aggregateVerdict runs
    // then: no reason is recorded and the exported precedence order is stable
    const input: AggregatorInput = {
      security: security('pass'),
      perf: perf('pass'),
      karpathy: karpathy('pass'),
      mut: mut(true),
      qa: qa('pass')
    };
    const result = aggregateVerdict(input);
    expect(result).toEqual({ verdict: 'pass', reasons: [] });
    expect(VERDICT_PRECEDENCE).toEqual(['pass', 'warn', 'return-to-rd', 'block']);
  });
});

describe('Scenario: behavior — security, perf and karpathy fixes', () => {
  it('when security reports a block with a violation, should emit its full reason', () => {
    // given: a blocking security envelope with one CRITICAL violation
    // when: aggregateVerdict runs
    // then: the verdict is block and the reason carries the fix coordinates
    const result = aggregateVerdict({
      security: security('block', [fix('src/a.ts', 12, 'add guard', 'CRITICAL')])
    });
    expect(result).toEqual({
      verdict: 'block',
      reasons: [
        {
          source: 'security-audit',
          sources: ['security-audit'],
          signal: 'block',
          severity: 'CRITICAL',
          file: 'src/a.ts',
          line: 12,
          hint: 'add guard'
        }
      ]
    });
  });

  it('when security warns with no violations, should elevate warn with no reason', () => {
    // given: a warning security envelope carrying zero violations
    // when: aggregateVerdict runs
    // then: the verdict is warn and no fix reason is fabricated
    expect(aggregateVerdict({ security: security('warn') })).toEqual({
      verdict: 'warn',
      reasons: []
    });
  });

  it('when perf warns or blocks, should attribute reasons to the perf audit', () => {
    // given: warning and blocking perf envelopes with violations
    // when: aggregateVerdict runs on each
    // then: the verdict follows the envelope and reasons carry perf-audit source
    const warned = aggregateVerdict({
      perf: perf('warn', [fix('src/p.ts', 4, 'avoid rerender', 'MED')])
    });
    expect(warned.verdict).toBe('warn');
    expect(warned.reasons[0]).toMatchObject({
      source: 'perf-audit',
      sources: ['perf-audit'],
      signal: 'warn',
      severity: 'MED',
      file: 'src/p.ts',
      line: 4,
      hint: 'avoid rerender'
    });
    const blocked = aggregateVerdict({
      perf: perf('block', [fix('src/p2.ts', 8, 'cache query', 'CRITICAL')])
    });
    expect(blocked.verdict).toBe('block');
    expect(blocked.reasons[0]?.signal).toBe('block');
  });

  it('when karpathy gateAction warns or blocks, should use gateAction as the signal', () => {
    // given: karpathy envelopes with warn and block gate actions
    // when: aggregateVerdict runs on each
    // then: the verdict and reason signal both follow gateAction
    const warned = aggregateVerdict({
      karpathy: karpathy('warn', [
        {
          guideline: 'simplicity-first',
          severity: 'LOW',
          file: 'src/k.ts',
          line: 2,
          hint: 'split helper'
        }
      ])
    });
    expect(warned.verdict).toBe('warn');
    expect(warned.reasons[0]).toMatchObject({
      source: 'karpathy-reviewer',
      sources: ['karpathy-reviewer'],
      signal: 'warn',
      severity: 'LOW',
      file: 'src/k.ts',
      line: 2,
      hint: 'split helper'
    });
    const blocked = aggregateVerdict({
      karpathy: karpathy('block', [
        {
          guideline: 'surgical-changes',
          severity: 'HIGH',
          file: 'src/k2.ts',
          line: 9,
          hint: 'revert unrelated edit'
        }
      ])
    });
    expect(blocked.verdict).toBe('block');
    expect(blocked.reasons[0]?.signal).toBe('block');
  });
});

describe('Scenario: behavior — fix deduplication and source merging', () => {
  it('when two audits flag the same tuple, should merge their sources onto one reason', () => {
    // given: security, perf and karpathy reporting the same file/line/hint
    // when: aggregateVerdict runs
    // then: one reason carries all three sources in deterministic order
    const same = fix('src/shared.ts', 15, 'same fix');
    const result = aggregateVerdict({
      security: security('block', [same]),
      perf: perf('block', [same]),
      karpathy: karpathy('block', [
        {
          guideline: 'simplicity-first',
          severity: 'LOW',
          file: same.file,
          line: same.line,
          hint: same.hint
        }
      ])
    });
    expect(result.verdict).toBe('block');
    expect(result.reasons).toHaveLength(1);
    expect(result.reasons[0]?.source).toBe('security-audit');
    expect(result.reasons[0]?.sources).toEqual([
      'security-audit',
      'perf-audit',
      'karpathy-reviewer'
    ]);
  });

  it('when one audit repeats the same tuple twice, should keep a single source entry', () => {
    // given: a security envelope listing the same file/line/hint twice
    // when: aggregateVerdict runs
    // then: the duplicate is collapsed and sources stays single-valued
    const duplicate = fix('src/a.ts', 3, 'dedupe me');
    const result = aggregateVerdict({ security: security('warn', [duplicate, duplicate]) });
    expect(result.reasons).toHaveLength(1);
    expect(result.reasons[0]?.sources).toEqual(['security-audit']);
  });

  it('when hints differ on the same file and line, should keep separate reasons', () => {
    // given: two violations sharing file and line but not hint
    // when: aggregateVerdict runs
    // then: the dedup key keeps both fixes
    const result = aggregateVerdict({
      security: security('warn', [fix('src/a.ts', 3, 'first'), fix('src/a.ts', 3, 'second')])
    });
    expect(result.reasons.map((reason) => reason.hint)).toEqual(['first', 'second']);
  });
});

describe('Scenario: behavior — peaks-mut and peaks-qa signals', () => {
  it('when mut fails both thresholds, should block with formatted threshold reasons', () => {
    // given: a failed mut envelope with kill-rate and weak-assert violations
    // when: aggregateVerdict runs
    // then: both reasons carry kind, actual, threshold and the formatted hint
    const result = aggregateVerdict({
      mut: mut(false, [
        { kind: 'mutationKillRateMin', actual: 0.5, threshold: 0.89 },
        { kind: 'weakAssertionRateMax', actual: 0.1, threshold: 0.05 }
      ])
    });
    expect(result.verdict).toBe('block');
    expect(result.reasons).toEqual([
      {
        source: 'peaks-mut',
        sources: ['peaks-mut'],
        signal: 'block',
        kind: 'mutationKillRateMin',
        actual: 0.5,
        threshold: 0.89,
        hint: 'kill rate 0.500 < 0.890'
      },
      {
        source: 'peaks-mut',
        sources: ['peaks-mut'],
        signal: 'block',
        kind: 'weakAssertionRateMax',
        actual: 0.1,
        threshold: 0.05,
        hint: 'weak-assert rate 0.100 > 0.050'
      }
    ]);
  });

  it('when mut fails with no violation, should still block without reasons', () => {
    // given: a passed:false mut envelope with an empty violation list
    // when: aggregateVerdict runs
    // then: the verdict is block and no reason is invented
    expect(aggregateVerdict({ mut: mut(false) })).toEqual({ verdict: 'block', reasons: [] });
  });

  it('when QA is blocked or return-to-rd, should include reportPath only when present', () => {
    // given: blocked and return-to-rd QA envelopes with and without a report path
    // when: aggregateVerdict runs on each
    // then: blocked maps to block, return-to-rd stays return-to-rd, and reportPath is optional
    const blockedWithPath = aggregateVerdict({ qa: qa('blocked', 'qa/report.md') });
    expect(blockedWithPath).toEqual({
      verdict: 'block',
      reasons: [
        {
          source: 'peaks-qa',
          sources: ['peaks-qa'],
          signal: 'blocked',
          reportPath: 'qa/report.md'
        }
      ]
    });
    const blockedWithout = aggregateVerdict({ qa: qa('blocked') });
    expect(blockedWithout.verdict).toBe('block');
    expect(blockedWithout.reasons[0]).not.toHaveProperty('reportPath');
    const returnedWithPath = aggregateVerdict({ qa: qa('return-to-rd', 'qa/report2.md') });
    expect(returnedWithPath.verdict).toBe('return-to-rd');
    expect(returnedWithPath.reasons[0]).toMatchObject({
      signal: 'return-to-rd',
      reportPath: 'qa/report2.md'
    });
    const returnedWithout = aggregateVerdict({ qa: qa('return-to-rd') });
    expect(returnedWithout.reasons[0]).not.toHaveProperty('reportPath');
  });
});

describe('Scenario: behavior — top-level precedence between signals', () => {
  it('when warn and return-to-rd combine, should prefer return-to-rd in source order', () => {
    // given: a warning security envelope and a QA return-to-rd verdict
    // when: aggregateVerdict runs
    // then: return-to-rd outranks warn and reasons keep security before QA
    const result = aggregateVerdict({
      security: security('warn', [fix('src/s.ts', 1, 'sec')]),
      qa: qa('return-to-rd')
    });
    expect(result.verdict).toBe('return-to-rd');
    expect(result.reasons.map((reason) => reason.source)).toEqual(['security-audit', 'peaks-qa']);
  });

  it('when a lower bucket arrives after block, should keep block', () => {
    // given: a blocking karpathy envelope, a blocking QA envelope and one combine
    // when: aggregateVerdict runs
    // then: block never downgrades when later signals are also block or lower
    const bothBlocked = aggregateVerdict({
      karpathy: karpathy('block', [
        {
          guideline: 'think-before-coding',
          severity: 'HIGH',
          file: 'src/k.ts',
          line: 1,
          hint: 'explain'
        }
      ]),
      qa: qa('blocked')
    });
    expect(bothBlocked.verdict).toBe('block');
    const blockThenReturn = aggregateVerdict({
      security: security('block', [fix('src/s.ts', 1, 'block')]),
      qa: qa('return-to-rd')
    });
    expect(blockThenReturn.verdict).toBe('block');
    expect(blockThenReturn.reasons[1]?.signal).toBe('return-to-rd');
  });

  it('when all five signals contribute one reason, should keep the deterministic order', () => {
    // given: every envelope non-pass with a distinct fix
    // when: aggregateVerdict runs
    // then: reasons follow security → perf → karpathy → mut → qa
    const result = aggregateVerdict({
      security: security('warn', [fix('s.ts', 1, 's')]),
      perf: perf('warn', [fix('p.ts', 2, 'p')]),
      karpathy: karpathy('warn', [
        { guideline: 'goal-driven-execution', severity: 'MED', file: 'k.ts', line: 3, hint: 'k' }
      ]),
      mut: mut(false, [{ kind: 'mutationKillRateMin', actual: 0.1, threshold: 0.89 }]),
      qa: qa('return-to-rd')
    });
    expect(result.verdict).toBe('block');
    expect(result.reasons.map((reason) => reason.source)).toEqual([
      'security-audit',
      'perf-audit',
      'karpathy-reviewer',
      'peaks-mut',
      'peaks-qa'
    ]);
  });
});

describe('Scenario: a11y — diagnostic hints stay actionable', () => {
  it('when mut and QA produce reasons, should emit readable diagnostic text', () => {
    // given: a failed mut envelope and a blocked QA envelope
    // when: aggregateVerdict runs
    // then: the mut reason explains actual vs threshold and QA names its blocked signal
    const result = aggregateVerdict({
      mut: mut(false, [{ kind: 'weakAssertionRateMax', actual: 0.1234, threshold: 0.05 }]),
      qa: qa('blocked', 'reports/qa.md')
    });
    const mutReason = result.reasons.find((reason) => reason.source === 'peaks-mut');
    const qaReason = result.reasons.find((reason) => reason.source === 'peaks-qa');
    expect(mutReason?.hint).toBe('weak-assert rate 0.123 > 0.050');
    expect(qaReason?.signal).toBe('blocked');
    expect(qaReason?.reportPath).toBe('reports/qa.md');
  });
});
