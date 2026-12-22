// tests/unit/cli/commands/autonomous-swarm-commands.test.ts
//
// `peaks autonomous-swarm` and `peaks workflow autonomous-swarm`: option
// validation, workspace resolution, planner error mapping, dry-run envelopes
// and both registration surfaces. The planner service is wrapped only so one
// test can inject a thrown error; the real planner runs otherwise.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const sandbox = vi.hoisted(() => ({ home: '' }));
const state = vi.hoisted(() => ({ planThrows: null as unknown }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

vi.mock(
  '../../../../src/services/autonomous-swarm/autonomous-swarm-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/autonomous-swarm/autonomous-swarm-service.js')
      >();
    return {
      ...actual,
      planAutonomousRdSwarm: (input: Parameters<typeof actual.planAutonomousRdSwarm>[0]) => {
        if (state.planThrows !== null) throw state.planThrows;
        return actual.planAutonomousRdSwarm(input);
      }
    };
  }
);

import { ProviderNotConfiguredError } from '../../../../src/services/config/model-routing.js';
import {
  registerAutonomousSwarmCommands,
  runAutonomousSwarmPlan,
  type AutonomousPlanOptions
} from '../../../../src/cli/commands/autonomous-swarm-commands.js';

declareDimensions('tests/unit/cli/commands/autonomous-swarm-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let home: string;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-autonomous-swarm-cmd-');
  home = join(ws.path, 'home');
  mkdirSync(join(home, '.peaks'), { recursive: true });
  sandbox.home = home;
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  state.planThrows = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeWorkspaceConfig(options: { localPath?: string } = {}): void {
  writeFileSync(
    join(home, '.peaks', 'config.json'),
    JSON.stringify({
      version: '2.0.0',
      workspaces: [
        {
          workspaceId: 'ws-1',
          name: 'Workspace One',
          rootPath: ws.path,
          installedCapabilityIds: [],
          ...(options.localPath !== undefined
            ? { artifactStorage: { mode: 'local', localPath: options.localPath } }
            : {})
        }
      ]
    }),
    'utf8'
  );
}

function runPlan(options: AutonomousPlanOptions): {
  text: string;
  stderr: string;
  exitCode: number;
} {
  const { io, captured } = makeCapturedIo();
  runAutonomousSwarmPlan(io, options);
  return {
    text: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

async function runCli(
  args: readonly string[],
  withWorkflow = false
): Promise<{ text: string; stderr: string; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  if (withWorkflow) program.command('workflow');
  registerAutonomousSwarmCommands(program, io);
  await program.parseAsync(args, { from: 'user' });
  return {
    text: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) option validation and planning', () => {
  it('when plan options omit max-workers and dry-run, should use the defaults and emit ok JSON', () => {
    // given: mode code, a change-id and a goal with no max-workers or dry-run
    // when: runAutonomousSwarmPlan runs with --json
    // then: the envelope is ok with the goal package and dry-run autonomy mode
    const result = runPlan({ mode: 'code', changeId: 'swarm-a', goal: 'Build it', json: true });
    const envelope = JSON.parse(result.text) as {
      ok: boolean;
      command: string;
      data: {
        goalPackage: { changeId: string; goal: string };
        autonomyMode: string;
        artifactRoot: string;
        resumeInstructions: { steps: string[] };
      };
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.autonomous');
    expect(envelope.data.goalPackage.changeId).toBe('swarm-a');
    expect(envelope.data.goalPackage.goal).toBe('Build it');
    expect(envelope.data.autonomyMode).toBe('dry-run');
    expect(envelope.data.artifactRoot).toBe('swarm-a/swarm');
    expect(envelope.data.resumeInstructions.steps.length).toBeGreaterThan(0);
  });

  it('when mode is team and json is omitted, should print the human data', () => {
    // given: team mode with an explicit max-workers of 30
    // when: runAutonomousSwarmPlan runs without --json
    // then: stdout carries the data JSON with team mode and the planned goal
    const result = runPlan({
      mode: 'team',
      changeId: 'swarm-b',
      goal: 'Team work',
      maxWorkers: '30'
    });
    expect(result.exitCode).toBe(0);
    expect(result.text).toContain('"mode": "team"');
    expect(result.text).toContain('"autonomyMode": "dry-run"');
    expect(result.text).toContain('"goal": "Team work"');
  });

  it('when dry-run is explicitly disabled, should fail with NON_DRY_RUN_UNSUPPORTED', () => {
    // given: dryRun set to false
    // when: runAutonomousSwarmPlan runs with --json
    // then: the fail envelope names NON_DRY_RUN_UNSUPPORTED and exit code is 1
    const result = runPlan({
      mode: 'code',
      changeId: 'swarm-c',
      goal: 'Build it',
      dryRun: false,
      json: true
    });
    const envelope = JSON.parse(result.text) as {
      ok: boolean;
      code: string;
      message: string;
      nextActions: string[];
    };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NON_DRY_RUN_UNSUPPORTED');
    expect(envelope.message).toBe('Only dry-run planning is supported');
    expect(envelope.nextActions).toContain('Rerun with --dry-run or omit --no-dry-run');
  });

  it('when the mode is unsupported in human mode, should write the failure to stderr', () => {
    // given: an unsupported mode value
    // when: runAutonomousSwarmPlan runs without --json
    // then: stderr names UNSUPPORTED_AUTONOMOUS_MODE and exit code is 1
    const result = runPlan({ mode: 'bogus', changeId: 'swarm-d', goal: 'Build it' });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('UNSUPPORTED_AUTONOMOUS_MODE');
    expect(result.stderr).toContain('Unsupported autonomous mode bogus');
  });

  it('when max-workers is not a positive integer, should fail with INVALID_MAX_WORKERS', () => {
    // given: max-workers values abc and 0
    // when: runAutonomousSwarmPlan runs for each with --json
    // then: each fails with INVALID_MAX_WORKERS and exit code 1
    for (const maxWorkers of ['abc', '0']) {
      process.exitCode = undefined;
      const result = runPlan({
        mode: 'code',
        changeId: 'swarm-e',
        goal: 'Build it',
        maxWorkers,
        json: true
      });
      const envelope = JSON.parse(result.text) as { code: string; message: string };
      expect(result.exitCode).toBe(1);
      expect(envelope.code).toBe('INVALID_MAX_WORKERS');
      expect(envelope.message).toBe('max-workers must be a positive integer');
    }
  });
});

describe('(render) service error envelopes', () => {
  it('when the goal is blank, should map it to INVALID_GOAL', () => {
    // given: a whitespace-only goal
    // when: runAutonomousSwarmPlan runs with --json
    // then: the envelope names INVALID_GOAL and exit code is 1
    const result = runPlan({ mode: 'code', changeId: 'swarm-ok', goal: '   ', json: true });
    const envelope = JSON.parse(result.text) as { code: string; message: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('INVALID_GOAL');
    expect(envelope.message).toContain('Goal must be non-empty');
  });

  it('when the change-id is empty, should label the error change-id-empty', () => {
    // given: an empty change-id string
    // when: runAutonomousSwarmPlan runs with --json
    // then: the envelope carries change-id-empty and a change-id format hint
    const result = runPlan({ mode: 'code', changeId: '', goal: 'Build it', json: true });
    const envelope = JSON.parse(result.text) as { code: string; nextActions: string[] };
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('change-id-empty');
    expect(envelope.nextActions).toContain(
      'Provide a change-id matching [A-Za-z0-9][A-Za-z0-9._-]*'
    );
  });

  it('when the change-id format is invalid, should label the error change-id-format', () => {
    // given: a change-id containing a space
    // when: runAutonomousSwarmPlan runs with --json
    // then: the envelope carries change-id-format and exit code 1
    const result = runPlan({ mode: 'code', changeId: 'bad id', goal: 'Build it', json: true });
    const envelope = JSON.parse(result.text) as { code: string; message: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('change-id-format');
    expect(envelope.message).toContain('does not match');
  });

  it('when the planner throws an unknown error, should emit INTERNAL_ERROR', () => {
    // given: the planner service throwing an unexpected Error
    // when: runAutonomousSwarmPlan runs with --json
    // then: the envelope carries INTERNAL_ERROR with the thrown message
    state.planThrows = new Error('unexpected failure');
    const result = runPlan({ mode: 'code', changeId: 'swarm-f', goal: 'Build it', json: true });
    const envelope = JSON.parse(result.text) as { code: string; message: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('INTERNAL_ERROR');
    expect(envelope.message).toBe('unexpected failure');
  });

  it('when the planner throws a provider error, should emit INVALID_PROVIDERS', () => {
    // given: the planner service throwing ProviderNotConfiguredError
    // when: runAutonomousSwarmPlan runs with --json
    // then: the envelope carries INVALID_PROVIDERS and a configure-provider hint
    state.planThrows = new ProviderNotConfiguredError();
    const result = runPlan({ mode: 'code', changeId: 'swarm-g', goal: 'Build it', json: true });
    const envelope = JSON.parse(result.text) as { code: string; nextActions: string[] };
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('INVALID_PROVIDERS');
    expect(envelope.nextActions.join('\n')).toContain('Configure provider model');
  });

  it('when the planner throws a non-Error value, should still emit an INTERNAL_ERROR envelope', () => {
    // given: the planner service throwing a plain string
    // when: runAutonomousSwarmPlan runs with --json
    // then: the envelope carries INTERNAL_ERROR with the string message
    state.planThrows = 'boom';
    const result = runPlan({ mode: 'code', changeId: 'swarm-h', goal: 'Build it', json: true });
    const envelope = JSON.parse(result.text) as { code: string; message: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('INTERNAL_ERROR');
    expect(envelope.message).toBe('boom');
  });
});

describe('(integration) workspace root resolution and registration', () => {
  it('when a workspace is registered for the path, should resolve its artifact root and plan', () => {
    // given: a user config registering a workspace covering the cwd
    // when: runAutonomousSwarmPlan runs with --json
    // then: the plan still succeeds against the resolved workspace root
    writeWorkspaceConfig({ localPath: join(ws.path, 'artifacts') });
    const result = runPlan({
      mode: 'code',
      changeId: 'swarm-ws',
      goal: 'Workspace plan',
      json: true
    });
    const envelope = JSON.parse(result.text) as { ok: boolean; data: { available: boolean } };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(typeof envelope.data.available).toBe('boolean');
  });

  it('when the workspace has no local artifact path, should fall back to its root artifact directory', () => {
    // given: a registered workspace without an artifactStorage field
    // when: runAutonomousSwarmPlan runs with --json
    // then: the plan succeeds with the default artifact location
    writeWorkspaceConfig();
    const result = runPlan({
      mode: 'code',
      changeId: 'swarm-ws2',
      goal: 'Workspace plan',
      json: true
    });
    const envelope = JSON.parse(result.text) as { ok: boolean };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
  });

  it('when registered without a workflow command, should expose top-level autonomous-swarm', async () => {
    // given: a program with no workflow parent
    // when: registerAutonomousSwarmCommands runs and the CLI parses autonomous-swarm
    // then: the top-level command runs and the envelope is ok
    const result = await runCli([
      'autonomous-swarm',
      '--mode',
      'code',
      '--change-id',
      'cli-a',
      '--goal',
      'Do it',
      '--max-workers',
      '30',
      '--json'
    ]);
    const envelope = JSON.parse(result.text) as { ok: boolean; command: string };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('workflow.autonomous');
  });

  it('when a workflow parent exists, should register under workflow and forward --no-dry-run', async () => {
    // given: a program that already has a workflow command
    // when: registerAutonomousSwarmCommands runs and workflow autonomous-swarm uses --no-dry-run
    // then: the failure envelope is NON_DRY_RUN_UNSUPPORTED and exit code is 1
    const result = await runCli(
      [
        'workflow',
        'autonomous-swarm',
        '--mode',
        'team',
        '--change-id',
        'cli-b',
        '--goal',
        'Do it',
        '--no-dry-run',
        '--json'
      ],
      true
    );
    const envelope = JSON.parse(result.text) as { ok: boolean; code: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NON_DRY_RUN_UNSUPPORTED');
  });

  it('when registered, should wire the documented options on both command surfaces', () => {
    // given: a program with a workflow command
    // when: registerAutonomousSwarmCommands registers the commands
    // then: both surfaces expose the planning options
    const { io } = makeCapturedIo();
    const program = new Command();
    const workflow = program.command('workflow');
    registerAutonomousSwarmCommands(program, io);
    const top = program.commands.find((c) => c.name() === 'autonomous-swarm');
    const nested = workflow.commands.find((c) => c.name() === 'autonomous-swarm');
    const expected = [
      '--mode',
      '--change-id',
      '--goal',
      '--max-workers',
      '--dry-run',
      '--no-dry-run',
      '--json'
    ];
    expect(top?.options.map((o) => o.long)).toEqual(expect.arrayContaining(expected));
    expect(nested?.options.map((o) => o.long)).toEqual(expect.arrayContaining(expected));
    expect(workflow.commands.some((c) => c.name() === 'autonomous')).toBe(false);
  });
});

describe('(a11y) user-facing error guidance', () => {
  it('when the mode is unsupported, should suggest the two supported modes', () => {
    // given: an unsupported mode value
    // when: runAutonomousSwarmPlan runs with --json
    // then: the next action names --mode code or --mode team
    const result = runPlan({ mode: 'bogus', changeId: 'swarm-x', goal: 'g', json: true });
    const envelope = JSON.parse(result.text) as { nextActions: string[] };
    expect(envelope.nextActions).toContain('Use --mode code or --mode team');
  });

  it('when max-workers is invalid, should explain it must be a positive integer', () => {
    // given: a non-numeric max-workers value
    // when: runAutonomousSwarmPlan runs with --json
    // then: the next action tells the caller to use a positive integer
    const result = runPlan({
      mode: 'code',
      changeId: 'swarm-y',
      goal: 'g',
      maxWorkers: 'abc',
      json: true
    });
    const envelope = JSON.parse(result.text) as { nextActions: string[] };
    expect(envelope.nextActions).toContain('Use --max-workers with a positive integer value');
  });
});
