// tests/unit/cli/commands/code-orchestrator-can-do-command.test.ts
//
// Coverage for `peaks code orchestrator-can-do`: probe verdict rendering,
// hard-blocked and non-source slices, missing slice-spec, probe failures, the
// project-root fallback and every race-lane routing outcome.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerCodeOrchestratorCanDoCommand } from '../../../../src/cli/commands/code-orchestrator-can-do.js';

declareDimensions('tests/unit/cli/commands/code-orchestrator-can-do-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const __probes = vi.hoisted(() => ({
  subAgent: true,
  ratio: 0.2,
  source: 'mock-probe',
  throwError: false
}));

type ServiceModule = typeof import('../../../../src/services/code/orchestrator-can-do.js');

vi.mock('../../../../src/services/code/orchestrator-can-do.js', async (importOriginal) => {
  const actual = await importOriginal<ServiceModule>();
  return {
    ...actual,
    probeSubAgentAvailable: async (): Promise<boolean> => {
      if (__probes.throwError) throw new Error('probe exploded');
      return __probes.subAgent;
    },
    probeContextRatio: async (): Promise<{ ratio: number; source: string }> => {
      if (__probes.throwError) throw new Error('probe exploded');
      return { ratio: __probes.ratio, source: __probes.source };
    }
  };
});

const ws = withTmpWorkspacePerTest('peaks-orch-can-do-');

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  __probes.subAgent = true;
  __probes.ratio = 0.2;
  __probes.source = 'mock-probe';
  __probes.throwError = false;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

type CanDoEnvelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: {
    canDoInSession?: boolean;
    blockers?: string[];
    warnings?: string[];
    suggestions?: string[];
    contextRatio?: number;
    raceVerdict?: {
      lane: string;
      mustHandoff: boolean;
      parallelWriteEligible: boolean;
      exceeded: string[];
    };
  };
  nextActions: string[];
};

async function runOrch(
  args: readonly string[],
  project?: string
): Promise<{ envelope: CanDoEnvelope; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerCodeOrchestratorCanDoCommand(program, io);
  const full = ['orchestrator-can-do', ...args];
  if (project !== undefined) full.push('--project', project);
  await program.parseAsync(full, { from: 'user' });
  return {
    envelope: JSON.parse(captured.text()) as CanDoEnvelope,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function verdictLine(envelope: CanDoEnvelope): string {
  return envelope.nextActions.find((line) => line.startsWith('verdict:')) ?? '';
}

describe('(behavior) standard probe verdicts', () => {
  it('when source code is touched and sub-agent is available, should suggest dispatch and exit 0', async () => {
    // given: probes report sub-agent available and a low context ratio
    // when:  orchestrator-can-do runs for a .ts slice
    // then:  the verdict is canDo and a dispatch suggestion is printed
    const { envelope, exitCode } = await runOrch(
      ['--slice-spec', 'update parser.ts logic', '--peaks-bin', '/fake/peaks', '--json'],
      ws().path
    );
    expect(envelope.ok).toBe(true);
    expect(envelope.data.canDoInSession).toBe(true);
    expect(envelope.data.suggestions?.join(' ')).toContain('peaks sub-agent dispatch rd');
    expect(exitCode).toBe(0);
    const summary = verdictLine(envelope);
    expect(summary).toContain('canDoInSession=true');
    expect(summary).toContain('q1=src[Y]');
    expect(summary).toContain('q1=hard-block[N]');
    expect(summary).not.toContain('?');
  });

  it('when the slice mentions a hard-blocked path, should report blockers and exit 1', async () => {
    // given: a slice spec naming src/
    // when:  orchestrator-can-do runs
    // then:  canDo is false, the blocker names sub-agent dispatch and exit is 1
    const { envelope, exitCode } = await runOrch(
      ['--slice-spec', 'edit src/foo.ts', '--json'],
      ws().path
    );
    expect(envelope.ok).toBe(true);
    expect(envelope.data.canDoInSession).toBe(false);
    expect(envelope.data.blockers?.join(' ')).toContain('requires-sub-agent-dispatch');
    expect(exitCode).toBe(1);
    const summary = verdictLine(envelope);
    expect(summary).toContain('canDoInSession=false');
    expect(summary).toContain('q1=hard-block[Y]');
  });

  it('when the slice touches no source, should add the non-source suggestion', async () => {
    // given: a documentation-only slice spec
    // when:  orchestrator-can-do runs
    // then:  canDo is true and the non-source suggestion is present
    const { envelope } = await runOrch(
      ['--slice-spec', 'write documentation notes', '--json'],
      ws().path
    );
    expect(envelope.data.canDoInSession).toBe(true);
    expect(envelope.data.suggestions?.join(' ')).toContain('non-source-code slice');
    const summary = verdictLine(envelope);
    expect(summary).toContain('q1=src[N]');
    expect(summary).toContain('q2=subagent[Y]');
    expect(summary).toContain('q3=user-decision[N]');
  });

  it('when the sub-agent probe is unavailable, should block the session and exit 1', async () => {
    // given: the probe reports sub-agent unavailable
    // when:  orchestrator-can-do runs
    // then:  the blocker names dispatch unavailability and exit is 1
    __probes.subAgent = false;
    const { envelope, exitCode } = await runOrch(
      ['--slice-spec', 'write documentation notes', '--json'],
      ws().path
    );
    expect(envelope.data.canDoInSession).toBe(false);
    expect(envelope.data.blockers?.join(' ')).toContain('sub-agent dispatch unavailable');
    expect(exitCode).toBe(1);
  });

  it('when the probe reports decision keywords, should warn without blocking', async () => {
    // given: a slice spec containing a decision keyword
    // when:  orchestrator-can-do runs
    // then:  the warning is present and canDo remains true
    __probes.ratio = 0.9;
    const { envelope } = await runOrch(
      ['--slice-spec', 'choose a design approach', '--json'],
      ws().path
    );
    expect(envelope.data.canDoInSession).toBe(true);
    expect(envelope.data.warnings?.join(' ')).toContain('decision keywords');
    expect(envelope.data.suggestions?.join(' ')).toContain('peaks code auto-compact');
  });
});

describe('(behavior) error envelopes', () => {
  it('when --slice-spec is omitted, should fail MISSING_SLICE_SPEC with guidance', async () => {
    // given: no slice-spec option
    // when:  orchestrator-can-do runs
    // then:  it fails MISSING_SLICE_SPEC and tells the caller to pass --slice-spec
    const { envelope, exitCode } = await runOrch(['--json'], ws().path);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('MISSING_SLICE_SPEC');
    expect(envelope.nextActions.join(' ')).toContain('Pass --slice-spec');
    expect(exitCode).toBe(1);
  });

  it('when a probe throws unexpectedly, should fail PROBE_FAILED with the error message', async () => {
    // given: the mocked probe rejecting with a plain error
    // when:  orchestrator-can-do runs
    // then:  it prints PROBE_FAILED and exit 1
    __probes.throwError = true;
    const { envelope, exitCode } = await runOrch(
      ['--slice-spec', 'write documentation notes', '--json'],
      ws().path
    );
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PROBE_FAILED');
    expect(envelope.message).toBe('probe exploded');
    expect(envelope.nextActions.join(' ')).toContain('Verify --slice-spec is non-empty');
    expect(exitCode).toBe(1);
  });
});

describe('(integration) project-root fallback', () => {
  it('when --project is omitted and cwd has a git marker, should resolve the root from cwd', async () => {
    // given: a temp workspace with .git and no --project flag
    // when:  orchestrator-can-do runs for a source-touching slice
    // then:  the dispatch suggestion names the discovered workspace root
    mkdirSync(join(ws().path, '.git'), { recursive: true });
    const { envelope } = await runOrch(['--slice-spec', 'update parser.ts', '--json']);
    const joined = (envelope.data.suggestions ?? []).join(' ').replace(/\\/g, '/');
    expect(joined).toContain(ws().path.replace(/\\/g, '/'));
  });

  it('when --project is omitted and no marker exists, should fall back to process.cwd()', async () => {
    // given: an empty temp workspace and no --project flag
    // when:  orchestrator-can-do runs for a source-touching slice
    // then:  the dispatch suggestion names the cwd
    const { envelope } = await runOrch(['--slice-spec', 'update parser.ts', '--json']);
    const joined = (envelope.data.suggestions ?? []).join(' ').replace(/\\/g, '/');
    expect(joined).toContain(ws().path.replace(/\\/g, '/'));
  });
});

describe('(behavior) race-lane probe', () => {
  it('when --lane race stays under every threshold, should stay in the race lane', async () => {
    // given: small counts and no risk surfaces
    // when:  orchestrator-can-do runs with --lane race
    // then:  the verdict does not hand off and the next action says to stay
    const { envelope, exitCode } = await runOrch(
      ['--lane', 'race', '--race-subtasks', '1', '--race-files', '2', '--race-risk', '', '--json'],
      ws().path
    );
    expect(envelope.ok).toBe(true);
    expect(envelope.data.raceVerdict).toMatchObject({
      lane: 'race',
      mustHandoff: false,
      parallelWriteEligible: false
    });
    expect(envelope.nextActions[0]).toContain('no race threshold crossed');
    expect(exitCode).toBe(0);
  });

  it('when --lane race crosses only size thresholds, should suggest parallel-write dispatch', async () => {
    // given: subtasks at the cap and files at the cap with no risk surface
    // when:  orchestrator-can-do runs with --lane race
    // then:  the verdict is parallel-write eligible with a file-set dispatch hint
    const { envelope } = await runOrch(
      ['--lane', 'race', '--race-subtasks', '5', '--race-files', '12', '--race-risk', '', '--json'],
      ws().path
    );
    expect(envelope.data.raceVerdict?.mustHandoff).toBe(true);
    expect(envelope.data.raceVerdict?.parallelWriteEligible).toBe(true);
    expect(envelope.nextActions[0]).toContain('file-set dispatch');
  });

  it('when --lane race hits a risk surface, should suggest handing off to peaks-code', async () => {
    // given: a risk surface hit with small counts
    // when:  orchestrator-can-do runs with --lane race
    // then:  the verdict is not parallel-write eligible and hands off
    const { envelope } = await runOrch(
      [
        '--lane',
        'race',
        '--race-subtasks',
        '1',
        '--race-files',
        '1',
        '--race-risk',
        'auth',
        '--json'
      ],
      ws().path
    );
    expect(envelope.data.raceVerdict?.mustHandoff).toBe(true);
    expect(envelope.data.raceVerdict?.parallelWriteEligible).toBe(false);
    expect(envelope.nextActions[0]).toContain('hand off to peaks-code');
  });

  it('when --lane is unsupported, should fail UNSUPPORTED_LANE with the lane hint', async () => {
    // given: an unknown lane name
    // when:  orchestrator-can-do runs with --lane turbo
    // then:  it fails UNSUPPORTED_LANE and exits 1
    const { envelope, exitCode } = await runOrch(['--lane', 'turbo', '--json'], ws().path);
    expect(envelope.code).toBe('UNSUPPORTED_LANE');
    expect(envelope.nextActions[0]).toContain('Omit --lane for the standard probe');
    expect(exitCode).toBe(1);
  });

  it('when --lane race omits required inputs, should fail MISSING_RACE_INPUTS with the flag hint', async () => {
    // given: --lane race with no files or risk flags
    // when:  orchestrator-can-do runs
    // then:  it fails MISSING_RACE_INPUTS and lists the needed flags
    const { envelope, exitCode } = await runOrch(
      ['--lane', 'race', '--race-subtasks', '1', '--json'],
      ws().path
    );
    expect(envelope.code).toBe('MISSING_RACE_INPUTS');
    expect(envelope.nextActions[0]).toContain('--race-subtasks');
    expect(envelope.message).toContain('--race-files');
    expect(exitCode).toBe(1);
  });

  it('when --lane race receives an invalid risk surface, should fail INVALID_RACE_INPUT', async () => {
    // given: an unknown risk surface token
    // when:  orchestrator-can-do runs with --lane race
    // then:  it fails INVALID_RACE_INPUT with the input grammar hint
    const { envelope, exitCode } = await runOrch(
      [
        '--lane',
        'race',
        '--race-subtasks',
        '1',
        '--race-files',
        '1',
        '--race-risk',
        'bogus',
        '--json'
      ],
      ws().path
    );
    expect(envelope.code).toBe('INVALID_RACE_INPUT');
    expect(envelope.nextActions[0]).toContain('non-negative integers');
    expect(exitCode).toBe(1);
  });
});

describe('(render) summary line', () => {
  it('when the verdict is printed, should include the thresholds and ratio', async () => {
    // given: a non-source slice with a low ratio
    // when:  orchestrator-can-do runs
    // then:  the summary line carries the red-line and pre-compact constants
    const { envelope } = await runOrch(
      ['--slice-spec', 'write documentation notes', '--json'],
      ws().path
    );
    const summary = verdictLine(envelope);
    expect(summary).toContain('q4=ratio=0.20');
    expect(summary).toContain('red-line 0.95');
    expect(summary).toContain('pre-compact 0.85');
    expect(envelope.data.contextRatio).toBe(0.2);
  });
});

describe('(a11y) next-action guidance', () => {
  it('when the verdict is canDo, should tell the caller to carry on', async () => {
    // given: a non-source slice with probes healthy
    // when:  orchestrator-can-do runs
    // then:  the human-readable line states the session can run the slice
    const { envelope } = await runOrch(
      ['--slice-spec', 'write documentation notes', '--json'],
      ws().path
    );
    expect(envelope.nextActions.join('\n')).toContain('canDoInSession=true');
  });
});
