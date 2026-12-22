// tests/unit/services/dashboard/project-dashboard-service.test.ts
//
// Coverage for the project dashboard aggregate: ok-policy resolution, overrides
// vs runDoctor fallback, runbook-health summarization, request grouping/state
// counting, openspec summary, capabilities sampling and skill-presence
// freshness. Doctor is mocked; request/openspec fixtures live under os.tmpdir().
// Dimensions covered: behavior, render, integration.
// a11y omitted: the dashboard returns structured JSON fields only, with no
// human-visible text, error envelope or exit code.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requiredSkillNames } from 'peaks-loop-shared/paths';

import { declareDimensions } from '../../_setup/4dim-template.js';

const doctorMock = vi.hoisted(() => ({ runDoctor: vi.fn() }));

vi.mock('../../../../src/services/doctor/index.js', () => ({
  runDoctor: doctorMock.runDoctor
}));

import {
  loadProjectDashboard,
  resolveDashboardOk,
  type ProjectDashboardRunbookHealth
} from '../../../../src/services/dashboard/project-dashboard-service.js';

declareDimensions(
  'tests/unit/services/dashboard/project-dashboard-service.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'dashboard returns structured JSON fields only; no human-visible text or exit code'
    }
  ]
);

const roots: string[] = [];
const REQUIRED = requiredSkillNames.length;

const RUNBOOK_OK: ProjectDashboardRunbookHealth = {
  ok: true,
  required: REQUIRED,
  healthy: REQUIRED,
  missingRunbook: [],
  applyNoteFailed: []
};

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-dashboard-'));
  roots.push(root);
  return root;
}

function writeFileAt(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function writeRequest(
  projectRoot: string,
  sessionId: string,
  role: string,
  fileName: string,
  state: string
): void {
  const body = `# Request\n\n- state: ${state}\n- type: feature\n- created: 2026-01-01T00:00:00.000Z\n`;
  writeFileAt(join(projectRoot, '.peaks', '_runtime', sessionId, role, 'requests', fileName), body);
}

function doctorReport(checks: Array<{ id: string; ok: boolean }>, ok = true) {
  return {
    checks: checks.map((c) => ({ ...c, message: c.ok ? 'ok' : 'failed' })),
    summary: {
      ok,
      passed: checks.filter((c) => c.ok).length,
      failed: checks.filter((c) => !c.ok).length,
      warnings: 0
    }
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  doctorMock.runDoctor.mockReset();
});

describe('behavior — resolveDashboardOk policy', () => {
  const doctor = (ok: boolean) => ({ ok, passed: ok ? 1 : 0, failed: ok ? 0 : 1 });

  it('when policy is strict, should combine doctor and runbook health', () => {
    // given: strict policy with all doctor/runbook truth combinations
    // when: resolveDashboardOk resolves each combination
    // then: ok is the logical AND and the policy is echoed as strict
    const cases = [
      [true, true, true],
      [false, true, false],
      [true, false, false],
      [false, false, false]
    ] as const;
    for (const [doctorOk, runbookOk, expected] of cases) {
      expect(
        resolveDashboardOk({
          okPolicy: 'strict',
          doctor: doctor(doctorOk),
          runbookHealth: { ...RUNBOOK_OK, ok: runbookOk }
        })
      ).toEqual({ ok: expected, okPolicy: 'strict' });
    }
  });

  it('when policy is workspace-only, should ignore doctor health and follow runbook health', () => {
    // given: workspace-only policy with a failing doctor and each runbook outcome
    // when: resolveDashboardOk resolves each runbook outcome
    // then: ok follows runbookHealth.ok and the policy is workspace-only
    expect(
      resolveDashboardOk({
        okPolicy: 'workspace-only',
        doctor: doctor(false),
        runbookHealth: { ...RUNBOOK_OK, ok: true }
      })
    ).toEqual({ ok: true, okPolicy: 'workspace-only' });

    expect(
      resolveDashboardOk({
        okPolicy: 'workspace-only',
        doctor: doctor(true),
        runbookHealth: { ...RUNBOOK_OK, ok: false }
      })
    ).toEqual({ ok: false, okPolicy: 'workspace-only' });
  });
});

describe('behavior — loadProjectDashboard overrides and defaults', () => {
  it('when both doctor and runbook overrides are supplied, should use them without running doctor', async () => {
    // given: both health overrides plus custom clock, sample size, strict policy and recent presence
    // when: loadProjectDashboard runs against an empty temp project
    // then: overrides are copied verbatim and defaults fill the rest of the envelope
    const root = tempRoot();
    const setAt = new Date().toISOString();
    const runbook = {
      ok: false,
      required: REQUIRED,
      healthy: REQUIRED - 1,
      missingRunbook: ['peaks-rd'],
      applyNoteFailed: []
    };
    const result = await loadProjectDashboard({
      projectRoot: root,
      clock: () => 'fixed-clock',
      sampleCapabilities: 2,
      doctorReport: { ok: false, passed: 4, failed: 1 },
      runbookHealth: runbook,
      okPolicy: 'strict',
      skillPresence: { skill: 'peaks-code', mode: 'strict', gate: 'rd', setAt }
    });

    expect(result.generatedAt).toBe('fixed-clock');
    expect(result.projectRoot).toBe(root);
    expect(result.okPolicy).toBe('strict');
    expect(result.ok).toBe(false);
    expect(result.doctor).toEqual({ ok: false, passed: 4, failed: 1 });
    expect(result.runbookHealth).toBe(runbook);
    expect(result.requests).toEqual({
      count: 0,
      byRole: { prd: [], ui: [], rd: [], qa: [], sc: [], design: [] },
      byState: {}
    });
    expect(result.openspec).toEqual({ exists: false, count: 0, changes: [] });
    expect(result.capabilities.sample).toHaveLength(2);
    expect(result.capabilities.count).toBeGreaterThanOrEqual(2);
    expect(Object.keys(result.capabilities.sample[0]!).sort()).toEqual([
      'capabilityId',
      'category',
      'itemType',
      'name'
    ]);
    expect(result.skillPresence).toEqual({
      active: true,
      fresh: true,
      skill: 'peaks-code',
      mode: 'strict',
      gate: 'rd',
      setAt
    });
    expect(doctorMock.runDoctor).not.toHaveBeenCalled();
  });

  it('when only the doctor override is supplied, should synthesize a healthy empty runbook', async () => {
    // given: a doctor override and no runbook, clock, sample size or ok policy
    // when: loadProjectDashboard runs with defaults
    // then: runbook health is healthy-empty, workspace-only ok is true and defaults are applied
    const root = tempRoot();
    const result = await loadProjectDashboard({
      projectRoot: root,
      doctorReport: { ok: false, passed: 1, failed: 2 }
    });

    expect(result.runbookHealth).toEqual({
      ok: true,
      required: 0,
      healthy: 0,
      missingRunbook: [],
      applyNoteFailed: []
    });
    expect(result.doctor).toEqual({ ok: false, passed: 1, failed: 2 });
    expect(result.okPolicy).toBe('workspace-only');
    expect(result.ok).toBe(true);
    expect(new Date(result.generatedAt).toISOString()).toBe(result.generatedAt);
    expect(result.capabilities.sample).toHaveLength(8);
    expect(doctorMock.runDoctor).not.toHaveBeenCalled();
  });

  it('when only the runbook override is supplied, should still run doctor for its summary', async () => {
    // given: a mocked doctor report and a failing runbook override
    // when: loadProjectDashboard runs without a doctor override
    // then: doctor comes from runDoctor while the supplied runbook is preserved verbatim
    const root = tempRoot();
    doctorMock.runDoctor.mockResolvedValue(doctorReport([{ id: 'check-a', ok: true }], true));
    const runbook = { ...RUNBOOK_OK, ok: false };
    const result = await loadProjectDashboard({
      projectRoot: root,
      runbookHealth: runbook
    });

    expect(doctorMock.runDoctor).toHaveBeenCalledTimes(1);
    expect(result.doctor).toEqual({ ok: true, passed: 1, failed: 0 });
    expect(result.runbookHealth).toBe(runbook);
    expect(result.ok).toBe(false);
  });

  it('when doctor runs with passing runbook checks, should summarize a healthy runbook', async () => {
    // given: doctor checks with passing runbook/apply-note ids and one unrelated failure
    // when: loadProjectDashboard summarizes the doctor checks
    // then: missing/apply-note lists stay empty and healthy equals the required skill count
    const root = tempRoot();
    doctorMock.runDoctor.mockResolvedValue(
      doctorReport([
        { id: 'skill-runbook:peaks-code', ok: true },
        { id: 'skill-apply-note:peaks-rd', ok: true },
        { id: 'workspace-layout', ok: false }
      ])
    );
    const result = await loadProjectDashboard({ projectRoot: root });

    expect(result.doctor).toEqual({ ok: true, passed: 2, failed: 1 });
    expect(result.runbookHealth).toEqual({
      ok: true,
      required: REQUIRED,
      healthy: REQUIRED,
      missingRunbook: [],
      applyNoteFailed: []
    });
    expect(result.ok).toBe(true);
  });

  it('when runbook checks fail, should list the failing skill ids and subtract them from healthy', async () => {
    // given: doctor checks with one failing runbook id, one failing apply-note id and an unrelated failure
    // when: loadProjectDashboard summarizes the checks
    // then: each list holds its stripped skill id and healthy counts the remaining required skills
    const root = tempRoot();
    doctorMock.runDoctor.mockResolvedValue(
      doctorReport(
        [
          { id: 'skill-runbook:peaks-prd', ok: false },
          { id: 'skill-apply-note:peaks-qa', ok: false },
          { id: 'workspace-layout', ok: false }
        ],
        false
      )
    );
    const result = await loadProjectDashboard({ projectRoot: root });

    expect(result.runbookHealth).toEqual({
      ok: false,
      required: REQUIRED,
      healthy: REQUIRED - 2,
      missingRunbook: ['peaks-prd'],
      applyNoteFailed: ['peaks-qa']
    });
    expect(result.ok).toBe(false);
  });

  it('when runbook failures exceed the required count, should clamp healthy at zero', async () => {
    // given: ten failing runbook checks and ten failing apply-note checks
    // when: loadProjectDashboard summarizes the checks
    // then: healthy never goes negative and ok is false
    const root = tempRoot();
    const checks = [
      ...Array.from({ length: 10 }, (_, i) => ({ id: `skill-runbook:r${i}`, ok: false })),
      ...Array.from({ length: 10 }, (_, i) => ({ id: `skill-apply-note:a${i}`, ok: false }))
    ];
    doctorMock.runDoctor.mockResolvedValue(doctorReport(checks, false));
    const result = await loadProjectDashboard({ projectRoot: root });

    expect(result.runbookHealth.healthy).toBe(0);
    expect(result.runbookHealth.missingRunbook).toHaveLength(10);
    expect(result.runbookHealth.applyNoteFailed).toHaveLength(10);
    expect(result.runbookHealth.ok).toBe(false);
  });
});

describe('integration — request, openspec and presence fixtures', () => {
  it('when request artifacts exist, should group them by role and count them by state', async () => {
    // given: two rd requests in draft state and one prd request in accepted state
    // when: loadProjectDashboard scans the temp project
    // then: roles group the summaries and states aggregate with the first occurrence seeded at zero
    const root = tempRoot();
    writeRequest(root, 'sess-1', 'rd', '001-first.md', 'draft');
    writeRequest(root, 'sess-1', 'rd', '002-second.md', 'draft');
    writeRequest(root, 'sess-1', 'prd', '001-plan.md', 'accepted');
    const result = await loadProjectDashboard({
      projectRoot: root,
      doctorReport: { ok: true, passed: 1, failed: 0 },
      runbookHealth: RUNBOOK_OK
    });

    expect(result.requests.count).toBe(3);
    expect(result.requests.byRole.rd.map((r) => r.requestId)).toEqual(['first', 'second']);
    expect(result.requests.byRole.prd.map((r) => r.requestId)).toEqual(['plan']);
    expect(result.requests.byRole.qa).toEqual([]);
    expect(result.requests.byState).toEqual({ draft: 2, accepted: 1 });
  });

  it('when openspec changes exist, should expose their count and ids', async () => {
    // given: an openspec change directory with a tasks file
    // when: loadProjectDashboard scans the temp project
    // then: openspec exists with one change summary carrying the change id
    const root = tempRoot();
    writeFileAt(
      join(root, 'openspec', 'changes', 'change-a', 'tasks.md'),
      '## Tasks\n\n- [x] done\n- [ ] todo\n'
    );
    const result = await loadProjectDashboard({
      projectRoot: root,
      doctorReport: { ok: true, passed: 1, failed: 0 },
      runbookHealth: RUNBOOK_OK
    });

    expect(result.openspec.exists).toBe(true);
    expect(result.openspec.count).toBe(1);
    expect(result.openspec.changes[0]?.id).toBe('change-a');
    expect(result.openspec.changes[0]?.taskProgress).toEqual({
      totalTodo: 2,
      doneTodo: 1,
      sections: [{ heading: 'Tasks', total: 2, done: 1 }]
    });
  });

  it('when presence is not supplied or explicitly null, should report inactive fresh presence', async () => {
    // given: a temp project with no presence lease and one explicit null override
    // when: loadProjectDashboard resolves presence both ways
    // then: both report active false and fresh true without skill or timestamp
    const root = tempRoot();
    const base = {
      projectRoot: root,
      doctorReport: { ok: true, passed: 1, failed: 0 },
      runbookHealth: RUNBOOK_OK
    };
    const fromDisk = await loadProjectDashboard(base);
    const explicitNull = await loadProjectDashboard({ ...base, skillPresence: null });

    expect(fromDisk.skillPresence).toEqual({ active: false, fresh: true });
    expect(explicitNull.skillPresence).toEqual({ active: false, fresh: true });
  });

  it('when presence is stale or has an invalid timestamp, should report fresh false', async () => {
    // given: stale and unparseable setAt values with no optional mode or gate
    // when: loadProjectDashboard summarizes each presence
    // then: both are active yet not fresh and omit mode/gate keys
    const root = tempRoot();
    const base = {
      projectRoot: root,
      doctorReport: { ok: true, passed: 1, failed: 0 },
      runbookHealth: RUNBOOK_OK
    };
    const stale = await loadProjectDashboard({
      ...base,
      skillPresence: { skill: 'peaks-rd', setAt: '2000-01-01T00:00:00.000Z' }
    });
    const invalid = await loadProjectDashboard({
      ...base,
      skillPresence: { skill: 'peaks-rd', setAt: 'not-a-date' }
    });

    expect(stale.skillPresence).toEqual({
      active: true,
      fresh: false,
      skill: 'peaks-rd',
      setAt: '2000-01-01T00:00:00.000Z'
    });
    expect(invalid.skillPresence.fresh).toBe(false);
    expect(invalid.skillPresence).not.toHaveProperty('mode');
    expect(invalid.skillPresence).not.toHaveProperty('gate');
  });
});

describe('render — dashboard envelope shape', () => {
  it('when the dashboard resolves, should expose only the documented top-level keys', async () => {
    // given: a minimal dashboard load with both health overrides
    // when: loadProjectDashboard resolves
    // then: the returned envelope keys match the public ProjectDashboard contract
    const root = tempRoot();
    const result = await loadProjectDashboard({
      projectRoot: root,
      doctorReport: { ok: true, passed: 1, failed: 0 },
      runbookHealth: RUNBOOK_OK
    });

    expect(Object.keys(result).sort()).toEqual([
      'capabilities',
      'doctor',
      'generatedAt',
      'ok',
      'okPolicy',
      'openspec',
      'projectRoot',
      'requests',
      'runbookHealth',
      'skillPresence'
    ]);
  });
});
