// tests/unit/cli/commands/release-hotfix-command.test.ts
//
// `peaks release hotfix <version>`: success with and without an active release,
// the staged-changeset refusal in JSON and human mode, and the HOTFIX_FAILED
// branch (driven through a delegating release-state mock).
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({ errorHotfix: null as string | null }));

vi.mock('../../../../src/services/release/release-state.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/release/release-state.js')>();
  return {
    ...actual,
    hotfixRelease: (...args: Parameters<typeof actual.hotfixRelease>) => {
      if (control.errorHotfix !== null) return { error: control.errorHotfix };
      return actual.hotfixRelease(...args);
    }
  };
});

import { registerReleaseHotfixCommand } from '../../../../src/cli/commands/release-hotfix-command.js';
import {
  readReleaseState,
  writeReleaseState
} from '../../../../src/services/release/release-state.js';

declareDimensions('tests/unit/cli/commands/release-hotfix-command.test.ts', [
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

const T0 = '2026-12-22T00:00:00.000Z';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-release-hotfix-'));
  roots.push(root);
  return root;
}

function seedActive(root: string, version: string, stage: 'canary-50'): void {
  writeReleaseState(root, {
    version: 1,
    active: {
      version,
      currentStage: stage,
      stageHistory: [{ stage, at: T0 }],
      createdAt: T0
    },
    history: []
  });
}

function statePath(root: string): string {
  return join(root, '.peaks', 'release-state.json');
}

async function runHotfix(
  args: readonly string[],
  json = true
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const release = program.command('release');
  registerReleaseHotfixCommand(release, io);
  await program.parseAsync(['release', 'hotfix', ...args, ...(json ? ['--json'] : [])], {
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
  control.errorHotfix = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.errorHotfix = null;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) hotfix success paths', () => {
  it('when no release is active, should start the hotfix at canary-10 with the note', async () => {
    // given: a project root with no release state file
    // when: release hotfix runs with --json and --note
    // then: the envelope reports canary-10 and the written state records the note
    const root = makeRoot();

    const { captured, exitCode } = await runHotfix([
      '2.0.1',
      '--note',
      'urgent fix',
      '--project',
      root
    ]);

    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'release.hotfix',
      data: { projectRoot: root, version: '2.0.1', currentStage: 'canary-10' }
    });
    expect(envelope.nextActions[0]).toContain('Hotfix started at canary-10');
    const state = readReleaseState(root);
    expect(state.active?.version).toBe('2.0.1');
    expect(state.active?.stageHistory[0]).toMatchObject({ stage: 'canary-10', note: 'urgent fix' });
  });

  it('when an active release exists in human mode, should roll it back and print data JSON', async () => {
    // given: an active release at canary-50
    // when: release hotfix runs without --json
    // then: the old release moves to history as rolled-back and stdout carries the new version
    const root = makeRoot();
    seedActive(root, '1.0.0', 'canary-50');

    const { captured, exitCode } = await runHotfix(['1.0.1', '--project', root], false);

    expect(exitCode).toBe(0);
    expect(captured.stderrText()).toBe('');
    expect(
      JSON.parse(captured.text().split('\nnext:')[0] as string) as Record<string, unknown>
    ).toMatchObject({
      projectRoot: root,
      version: '1.0.1',
      currentStage: 'canary-10'
    });
    expect(captured.text()).toContain('next: Hotfix started at canary-10');
    const state = readReleaseState(root);
    expect(state.active?.version).toBe('1.0.1');
    expect(state.history).toHaveLength(1);
    expect(state.history[0]).toMatchObject({ version: '1.0.0', currentStage: 'rolled-back' });
  });
});

describe('(integration) staged changesets block the hotfix', () => {
  it('when a staged changeset exists and --json is set, should print CHANGESET_BLOCKED', async () => {
    // given: a project with one staged .changeset markdown file
    // when: release hotfix runs with --json
    // then: the refusal names the file, exits 1 and writes no release state
    const root = makeRoot();
    mkdirSync(join(root, '.changeset'), { recursive: true });
    writeFileSync(join(root, '.changeset', 'feature.md'), '# changeset', 'utf8');

    const { captured, exitCode } = await runHotfix(['2.0.1', '--project', root]);

    expect(exitCode).toBe(1);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'release.hotfix',
      code: 'CHANGESET_BLOCKED',
      message: '1 staged .changeset/*.md file(s) — refusing to start hotfix',
      data: { projectRoot: root, stagedFiles: ['feature.md'] }
    });
    expect(typeof envelope.data?.['snapshotAt']).toBe('string');
    expect(envelope.nextActions[0]).toContain('peaks changeset check --project');
    expect(existsSync(statePath(root))).toBe(false);
  });

  it('when a staged changeset blocks in human mode, should write the refusal to stderr', async () => {
    // given: a project with a staged changeset and no --json flag
    // when: release hotfix runs
    // then: stdout stays empty, stderr carries CHANGESET_BLOCKED and exit code is 1
    const root = makeRoot();
    mkdirSync(join(root, '.changeset'), { recursive: true });
    writeFileSync(join(root, '.changeset', 'feature.md'), '# changeset', 'utf8');

    const { captured, exitCode } = await runHotfix(['2.0.1', '--project', root], false);

    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('CHANGESET_BLOCKED:');
  });
});

describe('(render) HOTFIX_FAILED error branch', () => {
  it('when hotfixRelease returns an error in JSON mode, should print HOTFIX_FAILED and exit 1', async () => {
    // given: the release-state mock returns an error object
    // when: release hotfix runs with --json
    // then: the failure envelope carries the error message and exit code is 1
    const root = makeRoot();
    control.errorHotfix = 'definition conflict';

    const { captured, exitCode } = await runHotfix(['2.0.1', '--project', root]);

    expect(exitCode).toBe(1);
    expect(parseJson(captured)).toMatchObject({
      ok: false,
      command: 'release.hotfix',
      code: 'HOTFIX_FAILED',
      message: 'definition conflict',
      data: { projectRoot: root },
      nextActions: []
    });
    expect(existsSync(statePath(root))).toBe(false);
  });

  it('when hotfixRelease returns an error in human mode, should write the failure to stderr', async () => {
    // given: the release-state mock returns an error object and --json is absent
    // when: release hotfix runs
    // then: stderr carries HOTFIX_FAILED and exit code is 1
    const root = makeRoot();
    control.errorHotfix = 'definition conflict';

    const { captured, exitCode } = await runHotfix(['2.0.1', '--project', root], false);

    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('HOTFIX_FAILED: definition conflict');
  });
});
