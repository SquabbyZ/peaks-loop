// tests/unit/cli/commands/skill-registry-commands.test.ts
//
// `peaks skill list|doctor|sync` through the real command registration. The
// three services are replaced so no skills directory, doctor probe or user
// home install is touched.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  DoctorCheck,
  DoctorReport
} from '../../../../src/services/doctor/doctor-service/types.js';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/skill-registry-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type SkillRow = {
  name: string;
  description: string;
  directory: string;
  skillPath: string;
  visibility?: string;
};

const state = vi.hoisted(() => ({
  skills: [] as SkillRow[],
  doctor: {
    checks: [] as DoctorCheck[],
    summary: { ok: true, passed: 0, failed: 0, warnings: 0 }
  } as DoctorReport,
  syncResult: null as unknown,
  syncError: null as unknown,
  syncCalls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/services/skills/skill-registry.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/services/skills/skill-registry.js')>()),
  listSkills: () => Promise.resolve(state.skills)
}));

vi.mock('../../../../src/services/doctor/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/services/doctor/index.js')>()),
  runDoctor: () => Promise.resolve(state.doctor)
}));

vi.mock('../../../../src/services/skills/sync-service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/services/skills/sync-service.js')>()),
  runSkillSync: async (options: unknown) => {
    state.syncCalls.push(options as Record<string, unknown>);
    if (state.syncError !== null) throw state.syncError;
    return state.syncResult;
  }
}));

import { registerSkillRegistryCommands } from '../../../../src/cli/commands/core/skill-registry-commands.js';

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  state.skills = [];
  state.doctor = {
    checks: [],
    summary: { ok: true, passed: 0, failed: 0, warnings: 0 }
  };
  state.syncResult = null;
  state.syncError = null;
  state.syncCalls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

function skill(name: string, description = 'description', visibility?: string): SkillRow {
  return {
    name,
    description,
    directory: name,
    skillPath: `/skills/${name}/SKILL.md`,
    ...(visibility !== undefined ? { visibility } : {})
  };
}

function reportWith(checks: DoctorCheck[]): DoctorReport {
  const failed = checks.filter((check) => !check.ok && check.severity !== 'warning').length;
  const warnings = checks.filter((check) => !check.ok && check.severity === 'warning').length;
  return {
    checks,
    summary: { ok: failed === 0, passed: checks.length - failed - warnings, failed, warnings }
  };
}

const DEFAULT_ENTRIES = [
  { name: 'peaks-code', state: 'stale', action: 'planned', version: '5.1.33', reason: 'version' }
];

function makeSyncResult(
  options: {
    entries?: unknown[] | null;
    failedCount?: number;
    dryRun?: boolean;
  } = {}
): Record<string, unknown> {
  const platform =
    options.entries === null
      ? { platform: 'claude-code', ok: true, installed: [], skipped: [], durationMs: 1 }
      : {
          platform: 'claude-code',
          ok: true,
          installed: [],
          skipped: [],
          entries: options.entries ?? DEFAULT_ENTRIES,
          durationMs: 1
        };
  return {
    applied: options.dryRun !== true,
    dryRun: options.dryRun === true,
    projectRoot: '/tmp/project',
    perPlatform: [platform],
    syncedCount: 1,
    failedCount: options.failedCount ?? 0,
    totalInstalled: 0
  };
}

async function runCli(args: readonly string[]): Promise<{
  stdout: string[];
  text: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSkillRegistryCommands(program.command('skill'), io);
  await program.parseAsync(['skill', ...args], { from: 'user' });
  return {
    stdout: captured.stdout,
    text: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) skill list filtering and ordering', () => {
  it('when list runs without flags, should hide internal skills and sort the dispatchers first', async () => {
    // given: a registry with internal and named skills in mixed order
    // when: skill list runs without --json
    // then: internal is hidden and peaks-solo, peaks-sop, peaks-code lead in order
    state.skills = [
      skill('zeta', 'Z'),
      skill('peaks-code', 'C'),
      skill('alpha', 'A'),
      skill('peaks-sop', 'S'),
      skill('peaks-solo', 'L'),
      skill('internal-one', 'I', 'internal'),
      skill('beta', 'B')
    ];
    const result = await runCli(['list']);
    const text = result.text;
    expect(text).not.toContain('internal-one');
    const order = ['peaks-solo', 'peaks-sop', 'peaks-code', 'alpha', 'beta', 'zeta'];
    const positions = order.map((name) => text.indexOf(name));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(text).toContain('Invoke any skill by typing its name in conversation');
    expect(result.exitCode).toBe(0);
  });

  it('when list receives the dispatchers in reverse order, should still place them first', async () => {
    // given: peaks-sop and peaks-code listed before peaks-solo
    // when: skill list runs without --json
    // then: the sorted output places peaks-solo, peaks-sop and peaks-code ahead of other skills
    state.skills = [
      skill('peaks-sop', 'S'),
      skill('zeta', 'Z'),
      skill('peaks-code', 'C'),
      skill('alpha', 'A'),
      skill('peaks-solo', 'L')
    ];
    const result = await runCli(['list']);
    const order = ['peaks-solo', 'peaks-sop', 'peaks-code', 'alpha', 'zeta'];
    const positions = order.map((name) => result.text.indexOf(name));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('when --include-internal is passed in plain mode, should show the internal skill too', async () => {
    // given: a registry with one internal skill
    // when: skill list runs with --include-internal
    // then: the internal skill appears in the human output
    state.skills = [skill('peaks-solo', 'L'), skill('internal-one', 'I', 'internal')];
    const result = await runCli(['list', '--include-internal']);
    expect(result.text).toContain('internal-one');
    expect(result.text).toContain('I');
  });

  it('when list runs with --json, should emit the filtered skill list in the envelope', async () => {
    // given: a registry with a public and an internal skill
    // when: skill list runs with --json
    // then: the envelope carries only the public skill
    state.skills = [skill('peaks-solo', 'L'), skill('internal-one', 'I', 'internal')];
    const result = await runCli(['list', '--json']);
    const envelope = JSON.parse(result.text) as {
      ok: boolean;
      command: string;
      data: { skills: Array<{ name: string }> };
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('skill.list');
    expect(envelope.data.skills.map((entry) => entry.name)).toEqual(['peaks-solo']);
  });

  it('when --include-internal and --json are both passed, should include the internal skill', async () => {
    // given: a registry with a public and an internal skill
    // when: skill list runs with --include-internal and --json
    // then: both skills appear in the envelope
    state.skills = [skill('peaks-solo', 'L'), skill('internal-one', 'I', 'internal')];
    const result = await runCli(['list', '--include-internal', '--json']);
    const envelope = JSON.parse(result.text) as { data: { skills: Array<{ name: string }> } };
    expect(envelope.data.skills.map((entry) => entry.name)).toEqual(['peaks-solo', 'internal-one']);
  });
});

describe('(behavior) skill doctor severity and exit codes', () => {
  it('when skill checks mix pass, error and warning, should fail the command and exit 1', async () => {
    // given: doctor checks with a pass, an error, a warning and an unrelated failure
    // when: skill doctor runs without --json
    // then: the summary counts one failure and one warning and exits 1
    state.doctor = reportWith([
      { id: 'skill:ok', ok: true, message: 'Skill ok exists' },
      { id: 'skill:err', ok: false, message: 'Skill err missing' },
      { id: 'skills:parity', ok: false, severity: 'warning', message: 'Skill parity warning' },
      { id: 'build:other', ok: false, message: 'unrelated failure' }
    ]);
    const result = await runCli(['doctor']);
    expect(result.text).toContain('+  Skill ok exists');
    expect(result.text).toContain('×  Skill err missing');
    expect(result.text).toContain('!  Skill parity warning');
    expect(result.text).toContain('1 passed, 1 failed, 1 warning(s)');
    expect(result.text).not.toContain('unrelated failure');
    expect(result.stderr).toContain('One or more skill checks failed.');
    expect(result.exitCode).toBe(1);
  });

  it('when the only finding is a warning in human mode, should exit 0 without a failure line', async () => {
    // given: a passing check and a warning check
    // when: skill doctor runs without --json
    // then: the warning is counted but the exit code stays 0
    state.doctor = reportWith([
      { id: 'skill:ok', ok: true, message: 'Skill ok exists' },
      { id: 'skills:warn', ok: false, severity: 'warning', message: 'Skill warning' }
    ]);
    const result = await runCli(['doctor']);
    expect(result.text).toContain('1 passed, 0 failed, 1 warning(s)');
    expect(result.stderr).not.toContain('One or more skill checks failed.');
    expect(result.exitCode).toBe(0);
  });

  it('when all checks pass in human mode, should omit the warning suffix', async () => {
    // given: a single passing skill check
    // when: skill doctor runs without --json
    // then: the summary has no warning suffix and exits 0
    state.doctor = reportWith([{ id: 'skill:ok', ok: true, message: 'Skill ok exists' }]);
    const result = await runCli(['doctor']);
    expect(result.text).toContain('1 passed, 0 failed');
    expect(result.text).not.toContain('warning(s)');
    expect(result.exitCode).toBe(0);
  });

  it('when warnings exist in JSON mode, should report ok true with the warning count', async () => {
    // given: only a warning skill check
    // when: skill doctor runs with --json
    // then: the envelope is ok with the warning counted and exit stays 0
    state.doctor = reportWith([
      { id: 'skills:warn', ok: false, severity: 'warning', message: 'Skill warning' }
    ]);
    const result = await runCli(['doctor', '--json']);
    const envelope = JSON.parse(result.text) as {
      ok: boolean;
      data: { ok: boolean; warnings: number; checks: DoctorCheck[] };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.ok).toBe(true);
    expect(envelope.data.warnings).toBe(1);
    expect(envelope.data.checks).toHaveLength(1);
    expect(result.exitCode).toBe(0);
  });

  it('when an error exists in JSON mode, should report data ok false and exit 1', async () => {
    // given: one failing skill error check
    // when: skill doctor runs with --json
    // then: the envelope data marks ok false and the exit code is 1
    state.doctor = reportWith([{ id: 'skill:err', ok: false, message: 'Skill err missing' }]);
    const result = await runCli(['doctor', '--json']);
    const envelope = JSON.parse(result.text) as { data: { ok: boolean; warnings: number } };
    expect(envelope.data.ok).toBe(false);
    expect(envelope.data.warnings).toBe(0);
    expect(result.exitCode).toBe(1);
  });
});

describe('(render) skill sync envelopes and store reporting', () => {
  it('when sync runs in JSON with flags, should forward options and include the store report', async () => {
    // given: a successful dry-run result with store entries
    // when: skill sync runs with --project, --platform, --dry-run, --reconcile-junctions, --json
    // then: the service receives the flags and the envelope carries the report
    state.syncResult = makeSyncResult({ dryRun: true });
    const result = await runCli([
      'sync',
      '--project',
      '/tmp/project-x',
      '--platform',
      'claude-code',
      '--dry-run',
      '--reconcile-junctions',
      '--json'
    ]);
    const envelope = JSON.parse(result.text) as {
      ok: boolean;
      command: string;
      nextActions: string[];
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('skill.sync');
    expect(envelope.nextActions).toContain('syncedCount: 1/1 platforms');
    expect(envelope.nextActions).toContain('totalInstalled: 0 skill symlinks');
    expect(envelope.nextActions.join('\n')).toContain('skill store:');
    expect(envelope.nextActions).toContain('no failures');
    expect(state.syncCalls[0]).toEqual({
      projectRoot: '/tmp/project-x',
      platforms: ['claude-code'],
      dryRun: true,
      reconcileJunctions: true
    });
    expect(result.stdout).toHaveLength(1);
  });

  it('when sync runs without flags in plain mode, should default to cwd and print the store report', async () => {
    // given: a successful result with store entries
    // when: skill sync runs without --project, --platform, --dry-run or --json
    // then: the service receives only projectRoot and stdout prints the store report line
    state.syncResult = makeSyncResult();
    const result = await runCli(['sync', '--project', '/tmp/project-y']);
    expect(result.exitCode).toBe(0);
    expect(state.syncCalls[0]).toEqual({ projectRoot: '/tmp/project-y' });
    expect(result.text).toContain('skill store:');
    expect(result.text).toContain('no failures');
  });

  it('when project is omitted, should pass process.cwd() to the sync service', async () => {
    // given: a successful result with no store entries
    // when: skill sync runs without --project
    // then: the service receives the current working directory
    state.syncResult = makeSyncResult({ entries: null });
    await runCli(['sync']);
    expect(state.syncCalls[0]).toEqual({ projectRoot: process.cwd() });
  });

  it('when the sync service reports failures, should exit 1 and omit the store report', async () => {
    // given: a result with failedCount 1 and no store entries
    // when: skill sync runs with --json
    // then: the envelope mentions the failure hint and carries no store report
    state.syncResult = makeSyncResult({ entries: null, failedCount: 1 });
    const result = await runCli(['sync', '--project', '/tmp/p', '--json']);
    const envelope = JSON.parse(result.text) as { ok: boolean; nextActions: string[] };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(true);
    expect(envelope.nextActions.join('\n')).toContain('failedCount: 1');
    expect(envelope.nextActions.join('\n')).not.toContain('skill store:');
  });

  it('when the sync service throws in JSON mode, should emit SKILL_SYNC_FAILED', async () => {
    // given: runSkillSync rejecting with an error
    // when: skill sync runs with --json
    // then: the fail envelope carries SKILL_SYNC_FAILED and exit code is 1
    state.syncError = new Error('sync exploded');
    const result = await runCli(['sync', '--project', '/tmp/p', '--json']);
    const envelope = JSON.parse(result.text) as { ok: boolean; code: string; message: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SKILL_SYNC_FAILED');
    expect(envelope.message).toBe('sync exploded');
  });

  it('when the sync service throws in human mode, should write SKILL_SYNC_FAILED to stderr', async () => {
    // given: runSkillSync rejecting with an error
    // when: skill sync runs without --json
    // then: stderr names SKILL_SYNC_FAILED and exit code is 1
    state.syncError = new Error('sync exploded');
    const result = await runCli(['sync', '--project', '/tmp/p']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('SKILL_SYNC_FAILED: sync exploded');
  });
});

describe('(integration) real command registration', () => {
  it('when the skill commands are registered, should wire list, doctor and sync options', () => {
    // given: a fresh program and captured io
    // when: registerSkillRegistryCommands registers the skill subcommands
    // then: each subcommand exposes its documented options
    const { io } = makeCapturedIo();
    const program = new Command();
    registerSkillRegistryCommands(program.command('skill'), io);
    const skillCommand = program.commands.find((c) => c.name() === 'skill');
    const list = skillCommand?.commands.find((c) => c.name() === 'list');
    const doctor = skillCommand?.commands.find((c) => c.name() === 'doctor');
    const sync = skillCommand?.commands.find((c) => c.name() === 'sync');
    expect(list?.options.map((o) => o.long)).toEqual(
      expect.arrayContaining(['--include-internal', '--json'])
    );
    expect(doctor?.options.map((o) => o.long)).toContain('--json');
    expect(sync?.options.map((o) => o.long)).toEqual(
      expect.arrayContaining([
        '--platform',
        '--all',
        '--dry-run',
        '--reconcile-junctions',
        '--project',
        '--json'
      ])
    );
  });
});

describe('(a11y) human output wording', () => {
  it('when list prints skills, should align names and print the invocation hint', async () => {
    // given: a single public skill with a description
    // when: skill list runs without --json
    // then: the line is padded to 14 characters and carries the description
    state.skills = [skill('peaks-code', 'Code orchestrator')];
    const result = await runCli(['list']);
    expect(result.text).toContain('  peaks-code    Code orchestrator');
    expect(result.text).toContain('`peaks-sop`');
  });

  it('when sync fails, should include the recovery hint in the envelope', async () => {
    // given: runSkillSync throwing an error
    // when: skill sync runs with --json
    // then: the next action tells the reader to check the message and re-run
    state.syncError = new Error('boom');
    const result = await runCli(['sync', '--project', '/tmp/p', '--json']);
    const envelope = JSON.parse(result.text) as { nextActions: string[] };
    expect(envelope.nextActions).toEqual(['boom']);
  });
});
