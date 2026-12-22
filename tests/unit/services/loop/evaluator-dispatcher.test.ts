// tests/unit/services/loop/evaluator-dispatcher.test.ts
//
// Behavior, integration, render and error-message coverage for the evaluator
// dispatcher: routing every known evaluator kind to its sender, the
// exhaustiveness guard for unknown kinds, loading an on-disk audit markdown
// envelope from the session directory, and the re-exported envelope helpers.
// The per-kind senders are mocked at their module boundary; disk loading uses
// a real temp root under os.tmpdir().
//
// Dimensions covered: behavior, integration, render, a11y (exhaustiveness error
// message).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const kindMocks = vi.hoisted(() => ({
  dispatchKarpathy: vi.fn(),
  dispatchCodeReview: vi.fn(),
  dispatchSecurityReview: vi.fn(),
  dispatchPerfBaseline: vi.fn(),
  dispatchVerdictAggregate: vi.fn(),
  dispatchImpactScan: vi.fn(),
  dispatchSmokeRun: vi.fn(),
  dispatchCanaryWatch: vi.fn()
}));

const monotonicMock = vi.hoisted(() => ({
  dispatchMonotonicImprovement: vi.fn()
}));

vi.mock('../../../../src/services/loop/evaluator-dispatcher-kinds.js', () => kindMocks);
vi.mock('../../../../src/services/loop/evaluator-dispatcher-monotonic.js', () => monotonicMock);

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  dispatchEvaluator,
  envelopeAs,
  loadEnvelopeFromDisk,
  parseAuditMarkdownEnvelope
} from '../../../../src/services/loop/evaluator-dispatcher.js';
import type {
  DispatchOptions,
  EvaluatorVerdictEnvelope
} from '../../../../src/services/loop/evaluator-dispatcher-types.js';
import { tryGetSessionDir } from '../../../../src/services/session/getSessionDir.js';
import type { EvaluatorKind } from '../../../../src/services/workflow/workflow-spec.js';

declareDimensions('tests/unit/services/loop/evaluator-dispatcher.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

beforeEach(() => {
  for (const fn of Object.values(kindMocks)) fn.mockReset();
  monotonicMock.dispatchMonotonicImprovement.mockReset();
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-evaluator-dispatch-'));
  roots.push(root);
  return root;
}

function writeFileAt(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function envelopeFor(kind: EvaluatorKind): EvaluatorVerdictEnvelope {
  return {
    kind,
    passed: true,
    gateAction: 'pass',
    violations: [],
    summary: `${kind} ok`,
    wallSeconds: 0,
    degraded: false
  };
}

function makeOptions(): DispatchOptions {
  return { projectRoot: '/virtual/project', rid: 'rid-1' };
}

describe('behavior — routing every evaluator kind to its sender', () => {
  it('when each known evaluator kind is dispatched, should call its sender with the options and a start time', () => {
    // given: each per-kind sender stubbed to return a distinct envelope
    // when: dispatchEvaluator runs once for every union member
    // then: each sender is called with the options and a numeric start time and its envelope is returned
    const options = makeOptions();
    const cases: ReadonlyArray<{
      kind: EvaluatorKind;
      sender: typeof kindMocks.dispatchKarpathy;
      expected: EvaluatorVerdictEnvelope;
    }> = [
      { kind: 'karpathy', sender: kindMocks.dispatchKarpathy, expected: envelopeFor('karpathy') },
      {
        kind: 'code-review',
        sender: kindMocks.dispatchCodeReview,
        expected: envelopeFor('code-review')
      },
      {
        kind: 'security-review',
        sender: kindMocks.dispatchSecurityReview,
        expected: envelopeFor('security-review')
      },
      {
        kind: 'perf-baseline',
        sender: kindMocks.dispatchPerfBaseline,
        expected: envelopeFor('perf-baseline')
      },
      {
        kind: 'verdict-aggregate',
        sender: kindMocks.dispatchVerdictAggregate,
        expected: envelopeFor('verdict-aggregate')
      },
      {
        kind: 'monotonic-improvement',
        sender: monotonicMock.dispatchMonotonicImprovement,
        expected: envelopeFor('monotonic-improvement')
      },
      {
        kind: 'impact-scan',
        sender: kindMocks.dispatchImpactScan,
        expected: envelopeFor('impact-scan')
      },
      { kind: 'smoke-run', sender: kindMocks.dispatchSmokeRun, expected: envelopeFor('smoke-run') },
      {
        kind: 'canary-watch',
        sender: kindMocks.dispatchCanaryWatch,
        expected: envelopeFor('canary-watch')
      }
    ];

    for (const { kind, sender, expected } of cases) {
      sender.mockReturnValue(expected);
      const result = dispatchEvaluator(kind, options);
      expect(sender).toHaveBeenCalledWith(options, expect.any(Number));
      expect(result).toBe(expected);
    }
  });
});

describe('integration — loading an audit envelope from disk', () => {
  it('when a security audit markdown exists, should parse it into a degraded security envelope with findings', () => {
    // given: a session directory containing an audit markdown with verdict, summary and findings
    // when: loadEnvelopeFromDisk reads it as security-review
    // then: the envelope carries the parsed verdict, summary and dimension-tagged violations
    const root = makeRoot();
    const sid = 'sid-dispatch';
    const session = tryGetSessionDir(root, sid);
    if (!session.ok) throw new Error(`expected valid session dir: ${session.reason}`);
    writeFileAt(
      join(session.dir, 'audit/security.md'),
      [
        '# Security audit',
        'verdict: warn',
        '## Summary',
        'Two findings',
        '## Findings',
        '- [HIGH] issue @ src/a.ts:12 — fix a',
        '- LOW: minor in src/b.ts:3'
      ].join('\n')
    );

    const envelope = loadEnvelopeFromDisk(root, sid, 'audit/security.md', 'security-review');

    expect(envelope).toEqual({
      kind: 'security-review',
      passed: false,
      gateAction: 'warn',
      violations: [
        {
          severity: 'HIGH',
          file: 'src/a.ts',
          line: 12,
          hint: 'fix a',
          dimension: 'security-review'
        },
        {
          severity: 'LOW',
          file: 'src/b.ts',
          line: 3,
          hint: 'minor',
          dimension: 'security-review'
        }
      ],
      summary: 'Two findings',
      wallSeconds: 0,
      degraded: true
    });
  });

  it('when a performance audit markdown exists with a pass verdict, should parse it as a perf-baseline envelope', () => {
    // given: a session directory containing a passing perf markdown
    // when: loadEnvelopeFromDisk reads it as perf-baseline
    // then: the envelope has perf-baseline kind and a pass action
    const root = makeRoot();
    const sid = 'sid-perf';
    const session = tryGetSessionDir(root, sid);
    if (!session.ok) throw new Error(`expected valid session dir: ${session.reason}`);
    writeFileAt(join(session.dir, 'audit/perf.md'), 'verdict: pass\n## Summary\nfast\n');

    const envelope = loadEnvelopeFromDisk(root, sid, 'audit/perf.md', 'perf-baseline');

    expect(envelope).toEqual({
      kind: 'perf-baseline',
      passed: true,
      gateAction: 'pass',
      violations: [],
      summary: 'fast',
      wallSeconds: 0,
      degraded: true
    });
  });

  it('when the session id is invalid, should return null without touching disk', () => {
    // given: a temp root and a traversal-like session id
    // when: loadEnvelopeFromDisk runs
    // then: the invalid session directory resolves to null
    const root = makeRoot();

    expect(
      loadEnvelopeFromDisk(root, '../escape', 'audit/security.md', 'security-review')
    ).toBeNull();
  });

  it('when the audit file is missing or has no verdict line, should return null', () => {
    // given: a valid session directory with one missing and one verdict-less markdown file
    // when: loadEnvelopeFromDisk runs for each path
    // then: both return null
    const root = makeRoot();
    const sid = 'sid-empty-audit';
    const session = tryGetSessionDir(root, sid);
    if (!session.ok) throw new Error(`expected valid session dir: ${session.reason}`);
    writeFileAt(join(session.dir, 'audit/novf.md'), '# Audit\n\nNo verdict here.\n');

    expect(loadEnvelopeFromDisk(root, sid, 'audit/missing.md', 'security-review')).toBeNull();
    expect(loadEnvelopeFromDisk(root, sid, 'audit/novf.md', 'perf-baseline')).toBeNull();
  });
});

describe('render — re-exported envelope helpers and parsed shape', () => {
  it('when markdown is parsed through the dispatcher re-export, should return the same degraded envelope shape', () => {
    // given: a minimal markdown document with a pass verdict
    // when: parseAuditMarkdownEnvelope is called through the dispatcher module
    // then: the envelope carries the documented fields
    const envelope = parseAuditMarkdownEnvelope('verdict: pass\n', 'security-review');

    expect(envelope).toEqual({
      kind: 'security-review',
      passed: true,
      gateAction: 'pass',
      violations: [],
      summary: '',
      wallSeconds: 0,
      degraded: true
    });
  });

  it('when envelopeAs overrides the kind, should return a copy with only the kind changed', () => {
    // given: a base envelope and a replacement kind
    // when: envelopeAs runs
    // then: the returned copy carries the new kind and the original remains unchanged
    const base = envelopeFor('karpathy');

    const overridden = envelopeAs(base, 'code-review');

    expect(overridden.kind).toBe('code-review');
    expect(overridden.passed).toBe(true);
    expect(overridden.summary).toBe('karpathy ok');
    expect(base.kind).toBe('karpathy');
  });
});

describe('a11y — unknown evaluator kind error message', () => {
  it('when an unknown evaluator kind is dispatched, should throw the exhaustiveness error naming the kind', () => {
    // given: a string outside the EvaluatorKind union and an undefined value cast to the union
    // when: dispatchEvaluator runs
    // then: the exhaustiveness guard throws with the documented message
    expect(() => dispatchEvaluator('bogus' as EvaluatorKind, makeOptions())).toThrow(
      'dispatchEvaluator: unknown evaluator kind bogus'
    );
    expect(() => dispatchEvaluator(undefined as unknown as EvaluatorKind, makeOptions())).toThrow(
      'dispatchEvaluator: unknown evaluator kind undefined'
    );
  });
});
