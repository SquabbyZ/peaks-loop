// tests/unit/services/slice/slice-check-service-branches.test.ts
//
// Branch coverage for sliceCheck orchestration: rid resolution errors, the
// unit-test skip/override/full/changed modes, next-action construction for
// ready and blocked boundaries, and the result envelope shape.
//
// The six stage implementations are replaced with controllable fakes so the
// orchestration branches are exercised deterministically without spawning tsc
// or vitest. The `.peaks/` guard runs against a real temporary directory.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type {
  SliceCheckStage,
  SliceCheckStageStatus
} from '../../../../src/services/slice/slice-check-types.js';

const stageMocks = vi.hoisted(() => ({
  runTypecheck: vi.fn(),
  runUnitTests: vi.fn(),
  runReviewFanout: vi.fn(),
  runGateVerifyPipeline: vi.fn(),
  runMockPlacement: vi.fn(),
  runAuditRegression: vi.fn()
}));

vi.mock('../../../../src/services/slice/slice-check-typecheck.js', () => ({
  runTypecheck: stageMocks.runTypecheck,
  TYPECHECK_PREEXISTING_BASELINE: 142
}));
vi.mock('../../../../src/services/slice/slice-check-tests.js', () => ({
  runUnitTests: stageMocks.runUnitTests
}));
vi.mock('../../../../src/services/slice/slice-check-reviews.js', () => ({
  runReviewFanout: stageMocks.runReviewFanout
}));
vi.mock('../../../../src/services/slice/slice-check-gates.js', () => ({
  runGateVerifyPipeline: stageMocks.runGateVerifyPipeline,
  runMockPlacement: stageMocks.runMockPlacement,
  runAuditRegression: stageMocks.runAuditRegression
}));

import { sliceCheck } from '../../../../src/services/slice/slice-check-service.js';

declareDimensions('tests/unit/services/slice/slice-check-service-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-service-'));
  roots.push(root);
  return root;
}

function projectWithPeaks(): string {
  const root = tempRoot();
  mkdirSync(join(root, '.peaks'), { recursive: true });
  return root;
}

function makeStage(
  name: SliceCheckStage['name'],
  status: SliceCheckStageStatus = 'pass',
  detail = 'ok',
  data?: Record<string, unknown>
): SliceCheckStage {
  return {
    name,
    description: `${name} description`,
    status,
    durationMs: 1,
    detail,
    ...(data === undefined ? {} : { data })
  };
}

const UNIT_PASS = makeStage('unit-tests', 'pass', 'All tests passed in 1ms.', {
  tests: 5,
  passed: 5,
  failed: 0,
  skipped: 0
});

function resetStageDefaults(): void {
  stageMocks.runTypecheck.mockReset();
  stageMocks.runUnitTests.mockReset();
  stageMocks.runReviewFanout.mockReset();
  stageMocks.runGateVerifyPipeline.mockReset();
  stageMocks.runMockPlacement.mockReset();
  stageMocks.runAuditRegression.mockReset();
  stageMocks.runTypecheck.mockResolvedValue(makeStage('typecheck'));
  stageMocks.runUnitTests.mockResolvedValue(UNIT_PASS);
  stageMocks.runReviewFanout.mockResolvedValue(makeStage('review-fanout'));
  stageMocks.runGateVerifyPipeline.mockResolvedValue(makeStage('gate-verify-pipeline'));
  stageMocks.runMockPlacement.mockResolvedValue(makeStage('mock-placement'));
  stageMocks.runAuditRegression.mockResolvedValue(makeStage('audit-regression'));
}

beforeEach(() => {
  resetStageDefaults();
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — rid resolution rejects before any stage runs', () => {
  it('when .peaks is missing, should reject with the workspace-init message', async () => {
    // given: a temp project without a .peaks directory
    // when: slice check is invoked
    // then: it rejects before running any stage
    const root = tempRoot();
    await expect(
      sliceCheck({ projectRoot: root, rid: 'rid-ok', refreshFanout: false, skipTests: true })
    ).rejects.toThrow(/\.peaks\/ not found at .*Run peaks workspace init first/);
    expect(stageMocks.runTypecheck).not.toHaveBeenCalled();
  });

  it('when .peaks is a file rather than a directory, should reject as not found', async () => {
    // given: a regular file at the .peaks path
    // when: slice check is invoked
    // then: the directory guard rejects
    const root = tempRoot();
    writeFileSync(join(root, '.peaks'), 'not a directory', 'utf8');
    await expect(
      sliceCheck({ projectRoot: root, rid: 'rid-ok', refreshFanout: false, skipTests: true })
    ).rejects.toThrow(/\.peaks\/ not found/);
  });

  it('when rid is omitted, should reject naming the --rid flag', async () => {
    // given: a project with a valid .peaks directory
    // when: slice check is invoked without a rid
    // then: the error tells the caller to pass --rid
    const root = projectWithPeaks();
    await expect(
      sliceCheck({ projectRoot: root, refreshFanout: false, skipTests: true })
    ).rejects.toThrow(/No --rid supplied/);
  });

  it('when rid is not a valid request id, should reject before probing paths', async () => {
    // given: malformed request ids with traversal, spaces, and a leading dash
    // when: slice check is invoked with each
    // then: each is refused with the request-id shape message
    const root = projectWithPeaks();
    const badRids = ['../escape', 'bad rid', '-leading'];
    const messages = await Promise.all(
      badRids.map((rid) =>
        sliceCheck({ projectRoot: root, rid, refreshFanout: false, skipTests: true }).then(
          () => 'resolved',
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
      )
    );
    for (const [index, message] of messages.entries()) {
      expect(message).toContain(`Invalid request id: ${badRids[index]}`);
    }
  });
});

describe('integration — stage wiring and directory boundary', () => {
  it('when all stages succeed, should call each stage with the expected arguments', async () => {
    // given: a real .peaks directory and refreshFanout enabled
    // when: slice check runs for a valid rid with refreshFanout true
    // then: every stage receives its project root and rid/refresh flag
    const root = projectWithPeaks();
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-wiring',
      refreshFanout: true,
      skipTests: false
    });
    expect(stageMocks.runTypecheck).toHaveBeenCalledWith(root);
    expect(stageMocks.runUnitTests).toHaveBeenCalledWith(root, false);
    expect(stageMocks.runReviewFanout).toHaveBeenCalledWith(root, 'rid-wiring', true);
    expect(stageMocks.runGateVerifyPipeline).toHaveBeenCalledWith(root, 'rid-wiring', 'rid-wiring');
    expect(stageMocks.runMockPlacement).toHaveBeenCalledWith(root);
    expect(stageMocks.runAuditRegression).toHaveBeenCalledWith(root);
    expect(result.boundaryReady).toBe(true);
  });

  it('when runTests is true, should pass full-suite mode to the unit-test stage', async () => {
    // given: a real .peaks directory and runTests true
    // when: slice check runs
    // then: runUnitTests is asked for the full suite and the mode is full
    const root = projectWithPeaks();
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-full',
      refreshFanout: false,
      skipTests: false,
      runTests: true
    });
    expect(stageMocks.runUnitTests).toHaveBeenCalledWith(root, true);
    expect(result.unitTestsRunMode).toBe('full');
  });
});

describe('behavior — unit-test skip, override, and failure branches', () => {
  it('when skipTests is true, should skip the unit-test stage and never call vitest', async () => {
    // given: a project with skipTests true even though runTests is also true
    // when: slice check runs
    // then: no unit-test run happens and the stage reports skipped
    const root = projectWithPeaks();
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-skip',
      refreshFanout: false,
      skipTests: true,
      runTests: true
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(stageMocks.runUnitTests).not.toHaveBeenCalled();
    expect(stage?.status).toBe('skipped');
    expect(stage?.description).toBe('vitest run (skipped per --skip-tests)');
    expect(stage?.durationMs).toBe(0);
    expect(stage?.data).toBeUndefined();
    expect(result.unitTestsRunMode).toBe('skipped');
  });

  it('when failing tests are allowed in changed mode, should downgrade to skipped overridden', async () => {
    // given: the unit-test stage fails with three failures in changed mode
    // when: allowPreExistingFailures is set
    // then: the stage is skipped, overridden, and preserves the failure counts
    const root = projectWithPeaks();
    stageMocks.runUnitTests.mockResolvedValue(
      makeStage('unit-tests', 'fail', '3 failed', {
        tests: 5,
        passed: 2,
        failed: 3,
        skipped: 0
      })
    );
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-override',
      refreshFanout: false,
      skipTests: false,
      allowPreExistingFailures: true
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(stage?.status).toBe('skipped');
    expect(stage?.description).toContain('vitest run --changed');
    expect(stage?.description).toContain('overridden via --allow-pre-existing-failures');
    expect(stage?.detail).toContain('pre-existing failures: 3 failing test(s)');
    expect(stage?.data).toEqual({
      tests: 5,
      passed: 2,
      failed: 3,
      skipped: 0,
      overriddenFrom: 'fail',
      failureCount: 3
    });
    expect(result.unitTestsRunMode).toBe('overridden');
    expect(result.boundaryReady).toBe(true);
  });

  it('when failing tests are allowed in full mode, should omit --changed from the description', async () => {
    // given: the unit-test stage fails with no structured data in full mode
    // when: allowPreExistingFailures is set with runTests true
    // then: the description drops --changed and failureCount defaults to zero
    const root = projectWithPeaks();
    stageMocks.runUnitTests.mockResolvedValue(makeStage('unit-tests', 'fail', 'failed'));
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-override-full',
      refreshFanout: false,
      skipTests: false,
      runTests: true,
      allowPreExistingFailures: true
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(stage?.description).toContain('vitest run');
    expect(stage?.description).not.toContain('--changed');
    expect(stage?.description).toContain('overridden via --allow-pre-existing-failures');
    expect(stage?.detail).toContain('pre-existing failures: 0 failing test(s)');
    expect(stage?.data).toEqual({ overriddenFrom: 'fail', failureCount: 0 });
    expect(result.unitTestsRunMode).toBe('overridden');
  });

  it('when failing tests are allowed but the stage passes, should keep the pass stage', async () => {
    // given: a passing unit-test stage and allowPreExistingFailures true
    // when: slice check runs in changed mode
    // then: the stage is not downgraded and the mode stays changed
    const root = projectWithPeaks();
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-pass-allowed',
      refreshFanout: false,
      skipTests: false,
      allowPreExistingFailures: true
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(stage?.status).toBe('pass');
    expect(result.unitTestsRunMode).toBe('changed');
  });

  it('when failing tests are not allowed, should keep the unit-test stage failed', async () => {
    // given: a failed unit-test stage without the override flag
    // when: slice check runs
    // then: the failure stands and the boundary is not ready
    const root = projectWithPeaks();
    stageMocks.runUnitTests.mockResolvedValue(makeStage('unit-tests', 'fail', '3 failed'));
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-fail',
      refreshFanout: false,
      skipTests: false
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(stage?.status).toBe('fail');
    expect(result.unitTestsRunMode).toBe('changed');
    expect(result.boundaryReady).toBe(false);
  });
});

describe('behavior — next actions for ready and blocked boundaries', () => {
  it('when every stage passes or is skipped, should suggest both handoff transitions', async () => {
    // given: all stages passing and the unit-test stage skipped
    // when: slice check runs
    // then: the two transition commands are the next actions
    const root = projectWithPeaks();
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-ready',
      refreshFanout: false,
      skipTests: true
    });
    expect(result.boundaryReady).toBe(true);
    expect(result.nextActions).toEqual([
      'peaks request transition rid-ready --role rd --state qa-handoff --confirm --project <path>',
      'peaks request transition rid-ready --role qa --state verdict-issued --confirm --project <path>'
    ]);
  });

  it('when several stages fail, should list one first-line fix action per failing stage', async () => {
    // given: two failing stages with multi-line details and three passing ones
    // when: slice check runs
    // then: each failing stage yields exactly one action using its first detail line
    const root = projectWithPeaks();
    stageMocks.runTypecheck.mockResolvedValue(
      makeStage('typecheck', 'fail', 'tsc exited 2\nsecond line')
    );
    stageMocks.runUnitTests.mockResolvedValue(makeStage('unit-tests', 'fail', '3 failed\nmore'));
    stageMocks.runAuditRegression.mockResolvedValue(
      makeStage('audit-regression', 'fail', 'catalog too small\nsecond')
    );
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-blocked',
      refreshFanout: false,
      skipTests: false
    });
    expect(result.boundaryReady).toBe(false);
    expect(result.nextActions).toEqual([
      'Fix typecheck: tsc exited 2',
      'Fix unit-tests: 3 failed',
      'Fix audit-regression: catalog too small'
    ]);
  });
});

describe('render — result envelope shape and stage ordering', () => {
  it('when slice check completes, should return all six stages in order with the envelope keys', async () => {
    // given: a valid project with all mocked stages passing
    // when: slice check runs
    // then: the envelope has the documented keys, rid, root and ordered stages
    const root = projectWithPeaks();
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-shape',
      refreshFanout: false,
      skipTests: true
    });
    expect(Object.keys(result).sort()).toEqual([
      'boundaryReady',
      'nextActions',
      'projectRoot',
      'rid',
      'stages',
      'totalDurationMs',
      'unitTestsRunMode'
    ]);
    expect(result.projectRoot).toBe(root);
    expect(result.rid).toBe('rid-shape');
    expect(result.stages.map((stage) => stage.name)).toEqual([
      'typecheck',
      'unit-tests',
      'review-fanout',
      'gate-verify-pipeline',
      'mock-placement',
      'audit-regression'
    ]);
    expect(result.totalDurationMs).toBeGreaterThanOrEqual(0);
  });

  it('when the unit-test stage is overridden, should expose its skipped envelope fields', async () => {
    // given: a failed unit-test stage with the override enabled
    // when: slice check runs
    // then: the stage keeps duration, status, detail, description and data
    const root = projectWithPeaks();
    stageMocks.runUnitTests.mockResolvedValue(
      makeStage('unit-tests', 'fail', 'failed', { failed: 1 })
    );
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-envelope',
      refreshFanout: false,
      skipTests: false,
      allowPreExistingFailures: true
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(Object.keys(stage ?? {}).sort()).toEqual([
      'data',
      'description',
      'detail',
      'durationMs',
      'name',
      'status'
    ]);
    expect(typeof stage?.durationMs).toBe('number');
  });
});

describe('a11y — operator-facing failure and skip copy', () => {
  it('when the unit-test stage is skipped, should point the operator at the peaks-test skill', async () => {
    // given: skipTests true
    // when: slice check runs
    // then: the detail explains why it is skipped and how to run tests manually
    const root = projectWithPeaks();
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-copy',
      refreshFanout: false,
      skipTests: true
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(stage?.detail).toContain('--skip-tests was set');
    expect(stage?.detail).toContain('peaks-test skill');
  });

  it('when failures are overridden, should name the opt-in flag and long-term fix', async () => {
    // given: a failing unit-test stage with allowPreExistingFailures
    // when: slice check runs
    // then: the detail names the failure count, the flag, and the coverage.exclude guidance
    const root = projectWithPeaks();
    stageMocks.runUnitTests.mockResolvedValue(
      makeStage('unit-tests', 'fail', 'failed', { failed: 4 })
    );
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-copy-override',
      refreshFanout: false,
      skipTests: false,
      allowPreExistingFailures: true
    });
    const stage = result.stages.find((entry) => entry.name === 'unit-tests');
    expect(stage?.detail).toContain('4 failing test(s)');
    expect(stage?.detail).toContain('--allow-pre-existing-failures');
    expect(stage?.detail).toContain('coverage.exclude');
  });

  it('when a stage fails, should make the next action readable as a single line', async () => {
    // given: a mock-placement failure whose detail spans several lines
    // when: slice check runs
    // then: the action names the stage and only the first detail line
    const root = projectWithPeaks();
    stageMocks.runMockPlacement.mockResolvedValue(
      makeStage('mock-placement', 'fail', '1 violation: src/a.ts (mock)\nsecond line')
    );
    const result = await sliceCheck({
      projectRoot: root,
      rid: 'rid-next',
      refreshFanout: false,
      skipTests: true
    });
    expect(result.nextActions).toEqual(['Fix mock-placement: 1 violation: src/a.ts (mock)']);
  });
});
