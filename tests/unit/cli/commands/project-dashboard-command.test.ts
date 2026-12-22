// tests/unit/cli/commands/project-dashboard-command.test.ts
//
// `peaks project dashboard` through its registered Commander command: the
// runbook / skill-presence / strict-doctor gate order, suggestion branches,
// JSON vs text rendering and loader failure envelopes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/project-dashboard-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  calls: [] as Array<{ projectRoot?: string; okPolicy?: string }>,
  result: {} as unknown,
  error: null as unknown
}));

vi.mock(
  '../../../../src/services/dashboard/project-dashboard-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/dashboard/project-dashboard-service.js')
      >();
    return {
      ...actual,
      loadProjectDashboard: async (options: { projectRoot?: string; okPolicy?: string }) => {
        control.calls.push(options);
        if (control.error !== null) throw control.error;
        return control.result;
      }
    };
  }
);

import { registerProjectDashboardCommand } from '../../../../src/cli/commands/project-dashboard-command.js';
import type { ProjectDashboard } from '../../../../src/services/dashboard/project-dashboard-service.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let savedExitCode: string | number | null | undefined;

function baseDashboard(overrides: Partial<ProjectDashboard> = {}): ProjectDashboard {
  return {
    generatedAt: '2026-01-01T00:00:00.000Z',
    projectRoot: '/projects/demo',
    ok: true,
    okPolicy: 'workspace-only',
    requests: {
      count: 0,
      byRole: { prd: [], ui: [], rd: [], qa: [], sc: [], design: [] },
      byState: {}
    },
    openspec: { exists: false, count: 0, changes: [] },
    doctor: { ok: true, passed: 3, failed: 0 },
    runbookHealth: {
      ok: true,
      required: 2,
      healthy: 2,
      missingRunbook: [],
      applyNoteFailed: []
    },
    capabilities: { count: 0, sample: [] },
    skillPresence: { active: false, fresh: true },
    ...overrides
  };
}

async function runDashboard(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  process.exitCode = 0;
  const program = new Command('project');
  program.exitOverride();
  registerProjectDashboardCommand(program, io);
  await program.parseAsync(['dashboard', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.calls.length = 0;
  control.error = null;
  control.result = baseDashboard();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

describe('(integration) dashboard loader wiring', () => {
  it('when --strict is omitted, should load workspace-only policy and print ok', async () => {
    // given: a healthy dashboard result
    // when: project dashboard runs without --strict in JSON mode
    // then: the loader receives workspace-only and the envelope is ok
    const { captured, exitCode } = await runDashboard(['--project', '/projects/demo', '--json']);

    expect(exitCode).toBe(0);
    expect(control.calls).toEqual([{ projectRoot: '/projects/demo', okPolicy: 'workspace-only' }]);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'project.dashboard',
      data: {
        projectRoot: '/projects/demo',
        ok: true,
        okPolicy: 'workspace-only'
      }
    });
    expect(captured.stderr).toEqual([]);
  });

  it('when --strict is passed with a healthy doctor, should load strict policy and succeed', async () => {
    // given: a dashboard with a passing doctor aggregate
    // when: project dashboard runs with --strict in JSON mode
    // then: the loader receives strict and the ok envelope is printed
    control.result = baseDashboard({
      ok: true,
      okPolicy: 'strict',
      doctor: { ok: true, passed: 3, failed: 0 }
    });

    const { captured, exitCode } = await runDashboard([
      '--project',
      '/projects/demo',
      '--strict',
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(control.calls).toEqual([{ projectRoot: '/projects/demo', okPolicy: 'strict' }]);
    expect(envelopeOf(captured)).toMatchObject({ ok: true, data: { okPolicy: 'strict' } });
  });
});

describe('(behavior) dashboard refusal gates', () => {
  it('when the runbook is unhealthy, should refuse first with every applicable repair', async () => {
    // given: unhealthy runbook, stale presence and a failing doctor together
    // when: project dashboard runs with --strict in JSON mode
    // then: the runbook refusal wins and lists both repair suggestions
    control.result = baseDashboard({
      ok: false,
      runbookHealth: {
        ok: false,
        required: 3,
        healthy: 1,
        missingRunbook: ['peaks-code'],
        applyNoteFailed: ['peaks-ops']
      },
      skillPresence: {
        active: true,
        fresh: false,
        skill: 'peaks-code',
        setAt: '2026-01-01T00:00:00.000Z'
      },
      doctor: { ok: false, passed: 0, failed: 2 }
    });

    const { captured, exitCode } = await runDashboard([
      '--project',
      '/projects/demo',
      '--strict',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'project.dashboard',
      code: 'PROJECT_DASHBOARD_RUNBOOK_UNHEALTHY',
      message: 'Skill runbook health failing: 1/3 healthy',
      nextActions: [
        'Add a ## Default runbook section to: peaks-code',
        'Add authorization/--dry-run notes next to destructive --apply lines in: peaks-ops'
      ]
    });
  });

  it('when only one runbook defect kind is present, should list only that suggestion', async () => {
    // given: one dashboard with only missing runbooks and one with only apply-note gaps
    // when: project dashboard runs for each
    // then: each refusal carries exactly the corresponding repair suggestion
    control.result = baseDashboard({
      ok: false,
      runbookHealth: {
        ok: false,
        required: 2,
        healthy: 1,
        missingRunbook: ['peaks-a'],
        applyNoteFailed: []
      }
    });
    const missingOnly = await runDashboard(['--project', '/p', '--json']);
    expect(envelopeOf(missingOnly.captured).nextActions).toEqual([
      'Add a ## Default runbook section to: peaks-a'
    ]);

    control.result = baseDashboard({
      ok: false,
      runbookHealth: {
        ok: false,
        required: 2,
        healthy: 1,
        missingRunbook: [],
        applyNoteFailed: ['peaks-b']
      }
    });
    const applyOnly = await runDashboard(['--project', '/p', '--json']);
    expect(envelopeOf(applyOnly.captured).nextActions).toEqual([
      'Add authorization/--dry-run notes next to destructive --apply lines in: peaks-b'
    ]);
  });

  it('when the runbook is healthy but presence is stale, should refuse with skill and setAt', async () => {
    // given: healthy runbook and stale active presence with skill metadata
    // when: project dashboard runs in workspace-only JSON mode
    // then: the stale-presence refusal names the skill and timestamp
    control.result = baseDashboard({
      ok: false,
      skillPresence: {
        active: true,
        fresh: false,
        skill: 'peaks-code',
        setAt: '2026-01-01T00:00:00.000Z'
      },
      doctor: { ok: false, passed: 1, failed: 1 }
    });

    const { captured, exitCode } = await runDashboard(['--project', '/projects/demo', '--json']);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'PROJECT_DASHBOARD_STALE_SKILL_PRESENCE',
      message: 'Active Peaks skill presence peaks-code is stale (set 2026-01-01T00:00:00.000Z)',
      nextActions: [
        'Run `peaks skill presence:clear` if the role has ended, or `peaks skill presence:set <skill>` to refresh it'
      ]
    });
  });

  it('when stale presence has no metadata, should render unknown placeholders', async () => {
    // given: stale active presence with no skill or setAt fields
    // when: project dashboard runs in JSON mode
    // then: the refusal substitutes <unknown> for both fields
    control.result = baseDashboard({
      ok: false,
      skillPresence: { active: true, fresh: false }
    });

    const { captured, exitCode } = await runDashboard(['--project', '/p', '--json']);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured).message).toBe(
      'Active Peaks skill presence <unknown> is stale (set <unknown>)'
    );
  });

  it('when presence is inactive or fresh, should not block the dashboard', async () => {
    // given: an inactive presence and an active fresh presence
    // when: project dashboard runs once for each
    // then: both runs return an ok envelope with exit code zero
    control.result = baseDashboard({ skillPresence: { active: false, fresh: false } });
    const inactive = await runDashboard(['--project', '/p', '--json']);
    expect(inactive.exitCode).toBe(0);
    expect(envelopeOf(inactive.captured).ok).toBe(true);

    control.result = baseDashboard({
      skillPresence: { active: true, fresh: true, skill: 'peaks-code' }
    });
    const fresh = await runDashboard(['--project', '/p', '--json']);
    expect(fresh.exitCode).toBe(0);
    expect(envelopeOf(fresh.captured).ok).toBe(true);
  });

  it('when --strict meets a failing doctor, should refuse the doctor gate', async () => {
    // given: healthy runbook and presence with a failing doctor aggregate
    // when: project dashboard runs with --strict in JSON mode
    // then: DOCTOR_STRICT_FAIL is returned with the checked counts
    control.result = baseDashboard({
      ok: false,
      okPolicy: 'strict',
      doctor: { ok: false, passed: 2, failed: 1 }
    });

    const { captured, exitCode } = await runDashboard(['--project', '/p', '--strict', '--json']);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'PROJECT_DASHBOARD_DOCTOR_STRICT_FAIL',
      message:
        'Doctor reports 1 failed check(s) (2 passed) — --strict mode requires the doctor aggregate to pass',
      nextActions: [
        'Run `peaks doctor --json` and resolve the failing checks, or drop --strict to use the workspace-only policy'
      ]
    });
  });
});

describe('(render) dashboard output shapes', () => {
  it('when --json is omitted, should print dashboard data JSON to stdout', async () => {
    // given: a healthy dashboard result
    // when: project dashboard runs without --json
    // then: stdout contains the data JSON and stderr stays empty
    const { captured, exitCode } = await runDashboard(['--project', '/projects/demo']);

    expect(exitCode).toBe(0);
    expect(captured.stdout.join('\n')).toContain('"projectRoot": "/projects/demo"');
    expect(captured.stderr).toEqual([]);
  });

  it('when --json is omitted on a refusal, should print code and hints to stderr', async () => {
    // given: a stale skill presence refusal
    // when: project dashboard runs without --json
    // then: stdout stays empty and stderr names the refusal and next action
    control.result = baseDashboard({
      ok: false,
      skillPresence: { active: true, fresh: false, skill: 'peaks-code', setAt: 'then' }
    });

    const { captured, exitCode } = await runDashboard(['--project', '/p']);

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain(
      'PROJECT_DASHBOARD_STALE_SKILL_PRESENCE: Active Peaks skill presence peaks-code is stale'
    );
    expect(captured.stderrText()).toContain(
      '- Run `peaks skill presence:clear` if the role has ended'
    );
  });
});

describe('(a11y) dashboard loader failures', () => {
  it('when the loader throws an Error, should fail with its message in JSON mode', async () => {
    // given: loadProjectDashboard rejects with an Error
    // when: project dashboard runs in JSON mode
    // then: PROJECT_DASHBOARD_FAILED carries the message and a path hint
    control.error = new Error('dashboard exploded');

    const { captured, exitCode } = await runDashboard(['--project', '/projects/demo', '--json']);

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'project.dashboard',
      code: 'PROJECT_DASHBOARD_FAILED',
      message: 'dashboard exploded',
      data: { projectRoot: '/projects/demo' },
      nextActions: ['Check the project path before retrying']
    });
  });

  it('when the loader throws a non-Error value, should print its text on stderr', async () => {
    // given: loadProjectDashboard rejects with a plain string
    // when: project dashboard runs without --json
    // then: stderr carries the failure code, message and hint
    control.error = 'plain failure';

    const { captured, exitCode } = await runDashboard(['--project', '/p']);

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('PROJECT_DASHBOARD_FAILED: plain failure');
    expect(captured.stderrText()).toContain('- Check the project path before retrying');
  });
});
