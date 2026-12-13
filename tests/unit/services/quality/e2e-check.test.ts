// tests/unit/services/quality/e2e-check.test.ts
//
// MVU 6: the intent-driven E2E check — the injected-runner verdict arms:
// replay is model-free or not-run, live needs both consents, and a missing
// tool, empty suites, spawn failure or a partial report is not-run.
// Dimensions: behavior; a11y omitted (CLI test), render/integration omitted
// (e2e-evidence.test.ts).

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  LIVE,
  REPLAY,
  TOOL,
  countedStep,
  fixedRunner,
  healedStep,
  liveStep,
  reportDocument,
  selfStep,
  sequenceRunner,
  serialGroup,
  serialMemberRow,
  testResult
} from '../../_setup/e2e-report.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runE2eCheck } from '~/src/services/quality/quality-e2e.js';
import type { E2eSuiteRunner, E2eToolState } from '~/src/services/quality/quality-e2e-types.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/e2e-check.test.ts',
  ['behavior'],
  [
    { dim: 'a11y', reason: 'the CLI envelope test asserts exit codes and messages' },
    { dim: 'render', reason: 'e2e-evidence.test.ts asserts the evidence document' },
    { dim: 'integration', reason: 'e2e-evidence.test.ts asserts the argv and real runner' }
  ]
);

const NOW = new Date('2026-12-13T06:00:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-e2e-check-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(e2e: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ e2e }, null, 2)}\n`);
  return loadQualityConfig(root());
}

function run(input: {
  e2e: unknown;
  runner: E2eSuiteRunner;
  allowLiveAi?: boolean;
  tool?: E2eToolState;
  configOverride?: QualityConfig;
}): Promise<QualityCheckReport> {
  return runE2eCheck({
    projectRoot: root(),
    config: input.configOverride ?? config(input.e2e),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    runner: input.runner,
    tool: () => input.tool ?? TOOL,
    ...(input.allowLiveAi === undefined ? {} : { allowLiveAi: input.allowLiveAi })
  });
}

describe('(behavior) replay is the default and a deterministic failure fails', () => {
  it('when a replay suite passes with self-finalized steps, should pass with no model', async () => {
    // given: a replay suite whose steps all replayed
    // when: the e2e check runs
    // then: it passes, records clean deterministic evidence and makes no warning
    const { runner, calls } = fixedRunner(
      reportDocument([testResult('adds item', [selfStep('open'), selfStep('click')])])
    );
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.kind).toBe('e2e');
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.measurements?.toolVersion).toBe('e2e@0.26.1');
    expect(report.measurements?.e2e?.suites[0]?.deterministicPassed).toBe(1);
    expect(report.measurements?.e2e?.suites[0]?.supplemental).toBe(false);
    expect(calls()).toBe(1);
  });

  it('when a result is marked failed, should fail the check', async () => {
    // given: a replay result the engine marked failed
    // when: the e2e check runs
    // then: it fails with the deterministic-failure rule
    const { runner } = fixedRunner(
      reportDocument([testResult('adds item', [selfStep('open')], 'failed')])
    );
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_E2E_DETERMINISTIC_FAILED');
  });

  it('when a live suite has no config consent, should be not-run before any spawn', async () => {
    // given: a live suite and no allowLiveAi in the config
    // when: the invocation allows live but the config does not
    // then: the check is not-run and the runner is never called
    const { runner, calls } = fixedRunner(
      reportDocument([testResult('checkout', [liveStep('go')])])
    );
    const report = await run({ e2e: { suites: LIVE }, runner, allowLiveAi: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_LIVE_NOT_ALLOWED');
    expect(calls()).toBe(0);
  });

  it('when a live suite has no invocation consent, should be not-run before any spawn', async () => {
    // given: the config allows live but the invocation does not
    // when: the e2e check runs
    // then: it is not-run and the runner is never called
    const { runner, calls } = fixedRunner(
      reportDocument([testResult('checkout', [liveStep('go')])])
    );
    const report = await run({
      e2e: { suites: LIVE, allowLiveAi: true },
      runner,
      allowLiveAi: false
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_LIVE_NOT_ALLOWED');
    expect(calls()).toBe(0);
  });

  it('when both consents are given, should record the live run as supplemental only', async () => {
    // given: both consents and a live suite that passed on the model
    // when: the e2e check runs
    // then: it is not-run (AI-only cannot gate) and the run is recorded as supplemental
    const { runner } = fixedRunner(reportDocument([testResult('checkout', [liveStep('go')])]));
    const report = await run({
      e2e: { suites: LIVE, allowLiveAi: true },
      runner,
      allowLiveAi: true
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_NO_DETERMINISTIC_EVIDENCE');
    const suite = report.measurements?.e2e?.suites[0];
    expect(suite?.supplemental).toBe(true);
    expect(suite?.healedSteps).toHaveLength(1);
    expect(suite?.modelCalls).toBe(2);
    expect(report.warnings.some((warning) => warning.includes('supplemental'))).toBe(true);
  });

  it('when a replay suite heals a step, should be not-run because replay must be model-free', async () => {
    // given: one clean result and one result with a healed step in a replay suite
    // when: the e2e check runs
    // then: the healed step is recorded but the suite is not-run, never a pass
    const { runner } = fixedRunner(
      reportDocument([
        testResult('clean', [selfStep('a')]),
        testResult('healed', [selfStep('b'), healedStep('c')])
      ])
    );
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_REPLAY_MODEL_CALL');
    const suite = report.measurements?.e2e?.suites[0];
    expect(suite?.supplemental).toBe(true);
    expect(suite?.deterministicPassed).toBe(1);
    expect(suite?.healedSteps[0]?.cacheMode).toBe('agent-concluded');
    expect(suite?.healedSteps[0]?.replayedActions).toBe(1);
    expect(report.warnings.some((warning) => warning.includes('healed'))).toBe(true);
  });

  it('when the only result healed, should be not-run rather than a clean pass', async () => {
    // given: a replay suite whose only test healed
    // when: the e2e check runs
    // then: replay is refused as model-free-only, never a pass
    const { runner } = fixedRunner(reportDocument([testResult('healed', [healedStep('c')])]));
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_REPLAY_MODEL_CALL');
    expect(report.measurements?.e2e?.suites[0]?.healedSteps).toHaveLength(1);
  });

  it('when no suite is configured, should be not-run and never call the runner', async () => {
    // given: an empty e2e suite list
    // when: the e2e check runs
    // then: it is not-run with a named reason
    const { runner, calls } = fixedRunner(reportDocument([]));
    const report = await run({ e2e: { suites: [] }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_NO_SUITES');
    expect(calls()).toBe(0);
  });

  it('when the e2e runner is missing, should be not-run and never call the runner', async () => {
    // given: a missing tool
    // when: the e2e check runs
    // then: it is not-run with the tool-missing reason
    const { runner, calls } = fixedRunner(reportDocument([testResult('a', [selfStep('a')])]));
    const report = await run({
      e2e: { suites: REPLAY },
      runner,
      tool: { ok: false, reason: 'package not installed' }
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_TOOL_MISSING');
    expect(calls()).toBe(0);
  });

  it('when a suite file escapes the project, should refuse it before the runner', async () => {
    // given: a config object whose suite escapes the project
    // when: the e2e check runs
    // then: containment is enforced and the runner is never called
    const base = config({ suites: REPLAY });
    const broken: QualityConfig = {
      ...base,
      e2e: {
        ...base.e2e,
        suites: [{ name: 'escape', file: '../outside.e2e.ts', mode: 'replay', timeoutMs: 1000 }]
      }
    };
    const { runner, calls } = fixedRunner(reportDocument([]));
    const report = await run({ e2e: {}, runner, configOverride: broken });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_PATH_UNSAFE');
    expect(calls()).toBe(0);
  });

  it('when the runner writes no report or throws, should be not-run', async () => {
    // given: a runner that reports no output, then one that throws
    // when: the e2e check runs
    // then: both are not-run, never a pass
    const noReport: E2eSuiteRunner = async () => ({
      exitCode: null,
      report: null,
      reportFound: false,
      error: 'spawn failed'
    });
    const first = await run({ e2e: { suites: REPLAY }, runner: noReport });
    expect(first.status).toBe('not-run');
    expect(first.reasonCode).toBe('QUALITY_E2E_RUN_FAILED');
    const throws: E2eSuiteRunner = async () => {
      throw new Error('cannot spawn');
    };
    const second = await run({ e2e: { suites: REPLAY }, runner: throws });
    expect(second.status).toBe('not-run');
    expect(second.reasonCode).toBe('QUALITY_E2E_RUN_FAILED');
  });

  it('when the report cannot be read, should be not-run', async () => {
    // given: a present but unreadable report
    // when: the e2e check runs
    // then: it is not-run with the unparseable reason
    const runner: E2eSuiteRunner = async () => ({
      exitCode: 0,
      report: { not: 'a report' },
      reportFound: true,
      error: null
    });
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_RESULT_UNPARSEABLE');
  });

  it('when a replay report shows a model call, should be not-run rather than a silent live run', async () => {
    // given: a replay suite whose step metrics report a model call
    // when: the e2e check runs
    // then: replay is refused as model-free-only and the suite is not-run
    const { runner } = fixedRunner(reportDocument([testResult('counted', [countedStep('a')])]));
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_REPLAY_MODEL_CALL');
    expect(report.measurements?.e2e?.suites[0]?.modelCalls).toBe(1);
  });

  it('when a serial group carries model calls, should count them and not pass', async () => {
    // given: a live suite whose serial-group member ran on the model
    // when: the e2e check runs with both consents
    // then: the call is counted and the AI-only result is not-run
    const { runner } = fixedRunner(
      reportDocument([], {
        status: 'passed',
        serialGroups: [serialGroup('serial-checkout', 'passed', [liveStep('go')])]
      })
    );
    const report = await run({
      e2e: { suites: LIVE, allowLiveAi: true },
      runner,
      allowLiveAi: true
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_NO_DETERMINISTIC_EVIDENCE');
    expect(report.measurements?.e2e?.suites[0]?.modelCalls).toBe(2);
  });

  it('when the real report duplicates a serial member as a zero-step row, should not be a clean pass', async () => {
    // given: a live serial suite whose member row is in both serialGroups (steps) and results (empty attempts)
    // when: the e2e check runs with both consents
    // then: the duplicate is not deterministic and the AI-only result is not-run
    const { runner } = fixedRunner(
      reportDocument([serialMemberRow('serial-checkout')], {
        status: 'passed',
        serialGroups: [serialGroup('serial-checkout', 'passed', [liveStep('go')])]
      })
    );
    const report = await run({
      e2e: { suites: LIVE, allowLiveAi: true },
      runner,
      allowLiveAi: true
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_NO_DETERMINISTIC_EVIDENCE');
    const suite = report.measurements?.e2e?.suites[0];
    expect(suite?.deterministicPassed).toBe(0);
    expect(suite?.modelCalls).toBe(2);
    expect(suite?.supplemental).toBe(true);
  });

  it('when a replay report shows usage tokens but no step model call, should be not-run', async () => {
    // given: a replay report whose run.usage reports model tokens
    // when: the e2e check runs
    // then: replay is refused as model-free-only
    const { runner } = fixedRunner(
      reportDocument([testResult('clean', [selfStep('a')])], { usage: { modelTokens: 5 } })
    );
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_REPLAY_MODEL_CALL');
    expect(report.warnings.some((warning) => warning.includes('usage'))).toBe(true);
  });

  it('when the run is interrupted, should be not-run even with no failing test', async () => {
    // given: a report whose run was interrupted
    // when: the e2e check runs
    // then: it is not-run with the run-failed reason
    const { runner } = fixedRunner(reportDocument([], { status: 'interrupted', executed: 0 }));
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_RUN_FAILED');
  });

  it('when a result is flaky, should fail and name the flaky test', async () => {
    // given: a result the engine marked flaky
    // when: the e2e check runs
    // then: it fails rather than passing or ignoring the flake
    const { runner } = fixedRunner(
      reportDocument([testResult('flaky one', [selfStep('a')], 'flaky')])
    );
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.message).toContain('flaky one');
    expect(report.findings?.[0]?.message).toContain('flaky');
  });

  it('when the report is a partial document, should be unparseable', async () => {
    // given: a report with a run object but no schemaVersion, summary or results
    // when: the e2e check runs
    // then: it is not-run as unparseable
    const runner: E2eSuiteRunner = async () => ({
      exitCode: 0,
      report: { run: {} },
      reportFound: true,
      error: null
    });
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_RESULT_UNPARSEABLE');
  });

  it('when every selected test was skipped, should be not-run', async () => {
    // given: a configured suite whose only test skipped
    // when: the e2e check runs
    // then: it is not-run, never a pass
    const { runner } = fixedRunner(
      reportDocument([testResult('skipped one', [], 'skipped')], { executed: 0, skipped: 1 })
    );
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_SUITE_SKIPPED');
  });

  it('when baseUrlEnv is configured but unset, should be not-run before any spawn', async () => {
    // given: a config naming an environment variable that is not set
    // when: the e2e check runs
    // then: it is not-run with the base-url reason and the runner is never called
    const name = 'PEAKS_E2E_BASE_URL_UNSET';
    withEnv(name, undefined);
    const { runner, calls } = fixedRunner(reportDocument([testResult('a', [selfStep('a')])]));
    const report = await run({ e2e: { suites: REPLAY, baseUrlEnv: name }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_BASE_URL_MISSING');
    expect(calls()).toBe(0);
  });

  it('when baseUrlEnv is configured and set, should run the suite', async () => {
    // given: a config naming an environment variable that is set
    // when: the e2e check runs
    // then: it proceeds and the replay suite passes
    const name = 'PEAKS_E2E_BASE_URL_SET';
    withEnv(name, 'http://127.0.0.1:9');
    const { runner } = fixedRunner(reportDocument([testResult('a', [selfStep('a')])]));
    const report = await run({ e2e: { suites: REPLAY, baseUrlEnv: name }, runner });
    expect(report.status).toBe('pass');
  });

  it('when a run aborts with no failing test, should be not-run rather than a silent pass', async () => {
    // given: a report whose run ended in error and whose summary reports no test failure
    // when: the e2e check runs
    // then: it is not-run with the run-failed reason
    const { runner } = fixedRunner(reportDocument([], { status: 'error', failed: 0 }));
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_RUN_FAILED');
    expect(report.warnings.some((warning) => warning.includes('error'))).toBe(true);
  });

  it('when an earlier suite failed, should still report a later suite that aborted', async () => {
    // given: suite one fails and suite two aborts with no failing test
    // when: the e2e check runs
    // then: suite two's abort is named, not masked by suite one's finding
    const suites = [
      { name: 'one', file: 'e2e/one.e2e.ts', mode: 'replay' },
      { name: 'two', file: 'e2e/two.e2e.ts', mode: 'replay' }
    ];
    const { runner } = sequenceRunner([
      reportDocument([testResult('one', [selfStep('a')], 'failed')]),
      reportDocument([], { status: 'error', failed: 0 })
    ]);
    const report = await run({ e2e: { suites }, runner });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_E2E_RUN_FAILED');
    expect(
      report.warnings.some((warning) => warning.includes('two') && warning.includes('error'))
    ).toBe(true);
  });
});
