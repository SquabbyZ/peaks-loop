// tests/unit/cli/commands/compact-dry-run-command.test.ts
//
// `peaks compact dry-run` through its registered subcommand: project-root
// resolution, session refusal, phase validation, both result actions
// (compact/skip), and the catch-all failure envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  throwOnRoot: false
}));

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return {
    ...actual,
    resolveCanonicalProjectRoot: (path: string) => {
      if (control.throwOnRoot) throw new Error('root boom');
      return actual.resolveCanonicalProjectRoot(path);
    }
  };
});

import { registerCompactDryRunCommand } from '../../../../src/cli/commands/compact-dry-run-command.js';

declareDimensions('tests/unit/cli/commands/compact-dry-run-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.throwOnRoot = false;
  for (const key of [
    'COMPACT_CONTEXT_THRESHOLD',
    'COMPACT_CONTEXT_INTERVAL',
    'COMPACT_THRESHOLD',
    'PEAKS_CONTEXT_TOKENS',
    'PEAKS_TOOL_CALLS',
    'PEAKS_MODEL_KIND'
  ]) {
    withEnv(key, undefined);
  }
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.throwOnRoot = false;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(withConfigMarker = false): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-compact-dry-run-')));
  roots.push(root);
  if (withConfigMarker) {
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'config.json'), '{"schemaVersion":1}\n', 'utf8');
  }
  return root;
}

async function runDryRun(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerCompactDryRunCommand(program, io);
  await program.parseAsync(['dry-run', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

describe('(a11y) session and phase refusals', () => {
  it('when no session is bound, should refuse with NO_ACTIVE_SESSION and exit 1', async () => {
    // given: a temp project with no session binding
    // when: dry-run runs without --session-id in JSON then text mode
    // then: both report NO_ACTIVE_SESSION and the next action names workspace init
    const project = makeProject();
    const jsonRun = await runDryRun(['--project', project, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('NO_ACTIVE_SESSION');
    expect(envelope.data).toEqual({ projectRoot: project });
    expect(envelope.nextActions).toEqual([`peaks workspace init --project ${project} --json`]);
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const textRun = await runDryRun(['--project', project]);
    expect(textRun.stderrText()).toContain('NO_ACTIVE_SESSION:');
    expect(textRun.stdout).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when only one of --from and --to is given, should refuse with PHASE_PAIR_INCOMPLETE', async () => {
    // given: a project, a session override, and only one phase flag
    // when: dry-run runs with --from alone and then --to alone
    // then: both refuse with the incomplete-pair code and exit 1
    const project = makeProject();
    const fromOnly = await runDryRun([
      '--project',
      project,
      '--session-id',
      'sid-1',
      '--from',
      'research',
      '--json'
    ]);
    const fromEnvelope = envelopeOf(fromOnly);
    expect(fromEnvelope.ok).toBe(false);
    expect(fromEnvelope.code).toBe('PHASE_PAIR_INCOMPLETE');
    expect(fromEnvelope.data).toEqual({ from: 'research' });
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const toOnly = await runDryRun([
      '--project',
      project,
      '--session-id',
      'sid-1',
      '--to',
      'testing',
      '--json'
    ]);
    const toEnvelope = envelopeOf(toOnly);
    expect(toEnvelope.code).toBe('PHASE_PAIR_INCOMPLETE');
    expect(toEnvelope.data).toEqual({ to: 'testing' });
    expect(process.exitCode).toBe(1);
  });

  it('when --from or --to is not a known phase, should refuse with INVALID_PHASE', async () => {
    // given: valid and invalid phase pairs
    // when: dry-run runs with a bogus --from and then a bogus --to
    // then: each refusal names the offending flag and exit 1
    const project = makeProject();
    const badFrom = await runDryRun([
      '--project',
      project,
      '--session-id',
      'sid-1',
      '--from',
      'bogus',
      '--to',
      'testing',
      '--json'
    ]);
    const fromEnvelope = envelopeOf(badFrom);
    expect(fromEnvelope.ok).toBe(false);
    expect(fromEnvelope.code).toBe('INVALID_PHASE');
    expect(fromEnvelope.message).toContain('--from must be one of');
    expect(fromEnvelope.data).toEqual({ from: 'bogus' });
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const badTo = await runDryRun([
      '--project',
      project,
      '--session-id',
      'sid-1',
      '--from',
      'research',
      '--to',
      'bogus',
      '--json'
    ]);
    const toEnvelope = envelopeOf(badTo);
    expect(toEnvelope.code).toBe('INVALID_PHASE');
    expect(toEnvelope.message).toContain('--to must be one of');
    expect(toEnvelope.data).toEqual({ to: 'bogus' });
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) result actions and phase-pair forwarding', () => {
  it('when signals are below threshold, should report action skip and a skip next action', async () => {
    // given: a project, an explicit session, and no usage signals
    // when: dry-run runs with JSON output
    // then: the envelope is ok, action is skip, and the next action says skip
    const project = makeProject();
    const captured = await runDryRun(['--project', project, '--session-id', 'sid-skip', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('compact.dry-run');
    const data = envelope.data as { action: string; recommend: { from: null; to: null } };
    expect(data.action).toBe('skip');
    expect(data.recommend.from).toBeNull();
    expect(data.recommend.to).toBeNull();
    expect(envelope.nextActions).toEqual(['Action=skip: continue without compacting.']);
    expect(process.exitCode).toBe(0);
  });

  it('when context tokens exceed the threshold, should report action compact', async () => {
    // given: a project with an explicit session and a tool-call count at the threshold
    // when: dry-run runs with JSON output
    // then: action is compact and the next action names compact force
    withEnv('PEAKS_TOOL_CALLS', '50');
    const project = makeProject();
    const captured = await runDryRun([
      '--project',
      project,
      '--session-id',
      'sid-compact',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    const data = envelope.data as { action: string; suggest: { shouldSuggest: boolean } };
    expect(data.action).toBe('compact');
    expect(data.suggest.shouldSuggest).toBe(true);
    expect(envelope.nextActions[0]).toContain('Action=compact');
    expect(envelope.nextActions[0]).toContain('peaks compact force');
  });

  it('when a valid phase pair is given, should forward it into the recommendation', async () => {
    // given: a project, a session, and a research-to-planning pair
    // when: dry-run runs with JSON output
    // then: the recommendation echoes both phases and the compact action
    const project = makeProject();
    const captured = await runDryRun([
      '--project',
      project,
      '--session-id',
      'sid-pair',
      '--from',
      'research',
      '--to',
      'planning',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    const data = envelope.data as {
      action: string;
      recommend: { from: string; to: string; shouldCompact: boolean };
    };
    expect(data.recommend.from).toBe('research');
    expect(data.recommend.to).toBe('planning');
    expect(data.recommend.shouldCompact).toBe(true);
    expect(data.action).toBe('compact');
  });
});

describe('(integration) project-root resolution and failure envelope', () => {
  it('when --project is omitted, should resolve the cwd project root both ways', async () => {
    // given: a cwd carrying the project config marker and a cwd without any marker
    // when: dry-run runs without --project and without --session-id in each
    // then: the refusal names the marker root first and the cwd fallback second
    const marked = makeProject(true);
    const markedRun = await withCwd(marked, () => runDryRun(['--json']));
    const markedEnvelope = envelopeOf(markedRun);
    expect(markedEnvelope.code).toBe('NO_ACTIVE_SESSION');
    expect(String(markedEnvelope.data.projectRoot)).toContain('peaks-compact-dry-run-');

    process.exitCode = 0;
    const bare = makeProject(false);
    const bareRun = await withCwd(bare, () => runDryRun(['--json']));
    const bareEnvelope = envelopeOf(bareRun);
    expect(bareEnvelope.code).toBe('NO_ACTIVE_SESSION');
    expect(String(bareEnvelope.data.projectRoot).toLowerCase()).toBe(resolve(bare).toLowerCase());
  });

  it('when project-root resolution throws, should report COMPACT_DRY_RUN_FAILED', async () => {
    // given: resolveCanonicalProjectRoot throwing a plain Error
    // when: dry-run runs with JSON and then with text output
    // then: both report the failure code, message and exit 1
    control.throwOnRoot = true;
    const jsonRun = await runDryRun(['--project', 'whatever', '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('COMPACT_DRY_RUN_FAILED');
    expect(envelope.message).toBe('root boom');
    expect(envelope.nextActions).toEqual([
      'Verify project root, session binding, and phase pair before retrying'
    ]);
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const textRun = await runDryRun(['--project', 'whatever']);
    expect(textRun.stderrText()).toContain('COMPACT_DRY_RUN_FAILED: root boom');
    expect(textRun.stdout).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});
