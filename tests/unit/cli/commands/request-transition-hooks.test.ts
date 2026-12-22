// tests/unit/cli/commands/request-transition-hooks.test.ts
//
// Branch coverage for the two best-effort hooks on `peaks request transition`:
// the RD -> QA slice-boundary collector (pre-compact, codegraph, layout graph,
// first-pass) and the PRD -> handed-off auto-regen envelope. Every boundary
// service is replaced with a controllable seam.
//
// Dimensions covered: behavior, render, integration, a11y.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions('tests/unit/cli/commands/request-transition-hooks.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  preCompactHook: vi.fn(),
  codegraphRefresh: vi.fn(),
  layoutRefresh: vi.fn(),
  firstPassRefresh: vi.fn(),
  autoRegen: vi.fn(),
  bestPractice: vi.fn()
}));

vi.mock('../../../../src/services/compact/request-transition-hook.js', () => ({
  maybePreCompactCheckpoint: control.preCompactHook
}));

vi.mock('../../../../src/services/codegraph/codegraph-autorefresh.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/codegraph/codegraph-autorefresh.js')
    >();
  return { ...actual, refreshCodegraphAfterSlice: control.codegraphRefresh };
});

vi.mock(
  '../../../../src/services/design/layout/layout-graph-slice-refresh.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/design/layout/layout-graph-slice-refresh.js')
      >();
    return { ...actual, refreshLayoutGraphAtSliceBoundary: control.layoutRefresh };
  }
);

vi.mock('../../../../src/services/observability/first-pass-boundary.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/observability/first-pass-boundary.js')
    >();
  return { ...actual, refreshFirstPassAtSliceBoundary: control.firstPassRefresh };
});

vi.mock('../../../../src/services/prd/handoff-auto-regen.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/prd/handoff-auto-regen.js')>();
  return { ...actual, autoRegenPrdHandoff: control.autoRegen };
});

vi.mock('../../../../src/services/prd/best-practice-auto-trigger.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/prd/best-practice-auto-trigger.js')
    >();
  return { ...actual, triggerBestPracticeScan: control.bestPractice };
});

import {
  buildPrdHandoffResult,
  collectQaHandoffHooks,
  preCompactNote,
  type TransitionResult
} from '../../../../src/cli/commands/request-transition-hooks.js';

const PROJECT = '/tmp/project';
const SESSION = 'sid-transition';

function failureNote(): { recorded: false; note: string } {
  return {
    recorded: false,
    note: 'auto first-pass projection failed: boom. Re-run `peaks observability first-pass --json` after the transition.'
  };
}

function transitionResult(): TransitionResult {
  return {
    role: 'prd',
    requestId: 'req-1',
    state: 'handed-off',
    sessionId: 'result-sid',
    path: '/tmp/project/req.md'
  } as unknown as TransitionResult;
}

function prdContext(overrides: { sessionId?: string | undefined } = {}): {
  role: 'prd';
  newState: 'handed-off';
  requestId: string;
  options: {
    role: 'prd';
    project: string;
    state: 'handed-off';
    sessionId?: string;
  };
  result: TransitionResult;
} {
  return {
    role: 'prd',
    newState: 'handed-off',
    requestId: 'req-1',
    options: {
      role: 'prd',
      project: PROJECT,
      state: 'handed-off',
      ...(overrides.sessionId !== undefined ? { sessionId: overrides.sessionId } : {})
    },
    result: transitionResult()
  };
}

beforeEach(() => {
  control.preCompactHook.mockReset();
  control.preCompactHook.mockReturnValue({
    triggered: false,
    checkpointPath: null,
    ratio: 0.4,
    zone: 'none',
    note: 'not in zone'
  });
  control.codegraphRefresh.mockReset();
  control.codegraphRefresh.mockResolvedValue({ refreshed: true });
  control.layoutRefresh.mockReset();
  control.layoutRefresh.mockReturnValue({
    reason: 'no-graph',
    markedStale: 0,
    pendingCapture: 0,
    note: 'no graph'
  });
  control.firstPassRefresh.mockReset();
  control.firstPassRefresh.mockReturnValue({
    recorded: true,
    artifactPath: '/tmp/all.json',
    verdict: 'hold'
  });
  control.autoRegen.mockReset();
  control.autoRegen.mockResolvedValue({
    status: 'created',
    path: '/tmp/handoff.md',
    sha256: 'sha-1'
  });
  control.bestPractice.mockReset();
  control.bestPractice.mockResolvedValue({ status: 'triggered', pid: 42 });
});

describe('(behavior) collectQaHandoffHooks boundary gating and defaults', () => {
  it('when the role is not rd, should return the empty hook set without calling any service', async () => {
    // given: a non-rd role transitioning to qa-handoff
    // when: collectQaHandoffHooks runs
    // then: every hook is null and no boundary service is invoked
    const hooks = await collectQaHandoffHooks('prd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks).toEqual({
      preCompact: null,
      codegraphRefresh: null,
      codegraphWarning: null,
      layoutGraphRefresh: null,
      layoutGraphWarning: null,
      firstPassRefresh: null,
      firstPassWarning: null
    });
    expect(control.preCompactHook).not.toHaveBeenCalled();
    expect(control.codegraphRefresh).not.toHaveBeenCalled();
    expect(control.layoutRefresh).not.toHaveBeenCalled();
    expect(control.firstPassRefresh).not.toHaveBeenCalled();
  });

  it('when rd moves to a non-qa-handoff state, should return the empty hook set', async () => {
    // given: the rd role transitioning to implemented rather than qa-handoff
    // when: collectQaHandoffHooks runs
    // then: the empty hook set is returned and nothing runs
    const hooks = await collectQaHandoffHooks('rd', 'implemented', SESSION, PROJECT);

    expect(hooks.preCompact).toBeNull();
    expect(hooks.codegraphRefresh).toBeNull();
    expect(hooks.layoutGraphRefresh).toBeNull();
    expect(control.firstPassRefresh).not.toHaveBeenCalled();
  });

  it('when an untriggered pre-compact check and a clean refresh run, should return null warnings', async () => {
    // given: all four boundary services report a healthy or silent result
    // when: collectQaHandoffHooks runs for rd -> qa-handoff
    // then: each result is attached and every warning remains null
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(control.preCompactHook).toHaveBeenCalledWith({
      projectRoot: PROJECT,
      sessionId: SESSION,
      transitionKey: 'rd:qa-handoff'
    });
    expect(control.codegraphRefresh).toHaveBeenCalledWith(PROJECT);
    expect(control.layoutRefresh).toHaveBeenCalledWith(PROJECT);
    expect(control.firstPassRefresh).toHaveBeenCalledWith(PROJECT);
    expect(hooks.preCompact).toBeNull();
    expect(hooks.codegraphRefresh).toEqual({ refreshed: true });
    expect(hooks.codegraphWarning).toBeNull();
    expect(hooks.layoutGraphRefresh).toEqual({
      reason: 'no-graph',
      markedStale: 0,
      pendingCapture: 0,
      note: 'no graph'
    });
    expect(hooks.layoutGraphWarning).toBeNull();
    expect(hooks.firstPassRefresh).toEqual({
      recorded: true,
      artifactPath: '/tmp/all.json',
      verdict: 'hold'
    });
    expect(hooks.firstPassWarning).toBeNull();
  });

  it('when the pre-compact hook triggers, should wrap its result envelope', async () => {
    // given: the pre-compact hook reports a triggered checkpoint at 0.9
    // when: collectQaHandoffHooks runs
    // then: preCompact is an ok envelope carrying the hook data
    control.preCompactHook.mockReturnValue({
      triggered: true,
      checkpointPath: '/tmp/cp.md',
      ratio: 0.9,
      zone: 'pre-compact',
      note: 'written'
    });
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.preCompact).toMatchObject({
      ok: true,
      command: 'request.transition.preCompact',
      data: { triggered: true, checkpointPath: '/tmp/cp.md', ratio: 0.9 }
    });
  });
});

describe('(integration) best-effort failure fallbacks', () => {
  it('when the pre-compact and codegraph services throw, should fall back without throwing', async () => {
    // given: pre-compact throws and codegraph refresh rejects
    // when: collectQaHandoffHooks runs the boundary
    // then: preCompact is null and codegraph reports the unavailable fallback warning
    control.preCompactHook.mockImplementation(() => {
      throw new Error('pre-compact boom');
    });
    control.codegraphRefresh.mockRejectedValue(new Error('codegraph boom'));

    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.preCompact).toBeNull();
    expect(hooks.codegraphRefresh).toEqual({
      refreshed: false,
      reason: 'unavailable',
      note: 'auto codegraph refresh failed after transition'
    });
    expect(hooks.codegraphWarning).toBe('auto codegraph refresh failed after transition');
  });

  it('when the codegraph result is a non-silent failure, should surface its note as the warning', async () => {
    // given: codegraph returns index-failed with a note
    // when: collectQaHandoffHooks runs
    // then: the codegraph warning is that note
    control.codegraphRefresh.mockResolvedValue({
      refreshed: false,
      reason: 'index-failed',
      note: 'index exited 2'
    });
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.codegraphWarning).toBe('index exited 2');
  });

  it('when the layout refresh throws an Error, should synthesize an unavailable result and warning', async () => {
    // given: the layout refresh throws an Error instance
    // when: collectQaHandoffHooks runs
    // then: the fallback note carries the error message and surfaces as the warning
    control.layoutRefresh.mockImplementation(() => {
      throw new Error('layout exploded');
    });
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.layoutGraphRefresh).toEqual({
      reason: 'unavailable',
      markedStale: null,
      pendingCapture: null,
      note: 'auto layout graph refresh failed: layout exploded'
    });
    expect(hooks.layoutGraphWarning).toBe('auto layout graph refresh failed: layout exploded');
  });

  it('when the layout refresh throws a non-Error value, should stringify it in the fallback note', async () => {
    // given: the layout refresh throws a plain string
    // when: collectQaHandoffHooks runs
    // then: the fallback note contains the stringified value
    control.layoutRefresh.mockImplementation(() => {
      throw 'layout string failure';
    });
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.layoutGraphRefresh?.note).toBe(
      'auto layout graph refresh failed: layout string failure'
    );
    expect(hooks.layoutGraphWarning).toBe(
      'auto layout graph refresh failed: layout string failure'
    );
  });

  it('when the layout refresh reports a moved token, should surface its note as the warning', async () => {
    // given: the layout refresh returns capture-required with a note
    // when: collectQaHandoffHooks runs
    // then: layoutGraphWarning is that note rather than null
    control.layoutRefresh.mockReturnValue({
      reason: 'capture-required',
      markedStale: 2,
      pendingCapture: 2,
      note: 'marked 2 graph entries stale'
    });
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.layoutGraphWarning).toBe('marked 2 graph entries stale');
  });

  it('when the first-pass projection fails, should attach its failure result and warning note', async () => {
    // given: first-pass returns a recorded:false result with a note
    // when: collectQaHandoffHooks runs
    // then: firstPassRefresh carries the result and firstPassWarning carries the note
    const failed = failureNote();
    control.firstPassRefresh.mockReturnValue(failed);
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.firstPassRefresh).toEqual(failed);
    expect(hooks.firstPassWarning).toBe(failed.note);
  });
});

describe('(behavior) buildPrdHandoffResult gating and status mapping', () => {
  it('when the context is not an eligible prd handoff with a session, should return null', async () => {
    // given: three ineligible contexts (wrong role, wrong state, missing sessionId)
    // when: buildPrdHandoffResult runs for each
    // then: every call returns null and neither post-step fires
    const wrongRole = { ...prdContext({ sessionId: 'opts-sid' }), role: 'rd' as const };
    const wrongState = { ...prdContext({ sessionId: 'opts-sid' }), newState: 'draft' as const };
    const noSession = prdContext();

    expect(await buildPrdHandoffResult(wrongRole)).toBeNull();
    expect(await buildPrdHandoffResult(wrongState)).toBeNull();
    expect(await buildPrdHandoffResult(noSession)).toBeNull();
    expect(control.autoRegen).not.toHaveBeenCalled();
    expect(control.bestPractice).not.toHaveBeenCalled();
  });

  it('when regen creates a handoff and the scan triggers, should map both results with no notes', async () => {
    // given: auto-regen created a handoff and the best-practice scan triggered
    // when: buildPrdHandoffResult runs with a sessionId option
    // then: the ok envelope carries both payloads and no warnings
    const envelope = await buildPrdHandoffResult(prdContext({ sessionId: 'opts-sid' }));

    expect(control.autoRegen).toHaveBeenCalledWith({
      projectRoot: PROJECT,
      sessionId: 'result-sid',
      requestId: 'req-1',
      role: 'prd'
    });
    expect(control.bestPractice).toHaveBeenCalledWith({
      projectRoot: PROJECT,
      sessionId: 'result-sid',
      requestId: 'req-1'
    });
    expect(envelope).toMatchObject({
      ok: true,
      command: 'request.transition',
      warnings: [],
      data: {
        role: 'prd',
        requestId: 'req-1',
        handoffAutoRegen: { status: 'created', path: '/tmp/handoff.md', sha256: 'sha-1' },
        bestPracticeScanTrigger: { status: 'triggered', pid: 42 }
      }
    });
  });

  it('when the handoff already exists and the scan fails with a reason, should map both and note the scan failure', async () => {
    // given: auto-regen skips an existing handoff and the scan fails with a reason
    // when: buildPrdHandoffResult runs
    // then: skipped-exists maps without a regen note and the scan reason is a warning
    control.autoRegen.mockResolvedValue({ status: 'skipped-exists', path: '/tmp/old.md' });
    control.bestPractice.mockResolvedValue({ status: 'failed', reason: 'spawn refused' });

    const envelope = await buildPrdHandoffResult(prdContext({ sessionId: 'opts-sid' }));

    expect(envelope?.warnings).toEqual(['best-practice-scan auto-trigger failed: spawn refused']);
    expect(envelope?.data).toMatchObject({
      handoffAutoRegen: { status: 'skipped-exists', path: '/tmp/old.md' }
    });
  });

  it('when regen fails and the scan fails without a reason, should emit both notes with unknown', async () => {
    // given: auto-regen fails with a reason and the scan fails with no reason field
    // when: buildPrdHandoffResult runs
    // then: both failure notes appear and the scan reason falls back to unknown
    control.autoRegen.mockResolvedValue({ status: 'failed', reason: 'body not found' });
    control.bestPractice.mockResolvedValue({ status: 'failed' });

    const envelope = await buildPrdHandoffResult(prdContext({ sessionId: 'opts-sid' }));

    expect(envelope?.warnings).toEqual([
      'prd handoff auto-regen failed: body not found',
      'best-practice-scan auto-trigger failed: unknown'
    ]);
    expect(envelope?.data).toMatchObject({
      handoffAutoRegen: { status: 'failed', reason: 'body not found' }
    });
  });
});

describe('(render) preCompactNote formatting', () => {
  it('when preCompact is absent or has no ratio, should render the unknown ratio wording', () => {
    // given: a null note, a number payload, a null payload and an object without ratio
    // when: preCompactNote formats each
    // then: null stays null and every malformed payload renders ratio=unknown
    expect(preCompactNote(null)).toBeNull();
    expect(preCompactNote(ok('cmp', 0.9) as ResultEnvelope<unknown>)).toBe(
      'Pre-compact checkpoint written at ratio=unknown (zone=pre-compact)'
    );
    expect(preCompactNote(ok('cmp', null) as ResultEnvelope<unknown>)).toBe(
      'Pre-compact checkpoint written at ratio=unknown (zone=pre-compact)'
    );
    expect(preCompactNote(ok('cmp', { zone: 'pre-compact' }) as ResultEnvelope<unknown>)).toBe(
      'Pre-compact checkpoint written at ratio=unknown (zone=pre-compact)'
    );
  });

  it('when preCompact carries a ratio, should render the ratio value', () => {
    // given: an ok envelope whose data has a numeric ratio
    // when: preCompactNote formats it
    // then: the ratio is interpolated into the message
    expect(preCompactNote(ok('cmp', { ratio: 0.9 }) as ResultEnvelope<unknown>)).toBe(
      'Pre-compact checkpoint written at ratio=0.9 (zone=pre-compact)'
    );
  });
});

describe('(a11y) operator-facing warning text', () => {
  it('when the layout fallback warning is shown, should name the failed refresh and its cause', async () => {
    // given: a layout refresh throwing a non-Error value
    // when: collectQaHandoffHooks returns the warning string
    // then: the warning text states what failed and includes the cause
    control.layoutRefresh.mockImplementation(() => {
      throw 'disk unavailable';
    });
    const hooks = await collectQaHandoffHooks('rd', 'qa-handoff', SESSION, PROJECT);

    expect(hooks.layoutGraphWarning).toContain('auto layout graph refresh failed');
    expect(hooks.layoutGraphWarning).toContain('disk unavailable');
  });
});
