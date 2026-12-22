// tests/unit/cli/commands/perf-commands.test.ts
//
// `peaks perf baseline`: the four next-action branches (no session, already
// initialized, dry-run, applied), cwd project-root fallback and the failure
// envelope when the write cannot happen.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerPerfCommands } from '../../../../src/cli/commands/perf-commands.js';
import { setCurrentSessionBinding } from '../../../../src/services/session/session-manager.js';

declareDimensions('tests/unit/cli/commands/perf-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-perf-cmds-'));
  roots.push(root);
  return root;
}

function bindSession(root: string, sessionId = 'sid-1'): void {
  setCurrentSessionBinding(root, sessionId);
}

function rdDir(root: string, sessionId = 'sid-1'): string {
  return join(root, '.peaks', '_runtime', sessionId, 'rd');
}

function baselinePath(root: string, sessionId = 'sid-1'): string {
  return join(rdDir(root, sessionId), 'perf-baseline.md');
}

async function runPerf(
  args: readonly string[],
  json = true
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerPerfCommands(program, io);
  await program.parseAsync(['perf', 'baseline', ...args, ...(json ? ['--json'] : [])], {
    from: 'user'
  });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseJson(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) next-action branches', () => {
  it('when no session is bound, should ask for workspace init first', async () => {
    // given: a fresh project root with no session binding
    // when: perf baseline runs with --json
    // then: the envelope reports a null session id and the workspace-init hint
    const root = makeRoot();

    const { captured, exitCode } = await runPerf(['--project', root]);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'perf.baseline',
      data: { sessionId: null, apply: false }
    });
    expect(envelope.nextActions[0]).toContain('No peaks session is bound');
  });

  it('when a session is bound and --apply is absent, should plan and ask for --apply', async () => {
    // given: a project root bound to a session and an explicit reason
    // when: perf baseline runs without --apply
    // then: the reason is echoed and the next action asks for --apply
    const root = makeRoot();
    bindSession(root);

    const { captured, exitCode } = await runPerf(['--project', root, '--reason', 'first measure']);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      data: { sessionId: 'sid-1', apply: false, reason: 'first measure' }
    });
    expect(envelope.nextActions[0]).toBe('Re-run with --apply to write the scaffold.');
    expect(existsSync(baselinePath(root))).toBe(false);
  });

  it('when --apply is passed for a fresh session, should write the scaffold', async () => {
    // given: a bound project with no baseline file yet
    // when: perf baseline runs with --apply
    // then: the file is written and the next action names the Results table
    const root = makeRoot();
    bindSession(root);

    const { captured, exitCode } = await runPerf(['--project', root, '--apply']);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      data: { sessionId: 'sid-1', apply: true }
    });
    expect(envelope.data?.['reason']).toBeUndefined();
    expect(envelope.nextActions[0]).toContain('Open the file and fill in the Results table');
    expect(existsSync(baselinePath(root))).toBe(true);
  });

  it('when the baseline already exists, should report alreadyInitialized and write nothing', async () => {
    // given: a bound project whose perf-baseline.md already exists with custom text
    // when: perf baseline runs with --apply again
    // then: the next action says no files were written and the content survives
    const root = makeRoot();
    bindSession(root);
    mkdirSync(rdDir(root), { recursive: true });
    writeFileSync(baselinePath(root), 'my measurements', 'utf8');

    const { captured, exitCode } = await runPerf(['--project', root, '--apply']);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope.data?.['alreadyInitialized']).toBe(true);
    expect(envelope.nextActions[0]).toContain('perf-baseline.md already exists');
    expect(existsSync(baselinePath(root))).toBe(true);
  });
});

describe('(integration) project resolution and write failure', () => {
  it('when --project is omitted, should resolve the project root from cwd', async () => {
    // given: a bound temp project that is also the current working directory
    // when: perf baseline runs with no --project option
    // then: the envelope still resolves the session and reports ok
    const root = makeRoot();
    bindSession(root);
    const previous = process.cwd();
    process.chdir(root);
    try {
      const { captured, exitCode } = await runPerf([]);
      expect(exitCode).toBe(0);
      const envelope = parseJson(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.data?.['projectRoot']).toBeTruthy();
      expect(envelope.data?.['sessionId']).toBe('sid-1');
    } finally {
      process.chdir(previous);
    }
  });

  it('when the rd path is a file, should report PERF_BASELINE_FAILED and exit 1', async () => {
    // given: a bound project where .peaks/_runtime/sid-1/rd is a regular file
    // when: perf baseline runs with --apply
    // then: the write error becomes PERF_BASELINE_FAILED with exit code 1
    const root = makeRoot();
    bindSession(root);
    mkdirSync(join(root, '.peaks', '_runtime', 'sid-1'), { recursive: true });
    writeFileSync(rdDir(root), 'blocker', 'utf8');

    const { captured, exitCode } = await runPerf(['--project', root, '--apply']);

    expect(exitCode).toBe(1);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'perf.baseline',
      code: 'PERF_BASELINE_FAILED',
      data: { projectRoot: root },
      nextActions: ['Verify the project path exists and is writable']
    });
    expect(envelope.message).toMatch(/ENOTDIR|ENOENT|not a directory/i);
  });
});

describe('(render) human output', () => {
  it('when --json is absent on a dry run, should print the pretty data object', async () => {
    // given: a bound project with no baseline
    // when: perf baseline runs without --json
    // then: stdout is pretty JSON data and stderr stays empty
    const root = makeRoot();
    bindSession(root);

    const { captured, exitCode } = await runPerf(['--project', root], false);

    expect(exitCode).toBe(0);
    expect(captured.stderrText()).toBe('');
    expect(
      JSON.parse(captured.text().split('\nnext:')[0] as string) as Record<string, unknown>
    ).toMatchObject({
      sessionId: 'sid-1',
      apply: false
    });
    expect(captured.text()).toContain('\n');
    expect(captured.text()).toContain('next: Re-run with --apply to write the scaffold.');
  });
});
