// tests/unit/services/quality/gate-flow.test.ts
//
// The real two-stage flow: build then pre-release then gate, and a same-stage
// retry, must both pass without an evidence-file collision.

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { runGate } from '../../../../src/services/quality/quality-gate.js';
import { NOW, decision, prepare, runBuildCheck, runPreRelease } from './gate-fixtures.js';

describe('release gate flow', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-flow-');

  it('when a build check then a pre-release check then the gate run, should pass AC-GATE-1', async () => {
    // given: a frozen scope and a manifest, with both stages run in order
    // when: the gate runs after the two stage records
    // then: each stage has its own evidence file and the gate passes
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runBuildCheck(root, config);
    await runPreRelease(root, config, ['/home']);
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(0);
  });

  it('when the same pre-release stage runs twice, should still pass the gate', async () => {
    // given: two pre-release runs for the same release
    // when: the gate runs
    // then: the second evidence file does not invalidate the first ledger record
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    await runPreRelease(root, config, ['/home']);
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(0);
  });
});
