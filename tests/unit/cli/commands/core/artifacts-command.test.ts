// tests/unit/cli/commands/core/artifacts-command.test.ts
//
// `peaks artifacts status|init|sync|workspace|setup` through the registered
// Commander surface: JSON and text rendering, default dry-run flags, option
// forwarding, provider/step validation refusals and unsupported non-dry-run
// exits. The artifact services are mocked so only the command layer runs.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../../_setup/io.js';

const control = vi.hoisted(() => ({
  initOptions: [] as Array<Record<string, unknown>>,
  statusResult: { mode: 'remote-first' } as Record<string, unknown>,
  planSyncArgs: [] as Array<{ workspace: string | undefined; dryRun: boolean }>,
  syncResult: { plannedCommands: [] } as Record<string, unknown>,
  workspaceArgs: [] as Array<string | undefined>,
  workspaceResult: { configured: false } as Record<string, unknown>,
  setupResult: {
    step: 'detect',
    guidance: ['Step 1: detect']
  } as Record<string, unknown>
}));

vi.mock('../../../../../src/services/artifacts/artifact-service.js', () => ({
  createArtifactInitPlan: (options: Record<string, unknown>) => {
    control.initOptions.push(options);
    return { planned: true, ...options };
  },
  getArtifactStatus: () => control.statusResult,
  createGuidedArtifactSetup: () => ({ ...control.setupResult })
}));

vi.mock('../../../../../src/services/artifacts/workspace-service.js', () => ({
  planArtifactSync: (workspace: string | undefined, dryRun: boolean) => {
    control.planSyncArgs.push({ workspace, dryRun });
    return control.syncResult;
  },
  getArtifactWorkspaceStatus: (workspace: string | undefined) => {
    control.workspaceArgs.push(workspace);
    return control.workspaceResult;
  }
}));

import { registerArtifactsCommand } from '../../../../../src/cli/commands/core/artifacts-command.js';

declareDimensions('tests/unit/cli/commands/core/artifacts-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions?: string[];
};

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.initOptions = [];
  control.planSyncArgs = [];
  control.workspaceArgs = [];
  control.statusResult = { mode: 'remote-first' };
  control.syncResult = { plannedCommands: ['plan'] };
  control.workspaceResult = { configured: false };
  control.setupResult = { step: 'detect', guidance: ['Step 1: detect'] };
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function runArtifacts(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerArtifactsCommand(program, io);
  process.exitCode = 0;
  await program.parseAsync(['artifacts', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(render) status and workspace envelopes', () => {
  it('when status runs in json and text modes, should print the service status both ways', async () => {
    // given: a status service result
    // when: artifacts status runs with --json and then without it
    // then: the JSON envelope carries the command and the text mode prints the data
    const jsonRun = await runArtifacts(['status', '--json']);
    expect(jsonRun.exitCode).toBe(0);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: true,
      command: 'artifacts.status',
      data: { mode: 'remote-first' }
    });

    const textRun = await runArtifacts(['status']);
    expect(textRun.exitCode).toBe(0);
    expect(JSON.parse(textRun.captured.text())).toEqual({ mode: 'remote-first' });
  });

  it('when workspace runs with and without an id, should forward the id and render both modes', async () => {
    // given: a workspace status service result
    // when: artifacts workspace runs with no id, with an id, and without JSON
    // then: undefined then the explicit id reach the service and both outputs show the result
    control.workspaceResult = { configured: true, workspaceId: 'ws-1' };
    const bare = await runArtifacts(['workspace', '--json']);
    expect(envelopeOf(bare.captured)).toMatchObject({
      ok: true,
      command: 'artifacts.workspace',
      data: { configured: true, workspaceId: 'ws-1' }
    });
    const explicit = await runArtifacts(['workspace', '--workspace', 'ws-1', '--json']);
    expect(envelopeOf(explicit.captured).ok).toBe(true);
    expect(control.workspaceArgs).toEqual([undefined, 'ws-1']);

    const text = await runArtifacts(['workspace']);
    expect(JSON.parse(text.captured.text())).toEqual({ configured: true, workspaceId: 'ws-1' });
  });
});

describe('(behavior) init plan forwarding', () => {
  it('when init runs with valid providers, should forward defaults and overrides', async () => {
    // given: github and gitlab providers with default and explicit paths
    // when: artifacts init runs in JSON mode
    // then: the init plan receives the parsed provider, name, path and dry-run true
    const github = await runArtifacts(['init', '--provider', 'github', '--name', 'repo', '--json']);
    expect(envelopeOf(github.captured)).toMatchObject({
      ok: true,
      command: 'artifacts.init',
      data: { planned: true, provider: 'github', name: 'repo' }
    });
    expect(control.initOptions[0]).toEqual({
      provider: 'github',
      name: 'repo',
      localPath: '.peaks-artifacts',
      dryRun: true
    });

    const gitlab = await runArtifacts([
      'init',
      '--provider',
      'gitlab',
      '--name',
      'other',
      '--path',
      'custom/path',
      '--json'
    ]);
    expect(envelopeOf(gitlab.captured).ok).toBe(true);
    expect(control.initOptions[1]).toEqual({
      provider: 'gitlab',
      name: 'other',
      localPath: 'custom/path',
      dryRun: true
    });

    const text = await runArtifacts(['init', '--provider', 'github', '--name', 'repo']);
    expect(JSON.parse(text.captured.text())).toMatchObject({ planned: true, name: 'repo' });
  });

  it('when sync runs with and without a workspace, should plan with dryRun true', async () => {
    // given: a sync plan service result
    // when: artifacts sync runs bare, with --workspace, and without JSON
    // then: planArtifactSync receives undefined then the id, always dry-run
    const bare = await runArtifacts(['sync', '--json']);
    expect(envelopeOf(bare.captured)).toMatchObject({
      ok: true,
      command: 'artifacts.sync',
      data: { plannedCommands: ['plan'] }
    });
    const explicit = await runArtifacts(['sync', '--workspace', 'ws-9', '--json']);
    expect(envelopeOf(explicit.captured).ok).toBe(true);
    expect(control.planSyncArgs).toEqual([
      { workspace: undefined, dryRun: true },
      { workspace: 'ws-9', dryRun: true }
    ]);

    const text = await runArtifacts(['sync']);
    expect(JSON.parse(text.captured.text())).toEqual({ plannedCommands: ['plan'] });
  });
});

describe('(integration) setup step selection', () => {
  it('when setup runs without or with a valid step, should return the setup with that step', async () => {
    // given: a detect-step setup result from the service
    // when: artifacts setup runs bare, with --step validate, and without JSON
    // then: the returned step is detect by default and validate when requested
    const bare = await runArtifacts(['setup', '--json']);
    expect(envelopeOf(bare.captured)).toMatchObject({
      ok: true,
      command: 'artifacts.setup',
      data: { step: 'detect' }
    });

    const validate = await runArtifacts(['setup', '--step', 'validate', '--json']);
    expect(envelopeOf(validate.captured).data.step).toBe('validate');

    const text = await runArtifacts(['setup', '--step', 'complete']);
    expect(JSON.parse(text.captured.text())).toMatchObject({ step: 'complete' });
  });
});

describe('(a11y) refusals and non-dry-run exits', () => {
  it('when the provider is unsupported, should refuse with UNSUPPORTED_ARTIFACT_PROVIDER in both modes', async () => {
    // given: an unknown artifact provider
    // when: artifacts init runs with and without --json
    // then: both report the code, the provider in the message and exit 1
    const jsonRun = await runArtifacts([
      'init',
      '--provider',
      'bitbucket',
      '--name',
      'repo',
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'artifacts.init',
      code: 'UNSUPPORTED_ARTIFACT_PROVIDER',
      message: 'Unsupported provider bitbucket',
      nextActions: ['Use --provider github or --provider gitlab']
    });
    expect(control.initOptions).toEqual([]);

    const textRun = await runArtifacts(['init', '--provider', 'bitbucket', '--name', 'repo']);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stderrText()).toContain('UNSUPPORTED_ARTIFACT_PROVIDER:');
    expect(textRun.captured.stderrText()).toContain('- Use --provider github or --provider gitlab');
  });

  it('when --no-dry-run is passed to init or sync, should refuse as unsupported and exit 1', async () => {
    // given: --no-dry-run on both commands
    // when: each runs with --json and then without it
    // then: every run is UNSUPPORTED_NON_DRY_RUN with exit code 1 and no service call
    const initJson = await runArtifacts([
      'init',
      '--provider',
      'github',
      '--name',
      'repo',
      '--no-dry-run',
      '--json'
    ]);
    expect(initJson.exitCode).toBe(1);
    expect(envelopeOf(initJson.captured)).toMatchObject({
      ok: false,
      command: 'artifacts.init',
      code: 'UNSUPPORTED_NON_DRY_RUN',
      message: 'Only dry-run planning is supported'
    });
    const initText = await runArtifacts([
      'init',
      '--provider',
      'github',
      '--name',
      'repo',
      '--no-dry-run'
    ]);
    expect(initText.exitCode).toBe(1);
    expect(initText.captured.stderrText()).toContain('UNSUPPORTED_NON_DRY_RUN:');

    const syncJson = await runArtifacts(['sync', '--no-dry-run', '--json']);
    expect(syncJson.exitCode).toBe(1);
    expect(envelopeOf(syncJson.captured)).toMatchObject({
      ok: false,
      command: 'artifacts.sync',
      code: 'UNSUPPORTED_NON_DRY_RUN'
    });
    const syncText = await runArtifacts(['sync', '--no-dry-run']);
    expect(syncText.exitCode).toBe(1);
    expect(syncText.captured.stderrText()).toContain('UNSUPPORTED_NON_DRY_RUN:');
    expect(control.initOptions).toEqual([]);
    expect(control.planSyncArgs).toEqual([]);
  });

  it('when the setup step is invalid, should refuse with INVALID_ARTIFACT_SETUP_STEP in both modes', async () => {
    // given: an unknown setup step
    // when: artifacts setup runs with and without --json
    // then: both report the invalid step, list the valid steps and exit 1
    const jsonRun = await runArtifacts(['setup', '--step', 'bogus', '--json']);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'artifacts.setup',
      code: 'INVALID_ARTIFACT_SETUP_STEP',
      message: 'Invalid artifact setup step bogus',
      nextActions: ['Use one of: detect, configure, validate, complete']
    });

    const textRun = await runArtifacts(['setup', '--step', 'bogus']);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stderrText()).toContain('INVALID_ARTIFACT_SETUP_STEP:');
    expect(textRun.captured.stderrText()).toContain(
      '- Use one of: detect, configure, validate, complete'
    );
  });
});
