// tests/unit/services/capability-audit-service/runner.test.ts
//
// Coverage for runAudit: stub-degraded vs live deterministic scoring, verdict
// precedence (degraded > guard fail > independent findings > consistent),
// dimension fallback when no guard results are supplied, finding/diff evidence
// formatting, cross-check inputs and artifact writing under os.tmpdir().
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  runAudit,
  type AuditScorerMode,
  type RunAuditInput
} from '../../../../src/services/capability-audit-service/runner.js';
import {
  P0_JOURNEY_IDS,
  type CapabilityBaselineRow,
  type JourneyId
} from '../../../../src/services/capability-baseline/types.js';
import type {
  GuardContract,
  GuardDiff,
  GuardRunResult
} from '../../../../src/services/capability-guard-runner/types.js';

declareDimensions('tests/unit/services/capability-audit-service/runner.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-capability-audit-'));
  roots.push(root);
  return root;
}

function rowFor(journeyId: JourneyId): CapabilityBaselineRow {
  return {
    journeyId,
    intent: 'intent',
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: [`inv-${journeyId}`],
    forbiddenChanges: [`forbid-${journeyId}`],
    sourceFiles: []
  };
}

const ROWS: ReadonlyArray<CapabilityBaselineRow> = P0_JOURNEY_IDS.map(rowFor);

const CONTRACTS: ReadonlyArray<GuardContract> = ROWS.map((row) => ({
  journeyId: row.journeyId,
  kind: 'workflow-trace',
  source: { baselineRow: row.journeyId, invariant: row.invariants[0]! },
  execute: async () => ({
    journeyId: row.journeyId,
    contract: 'workflow-trace',
    status: 'pass',
    artifactPath: 'a'
  }),
  evidence: { kind: 'workflow-trace', artifact: 'a' }
}));

function guardResult(
  journeyId: JourneyId,
  status: GuardRunResult['status'],
  diff?: GuardDiff
): GuardRunResult {
  const base = {
    journeyId,
    contract: 'workflow-trace' as const,
    status,
    artifactPath: 'a'
  };
  return diff === undefined ? base : { ...base, diff };
}

function summarize(results: ReadonlyArray<GuardRunResult>): RunAuditInput['guardSummary'] {
  return {
    pass: results.filter((r) => r.status === 'pass').length,
    fail: results.filter((r) => r.status === 'fail').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    total: results.length,
    results
  };
}

function passResults(journeys: ReadonlyArray<JourneyId> = P0_JOURNEY_IDS) {
  return journeys.map((journeyId) => guardResult(journeyId, 'pass'));
}

function makeInput(
  root: string,
  sessionId: string,
  overrides: {
    scorerMode?: AuditScorerMode;
    baselineRows?: ReadonlyArray<CapabilityBaselineRow>;
    contracts?: ReadonlyArray<GuardContract>;
    guardSummary?: RunAuditInput['guardSummary'];
    journeyId?: JourneyId;
  } = {}
): RunAuditInput {
  return {
    projectRoot: root,
    sessionId,
    journeyId: overrides.journeyId ?? 'J01',
    scorerMode: overrides.scorerMode ?? 'live',
    baselineRows: overrides.baselineRows ?? ROWS,
    contracts: overrides.contracts ?? CONTRACTS,
    guardSummary: overrides.guardSummary ?? summarize(passResults())
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — live verdict computation and dimensions', () => {
  it('when all P0 guards pass and the checker is clean, should return consistent', async () => {
    // given: the full frozen row set, contracts and all-pass guard results
    // when: runAudit runs in live mode
    // then: the verdict is consistent with full coverage and no findings
    const root = tempRoot();
    const r = await runAudit(makeInput(root, 'sess-clean'));

    expect(r.verdict).toBe('consistent');
    expect(r.degraded).toBe(false);
    expect(r.requiresUserDecision).toBe(false);
    expect(r.findings).toEqual([]);
    expect(r.coverage).toEqual({
      observations: 15,
      observationsExpected: 15,
      invariantsFrozen: 15,
      invariantsArmed: 15,
      forbiddenChangesUnverified: 15
    });
    expect(r.dimensions).toHaveLength(15);
    expect(r.dimensions.every((d) => d.consistencyScore === 1)).toBe(true);
    expect(r.crossCheck).toEqual({ guardVsAudit: 'agree', karpathyVsAudit: 'partial' });

    const first = r.dimensions[0]!;
    expect(first.journeyId).toBe('J01');
    expect(first.evidence).toEqual([
      {
        kind: 'guard-run',
        ref: 'capability-guard-runner:J01',
        summary: 'workflow-trace → pass'
      },
      {
        kind: 'independent-eval',
        ref: 'audit-independent-checker:deterministic',
        summary:
          'independent verdict: consistent; observations 15/15; invariants armed 15/15; findings: none'
      }
    ]);
    expect(r.auditId).toMatch(/^audit-/);
    expect(new Date(r.auditedAt).toISOString()).toBe(r.auditedAt);
  });

  it('when a guard contract fails, should return drifted with fail evidence and score zero', async () => {
    // given: one failing guard with a diff and fourteen passing guards
    // when: runAudit runs in live mode
    // then: the verdict is drifted, the failing dimension scores zero and the diff is summarized
    const root = tempRoot();
    const results = passResults().map((item) =>
      item.journeyId === 'J02'
        ? guardResult('J02', 'fail', { before: 'x', after: 'y', reason: 'regressed' })
        : item
    );
    const r = await runAudit(
      makeInput(root, 'sess-guard-fail', { guardSummary: summarize(results) })
    );

    expect(r.verdict).toBe('drifted');
    expect(r.degraded).toBe(false);
    expect(r.requiresUserDecision).toBe(false);
    expect(r.findings).toEqual([]);
    expect(r.crossCheck).toEqual({ guardVsAudit: 'diverge', karpathyVsAudit: 'partial' });

    const byId = new Map(r.dimensions.map((d) => [d.journeyId, d]));
    expect(byId.get('J01')?.consistencyScore).toBe(1);
    expect(byId.get('J02')?.consistencyScore).toBe(0);
    expect(byId.get('J02')?.evidence[0]?.summary).toBe('workflow-trace → fail | regressed: y');
    expect(byId.get('J01')?.evidence[0]?.summary).toBe('workflow-trace → pass');
  });

  it('when the independent checker finds a missing observation, should return drifted', async () => {
    // given: fourteen passing guard results and a full frozen baseline missing J09
    // when: runAudit runs in live mode
    // then: the checker finding drives drifted with its evidence summary and coverage
    const root = tempRoot();
    const results = passResults().filter((item) => item.journeyId !== 'J09');
    const r = await runAudit(makeInput(root, 'sess-finding', { guardSummary: summarize(results) }));

    expect(r.verdict).toBe('drifted');
    expect(r.degraded).toBe(false);
    expect(r.findings).toEqual([
      expect.objectContaining({ code: 'OBSERVATION_INCOMPLETE', journeyId: 'J09' })
    ]);
    expect(r.coverage?.observations).toBe(14);
    expect(r.coverage?.observationsExpected).toBe(15);
    expect(r.crossCheck).toEqual({ guardVsAudit: 'diverge', karpathyVsAudit: 'partial' });
    expect(r.dimensions).toHaveLength(14);
    expect(r.dimensions[0]?.evidence[1]?.summary).toContain(
      'independent verdict: drifted; observations 14/15; invariants armed 15/15; findings: OBSERVATION_INCOMPLETE(J09)'
    );
  });

  it('when no guard results are supplied, should synthesize a drifted fallback dimension', async () => {
    // given: an empty guard result list and the full frozen baseline
    // when: runAudit runs in live mode for a custom journey id
    // then: one fallback dimension scores zero from the drifted verdict
    const root = tempRoot();
    const r = await runAudit(
      makeInput(root, 'sess-empty-live', {
        guardSummary: summarize([]),
        journeyId: 'J07'
      })
    );

    expect(r.verdict).toBe('drifted');
    expect(r.findings?.every((f) => f.code === 'OBSERVATION_INCOMPLETE')).toBe(true);
    expect(r.findings).toHaveLength(15);
    expect(r.crossCheck).toEqual({ guardVsAudit: 'partial', karpathyVsAudit: 'partial' });
    expect(r.dimensions).toHaveLength(1);
    expect(r.dimensions[0]).toEqual({
      journeyId: 'J07',
      consistencyScore: 0,
      evidence: [
        {
          kind: 'guard-run',
          ref: 'capability-guard-runner:0',
          summary: 'no contract results were supplied'
        },
        {
          kind: 'independent-eval',
          ref: 'audit-independent-checker:deterministic',
          summary:
            'independent verdict: drifted; observations 0/15; invariants armed 15/15; findings: OBSERVATION_INCOMPLETE(J01),OBSERVATION_INCOMPLETE(J02),OBSERVATION_INCOMPLETE(J03),OBSERVATION_INCOMPLETE(J04),OBSERVATION_INCOMPLETE(J05),OBSERVATION_INCOMPLETE(J06),OBSERVATION_INCOMPLETE(J07),OBSERVATION_INCOMPLETE(J08),OBSERVATION_INCOMPLETE(J09),OBSERVATION_INCOMPLETE(J10),OBSERVATION_INCOMPLETE(J11),OBSERVATION_INCOMPLETE(J12),OBSERVATION_INCOMPLETE(J13),OBSERVATION_INCOMPLETE(J14),OBSERVATION_INCOMPLETE(J15)'
        }
      ]
    });
  });
});

describe('behavior — stub-degraded audits', () => {
  it('when the scorer is a stub, should return inconclusive and score each guard status', async () => {
    // given: stub mode with pass, pass+diff, fail+diff, fail-without-diff and skipped results
    // when: runAudit runs
    // then: the verdict is inconclusive, findings/coverage are null and each score maps correctly
    const root = tempRoot();
    const longAfter = 'a'.repeat(5000);
    const results = [
      guardResult('J01', 'pass', { before: 'b', after: 'c', reason: 'ignored-on-pass' }),
      guardResult('J02', 'fail', { before: 'x', after: longAfter, reason: 'reason' }),
      guardResult('J03', 'fail'),
      guardResult('J04', 'skipped'),
      guardResult('J05', 'pass')
    ];
    const r = await runAudit(
      makeInput(root, 'sess-stub', {
        scorerMode: 'stub',
        guardSummary: summarize(results)
      })
    );

    expect(r.verdict).toBe('inconclusive');
    expect(r.degraded).toBe(true);
    expect(r.requiresUserDecision).toBe(true);
    expect(r.findings).toBeNull();
    expect(r.coverage).toBeNull();
    expect(r.crossCheck).toEqual({ guardVsAudit: 'diverge', karpathyVsAudit: 'partial' });
    expect(r.dimensions).toHaveLength(5);

    const byId = new Map(r.dimensions.map((d) => [d.journeyId, d]));
    expect(byId.get('J01')?.consistencyScore).toBe(1);
    expect(byId.get('J01')?.evidence[0]?.summary).toBe('workflow-trace → pass');
    expect(byId.get('J02')?.consistencyScore).toBe(0);
    expect(byId.get('J02')?.evidence[0]?.summary).toMatch(/^workflow-trace → fail \| reason: a+$/);
    expect(byId.get('J02')?.evidence[0]?.summary.length).toBeGreaterThan(4000);
    expect(byId.get('J02')?.evidence[0]?.summary.length).toBeLessThan(4100);
    expect(byId.get('J03')?.consistencyScore).toBe(0);
    expect(byId.get('J03')?.evidence[0]?.summary).toBe('workflow-trace → fail');
    expect(byId.get('J04')?.consistencyScore).toBe(0.5);
    expect(byId.get('J05')?.consistencyScore).toBe(1);

    expect(r.dimensions[0]?.evidence[1]).toEqual({
      kind: 'independent-eval',
      ref: 'audit-independent-checker:stub',
      summary:
        'degraded: stub scorer (no independent context ran); the verdict was not derived from an evaluation'
    });
  });

  it('when the stub supplies no guard results, should synthesize an inconclusive fallback dimension', async () => {
    // given: stub mode with an empty result list
    // when: runAudit runs
    // then: the fallback dimension scores 0.5 and carries the degraded independent summary
    const root = tempRoot();
    const r = await runAudit(
      makeInput(root, 'sess-stub-empty', {
        scorerMode: 'stub',
        guardSummary: summarize([]),
        journeyId: 'J03'
      })
    );

    expect(r.verdict).toBe('inconclusive');
    expect(r.dimensions).toHaveLength(1);
    expect(r.dimensions[0]?.journeyId).toBe('J03');
    expect(r.dimensions[0]?.consistencyScore).toBe(0.5);
    expect(r.dimensions[0]?.evidence[0]).toEqual({
      kind: 'guard-run',
      ref: 'capability-guard-runner:0',
      summary: 'no contract results were supplied'
    });
    expect(r.dimensions[0]?.evidence[1]?.ref).toBe('audit-independent-checker:stub');
  });
});

describe('integration — audit artifact persistence', () => {
  it('when runAudit completes, should write the result as JSON under the session dir', async () => {
    // given: a live audit against a temp project root
    // when: runAudit runs
    // then: the artifact file exists at capability-audit/<auditId>.json and mirrors the result
    const root = tempRoot();
    const r = await runAudit(makeInput(root, 'sess-file'));
    const artifactDir = join(root, '.peaks', '_runtime', 'sess-file', 'capability-audit');
    const artifactPath = join(artifactDir, `${r.auditId}.json`);

    expect(existsSync(artifactPath)).toBe(true);
    expect(JSON.parse(readFileSync(artifactPath, 'utf8'))).toEqual(r);
  });

  it('when the session id is unsafe, should throw the segment guard and create no directory', async () => {
    // given: a traversal session id
    // when: runAudit runs
    // then: getSessionDir refuses before any directory is created
    const root = tempRoot();

    await expect(runAudit(makeInput(root, '../escape'))).rejects.toThrow(
      /Invalid session id: \.\.\/escape/
    );
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });
});

describe('render — audit result envelope shape', () => {
  it('when an audit result is produced, should expose only the documented keys', async () => {
    // given: a stub-mode audit
    // when: runAudit resolves
    // then: the envelope keys match CapabilityAuditResult
    const root = tempRoot();
    const r = await runAudit(makeInput(root, 'sess-shape', { scorerMode: 'stub' }));

    expect(Object.keys(r).sort()).toEqual([
      'auditId',
      'auditedAt',
      'coverage',
      'crossCheck',
      'degraded',
      'dimensions',
      'findings',
      'requiresUserDecision',
      'verdict'
    ]);
  });
});

describe('a11y — structured refusal message', () => {
  it('when an invalid session id is supplied, should explain that a single segment is required', async () => {
    // given: a session id containing a slash
    // when: runAudit rejects
    // then: the error message states the single-path-segment requirement
    const root = tempRoot();

    await expect(runAudit(makeInput(root, 'bad/session'))).rejects.toThrow(
      'Invalid session id: bad/session (must be a single path segment)'
    );
  });
});
