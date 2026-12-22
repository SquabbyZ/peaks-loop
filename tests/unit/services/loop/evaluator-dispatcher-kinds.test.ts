// tests/unit/services/loop/evaluator-dispatcher-kinds.test.ts
//
// Behavior coverage for the per-kind evaluator dispatchers: argv construction,
// edges to the mocked exec seam, scope-required degraded envelopes, and the
// generic envelope parser for the sketch-grade evaluators.
//
// Dimensions covered: behavior, render (verdict envelope shape), a11y
// (degraded hint/summary prose), integration (the exec boundary is stubbed).
// Omitted: none.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const execPeaksMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../src/services/loop/evaluator-dispatcher-exec.js', () => ({
  execPeaks: execPeaksMock
}));

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  dispatchCanaryWatch,
  dispatchCodeReview,
  dispatchImpactScan,
  dispatchKarpathy,
  dispatchPerfBaseline,
  dispatchSecurityReview,
  dispatchSmokeRun,
  dispatchVerdictAggregate
} from '../../../../src/services/loop/evaluator-dispatcher-kinds.js';
import type { DispatchOptions } from '../../../../src/services/loop/evaluator-dispatcher-types.js';

declareDimensions('tests/unit/services/loop/evaluator-dispatcher-kinds.test.ts', [
  'behavior',
  'render',
  'a11y',
  'integration'
]);

function makeOpts(
  overrides: {
    projectRoot?: string;
    rid?: string;
    scope?: string;
    peaksBin?: string;
  } = {}
): DispatchOptions {
  return {
    projectRoot: overrides.projectRoot ?? '/tmp/proj',
    rid: overrides.rid ?? 'rid-1',
    ...(overrides.scope !== undefined ? { scope: overrides.scope } : {}),
    ...(overrides.peaksBin !== undefined ? { peaksBin: overrides.peaksBin } : {})
  };
}

function mockExec(stdout: string, exitCode = 0): void {
  execPeaksMock.mockReturnValue({ stdout, exitCode });
}

beforeEach(() => {
  execPeaksMock.mockReset();
});

describe('integration — CLI-backed dispatch kinds forward their argv', () => {
  it('when karpathy is dispatched, should forward the code-review argv and parse its envelope', () => {
    // given: a stubbed successful karpathy envelope and an explicit peaks binary
    // when: dispatchKarpathy runs
    // then: the exact argv is forwarded and the parsed verdict has kind karpathy
    mockExec(JSON.stringify({ data: { passed: true, summary: 'k done' } }));
    const envelope = dispatchKarpathy(makeOpts({ peaksBin: '/opt/peaks' }), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['code-review', 'karpathy', '--project', '/tmp/proj', '--rid', 'rid-1', '--json'],
      '/tmp/proj',
      '/opt/peaks'
    );
    expect(envelope).toMatchObject({
      kind: 'karpathy',
      passed: true,
      gateAction: 'pass',
      summary: 'k done',
      violations: [],
      degraded: false
    });
  });

  it('when code review is dispatched, should forward its argv and override the kind', () => {
    // given: a stubbed successful code-review envelope and no peaks binary override
    // when: dispatchCodeReview runs
    // then: the argv is forwarded and the kind is code-review
    mockExec(JSON.stringify({ data: { passed: true } }));
    const envelope = dispatchCodeReview(makeOpts(), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['code-review', 'run', '--project', '/tmp/proj', '--rid', 'rid-1', '--json'],
      '/tmp/proj',
      undefined
    );
    expect(envelope.kind).toBe('code-review');
    expect(envelope.passed).toBe(true);
  });

  it('when a security review is dispatched, should forward its argv and parse the verdict', () => {
    // given: a stubbed security envelope with verdict pass
    // when: dispatchSecurityReview runs
    // then: the kind is security-review with the summary surfaced
    mockExec(JSON.stringify({ data: { verdict: 'pass', summary: 'sec ok' } }));
    const envelope = dispatchSecurityReview(makeOpts(), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['security-audit', 'run', '--project', '/tmp/proj', '--rid', 'rid-1', '--json'],
      '/tmp/proj',
      undefined
    );
    expect(envelope).toMatchObject({
      kind: 'security-review',
      passed: true,
      gateAction: 'pass',
      summary: 'sec ok',
      degraded: false
    });
  });

  it('when a perf baseline is dispatched, should forward its argv and parse the verdict', () => {
    // given: a stubbed perf envelope with verdict pass
    // when: dispatchPerfBaseline runs
    // then: the kind is perf-baseline and passed is true
    mockExec(JSON.stringify({ data: { verdict: 'pass' } }));
    const envelope = dispatchPerfBaseline(makeOpts(), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['perf-audit', 'run', '--project', '/tmp/proj', '--rid', 'rid-1', '--json'],
      '/tmp/proj',
      undefined
    );
    expect(envelope.kind).toBe('perf-baseline');
    expect(envelope.passed).toBe(true);
    expect(envelope.summary).toBe('perf baseline review');
  });

  it('when verdict aggregate is dispatched, should forward the from-rid argv and parse the verdict', () => {
    // given: a stubbed aggregate envelope with verdict pass
    // when: dispatchVerdictAggregate runs
    // then: the from-rid flag is forwarded and the aggregate kind is returned
    mockExec(JSON.stringify({ data: { verdict: 'pass' } }));
    const envelope = dispatchVerdictAggregate(makeOpts(), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['verdict', 'aggregate', '--from-rid', 'rid-1', '--project', '/tmp/proj', '--json'],
      '/tmp/proj',
      undefined
    );
    expect(envelope).toMatchObject({
      kind: 'verdict-aggregate',
      passed: true,
      gateAction: 'pass',
      summary: 'verdict-aggregate: pass',
      degraded: false
    });
  });
});

describe('behavior — scope-required sketch-grade dispatchers degrade without scope', () => {
  it('when impact scan has no scope, should return a degraded warn envelope without executing', () => {
    // given: options without scope and with an empty scope string
    // when: dispatchImpactScan runs for each
    // then: both degrade to a warn envelope with the scope hint and no exec call
    for (const scope of [undefined, '']) {
      const opts = makeOpts(scope === undefined ? {} : { scope });
      const envelope = dispatchImpactScan(opts, Date.now());

      expect(execPeaksMock).not.toHaveBeenCalled();
      expect(envelope.kind).toBe('impact-scan');
      expect(envelope.passed).toBe(false);
      expect(envelope.gateAction).toBe('warn');
      expect(envelope.summary).toBe('impact-scan: missing scope/files');
      expect(envelope.degraded).toBe(true);
      expect(envelope.wallSeconds).toBeGreaterThanOrEqual(0);
      expect(envelope.violations).toEqual([
        {
          severity: 'MED',
          file: '<loop>',
          line: 0,
          hint: 'impact-scan dispatcher requires scope (a comma-separated file list); set the evaluator scope on the workflow yaml'
        }
      ]);
    }
  });

  it('when canary watch has no scope, should return a degraded warn envelope without executing', () => {
    // given: options without scope and with an empty scope string
    // when: dispatchCanaryWatch runs for each
    // then: both degrade to a warn envelope with the canary version hint
    for (const scope of [undefined, '']) {
      const opts = makeOpts(scope === undefined ? {} : { scope });
      const envelope = dispatchCanaryWatch(opts, Date.now());

      expect(execPeaksMock).not.toHaveBeenCalled();
      expect(envelope.kind).toBe('canary-watch');
      expect(envelope.passed).toBe(false);
      expect(envelope.gateAction).toBe('warn');
      expect(envelope.summary).toBe('canary-watch: missing version');
      expect(envelope.degraded).toBe(true);
      expect(envelope.violations[0]?.hint).toContain('canary version label');
    }
  });

  it('when impact scan has a scope, should forward it as the files list', () => {
    // given: a scope and a JSON data envelope carrying a summary string
    // when: dispatchImpactScan runs
    // then: the scope is forwarded after --files and the summary is prefixed
    mockExec(JSON.stringify({ data: { summary: 'done' } }));
    const envelope = dispatchImpactScan(makeOpts({ scope: 'a.ts,b.ts' }), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['impact', 'scan', '--files', 'a.ts,b.ts', '--project', '/tmp/proj', '--json'],
      '/tmp/proj',
      undefined
    );
    expect(envelope).toMatchObject({
      kind: 'impact-scan',
      passed: true,
      gateAction: 'pass',
      summary: 'impact-scan: done',
      degraded: false
    });
  });

  it('when canary watch has a scope, should forward it as the canary version', () => {
    // given: a version scope and a non-string summary in the envelope
    // when: dispatchCanaryWatch runs on a zero exit
    // then: the version flag is forwarded and the fallback ok summary is used
    mockExec(JSON.stringify({ data: { summary: 42 } }));
    const envelope = dispatchCanaryWatch(makeOpts({ scope: '1.2.3' }), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['release', 'canary', '--version', '1.2.3', '--project', '/tmp/proj', '--json'],
      '/tmp/proj',
      undefined
    );
    expect(envelope).toMatchObject({
      kind: 'canary-watch',
      passed: true,
      gateAction: 'pass',
      summary: 'canary-watch: ok',
      degraded: false
    });
  });

  it('when smoke run is dispatched, should forward the smoke argv', () => {
    // given: a JSON envelope with a summary
    // when: dispatchSmokeRun runs
    // then: the smoke run argv is forwarded and the kind is smoke-run
    mockExec(JSON.stringify({ data: { summary: 'dry' } }));
    const envelope = dispatchSmokeRun(makeOpts(), Date.now());

    expect(execPeaksMock).toHaveBeenCalledWith(
      ['smoke', 'run', '--project', '/tmp/proj', '--json'],
      '/tmp/proj',
      undefined
    );
    expect(envelope).toMatchObject({
      kind: 'smoke-run',
      passed: true,
      summary: 'smoke-run: dry',
      degraded: false
    });
  });
});

describe('behavior — the generic envelope parser handles degraded and fallback shapes', () => {
  it('when stdout is not JSON, should degrade using the exit code for pass and warn', () => {
    // given: non-JSON stdout with exit code 0 and exit code 2
    // when: dispatchSmokeRun parses each
    // then: the exit code selects pass or warn while both stay degraded
    mockExec('not json', 0);
    const ok = dispatchSmokeRun(makeOpts(), Date.now());
    expect(ok).toMatchObject({
      kind: 'smoke-run',
      passed: true,
      gateAction: 'pass',
      summary: 'not json',
      violations: [],
      degraded: true
    });

    mockExec('boom', 2);
    const failed = dispatchSmokeRun(makeOpts(), Date.now());
    expect(failed).toMatchObject({
      kind: 'smoke-run',
      passed: false,
      gateAction: 'warn',
      summary: 'boom',
      degraded: true
    });
  });

  it('when degraded stdout is longer than the cap, should truncate the summary', () => {
    // given: non-JSON stdout longer than 200 characters
    // when: dispatchSmokeRun degrades
    // then: the summary keeps only the leading cap
    mockExec('z'.repeat(260), 0);
    const envelope = dispatchSmokeRun(makeOpts(), Date.now());
    expect(envelope.summary).toHaveLength(200);
    expect(envelope.degraded).toBe(true);
  });

  it('when a parsed envelope has a non-string summary on a failing exit, should use the failed fallback', () => {
    // given: valid JSON whose data.summary is a number and a non-zero exit code
    // when: dispatchSmokeRun runs
    // then: summary falls back to the prefix plus failed and gate action is warn
    mockExec(JSON.stringify({ data: { summary: 7 } }), 1);
    const envelope = dispatchSmokeRun(makeOpts(), Date.now());
    expect(envelope).toMatchObject({
      kind: 'smoke-run',
      passed: false,
      gateAction: 'warn',
      summary: 'smoke-run: failed',
      degraded: false
    });
  });

  it('when the envelope has no data wrapper, should read the summary from the top-level object', () => {
    // given: valid JSON with a top-level summary and no data key
    // when: dispatchSmokeRun parses it
    // then: the object itself is treated as the data payload
    mockExec(JSON.stringify({ summary: 'top-level' }), 0);
    const envelope = dispatchSmokeRun(makeOpts(), Date.now());
    expect(envelope).toMatchObject({
      summary: 'smoke-run: top-level',
      degraded: false,
      passed: true
    });
  });

  it('when the envelope data is null or a non-envelope JSON value, should not throw', () => {
    // given: valid JSON where data is null, plus null and primitive JSON documents
    // when: dispatchSmokeRun parses each on exit 0
    // then: each falls back to the ok summary without throwing
    for (const stdout of [JSON.stringify({ data: null }), 'null', '42', 'true', '[]']) {
      mockExec(stdout, 0);
      const envelope = dispatchSmokeRun(makeOpts(), Date.now());
      expect(envelope).toMatchObject({
        kind: 'smoke-run',
        passed: true,
        gateAction: 'pass',
        summary: 'smoke-run: ok',
        degraded: false
      });
    }
  });
});
