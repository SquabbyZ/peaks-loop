// tests/unit/cli/commands/workflow-autonomous-resume-init-actions.test.ts
//
// `peaks workflow autonomous-resume init` handler and option builder:
// project validation, preview/apply artifact writes, failure mapping and
// JSON vs text rendering.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/workflow-autonomous-resume-init-actions.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  resumeCalls: [] as unknown[],
  resumeResult: {} as unknown,
  resumeError: null as unknown
}));

vi.mock('../../../../src/services/workflow/autonomous-resume-writer.js', () => ({
  writeAutonomousResumeArtifacts: async (request: unknown) => {
    control.resumeCalls.push(request);
    if (control.resumeError !== null) throw control.resumeError;
    return control.resumeResult;
  }
}));

import {
  addAutonomousResumeInitOptions,
  runAutonomousResumeInit
} from '../../../../src/cli/commands/workflow-swarm-actions.js';
import type { AutonomousResumeInitOptions } from '../../../../src/cli/commands/workflow-plan-helpers.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: string | number | null | undefined;

async function runResume(
  options: AutonomousResumeInitOptions
): Promise<{ captured: CapturedIo; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  process.exitCode = 0;
  try {
    await runAutonomousResumeInit(io, options);
    const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
    return { captured, exitCode };
  } finally {
    process.exitCode = savedExitCode;
  }
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.resumeCalls.length = 0;
  control.resumeError = null;
  control.resumeResult = { applied: false, files: [] };
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

describe('(behavior) autonomous resume init', () => {
  it('when the project is empty or whitespace, should fail without writing artifacts', async () => {
    // given: one empty project path and one whitespace-only project path
    // when: runAutonomousResumeInit runs for each
    // then: both fail AUTONOMOUS_RESUME_INIT_FAILED and never call the writer
    const empty = await runResume({ goal: 'g', project: '', json: true });
    expect(empty.exitCode).toBe(1);
    expect(envelopeOf(empty.captured)).toMatchObject({
      ok: false,
      command: 'autonomous-resume.init',
      code: 'AUTONOMOUS_RESUME_INIT_FAILED',
      message: 'Project path must be non-empty',
      nextActions: ['Use a non-empty goal and a writable project path']
    });

    const blank = await runResume({ goal: 'g', project: '   ', json: true });
    expect(blank.exitCode).toBe(1);
    expect(envelopeOf(blank.captured).code).toBe('AUTONOMOUS_RESUME_INIT_FAILED');
    expect(control.resumeCalls).toHaveLength(0);
  });

  it('when --apply is passed, should write artifacts and report the applied paths', async () => {
    // given: the writer returns applied true with two artifact files
    // when: runAutonomousResumeInit runs with apply true
    // then: the writer receives apply true and the envelope lists the paths
    control.resumeResult = {
      applied: true,
      files: [
        { path: '/tmp/goal.json', content: '{}' },
        { path: '/tmp/plan.json', content: '{}' }
      ]
    };

    const { captured, exitCode } = await runResume({
      goal: 'ship',
      project: '/tmp/proj',
      apply: true,
      json: true
    });

    expect(exitCode).toBe(0);
    expect(control.resumeCalls).toEqual([
      {
        sessionId: 'session-default',
        goal: 'ship',
        artifactWorkspacePath: '/tmp/proj',
        apply: true
      }
    ]);
    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      command: 'autonomous-resume.init',
      data: { applied: true, files: ['/tmp/goal.json', '/tmp/plan.json'] },
      nextActions: [
        'Run peaks workflow autonomous --goal "<goal>" --json to verify resumePlan.status'
      ]
    });
  });

  it('when --apply is omitted, should preview without writing and advise --apply', async () => {
    // given: the writer returns applied false with one preview file
    // when: runAutonomousResumeInit runs without apply
    // then: the writer receives apply false and the envelope asks for --apply
    control.resumeResult = {
      applied: false,
      files: [{ path: '/tmp/goal.json', content: '{}' }]
    };

    const { captured, exitCode } = await runResume({
      goal: 'g',
      project: '/tmp/proj',
      json: true
    });

    expect(exitCode).toBe(0);
    expect(control.resumeCalls[0]).toMatchObject({ apply: false });
    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      data: { applied: false, files: ['/tmp/goal.json'] },
      nextActions: ['Re-run with --apply to write the resume scaffold to disk']
    });
  });

  it('when the writer throws, should fail AUTONOMOUS_RESUME_INIT_FAILED', async () => {
    // given: writeAutonomousResumeArtifacts rejects with an Error
    // when: runAutonomousResumeInit runs in JSON mode
    // then: the failure envelope carries the message and the recover hint
    control.resumeError = new Error('disk full');

    const { captured, exitCode } = await runResume({
      goal: 'g',
      project: '/tmp/proj',
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'autonomous-resume.init',
      code: 'AUTONOMOUS_RESUME_INIT_FAILED',
      message: 'disk full',
      nextActions: ['Use a non-empty goal and a writable project path']
    });
  });
});

describe('(integration) autonomous resume init option builder', () => {
  it('when addAutonomousResumeInitOptions is used, should register flags and parse defaults', () => {
    // given: two Commands built by addAutonomousResumeInitOptions
    // when: one parses only goal/project and one also passes --apply --json
    // then: the minimal call omits apply and json while the full call sets both
    const minimal = addAutonomousResumeInitOptions(new Command('init'));
    minimal.parse(['--goal', 'ship', '--project', '/tmp/p'], { from: 'user' });
    expect(minimal.description()).toContain('autonomous resume artifact scaffold');
    expect(minimal.options.some((option) => option.long === '--apply')).toBe(true);
    expect(minimal.opts()).toMatchObject({ goal: 'ship', project: '/tmp/p' });
    expect('apply' in minimal.opts()).toBe(false);

    const full = addAutonomousResumeInitOptions(new Command('init-full'));
    full.parse(['--goal', 'g', '--project', '/p', '--apply', '--json'], { from: 'user' });
    expect(full.opts()).toMatchObject({
      goal: 'g',
      project: '/p',
      apply: true,
      json: true
    });
  });
});

describe('(render) human-readable resume init output', () => {
  it('when resume init previews without --json, should print data and next action', async () => {
    // given: a preview result with no applied files
    // when: runAutonomousResumeInit runs without the json flag
    // then: stdout carries the data JSON and the --apply next line
    control.resumeResult = { applied: false, files: [] };

    const { captured, exitCode } = await runResume({ goal: 'g', project: '/tmp/proj' });

    expect(exitCode).toBe(0);
    const text = captured.stdout.join('\n');
    expect(text).toContain('"applied": false');
    expect(text).toContain('next: Re-run with --apply to write the resume scaffold to disk');
    expect(captured.stderr).toEqual([]);
  });
});

describe('(a11y) human-readable resume init failure', () => {
  it('when resume init fails without --json, should print the failure on stderr', async () => {
    // given: a writer failure and no JSON flag
    // when: runAutonomousResumeInit runs
    // then: stderr carries the error code, message and hint
    control.resumeError = new Error('disk full');

    const { captured, exitCode } = await runResume({ goal: 'g', project: '/tmp/proj' });

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('AUTONOMOUS_RESUME_INIT_FAILED: disk full');
    expect(captured.stderrText()).toContain('- Use a non-empty goal and a writable project path');
  });
});
