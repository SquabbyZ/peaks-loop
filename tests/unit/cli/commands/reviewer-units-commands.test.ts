// tests/unit/cli/commands/reviewer-units-commands.test.ts
//
// `peaks reviewer units` through Commander: bound parsing, manifest build
// failures, --write session resolution, artifact write failures and both
// JSON / human output paths. The build is real over a throwaway git repo
// except for the control arm that returns a null manifest.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/reviewer-units-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const sessionControl = vi.hoisted(() => ({ activeSid: null as string | null }));

vi.mock('../../../../src/cli/commands/code-runtime-session.js', () => ({
  readActiveSid: () => sessionControl.activeSid
}));

const unitsControl = vi.hoisted(() => ({
  buildImpl: null as null | ((input: Record<string, unknown>) => unknown)
}));

vi.mock('../../../../src/services/reviewer/reviewer-units.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/reviewer/reviewer-units.js')>();
  return {
    ...actual,
    buildReviewerManifest: (
      input: Parameters<typeof actual.buildReviewerManifest>[0],
      deps?: Parameters<typeof actual.buildReviewerManifest>[1]
    ): unknown => {
      if (unitsControl.buildImpl !== null) {
        return unitsControl.buildImpl({ ...input });
      }
      return deps === undefined
        ? actual.buildReviewerManifest(input)
        : actual.buildReviewerManifest(input, deps);
    }
  };
});

import { registerUnitsCommand } from '../../../../src/cli/commands/reviewer-units-commands.js';

type ManifestShape = {
  rid: string;
  reviewableCount: number;
  excluded: Array<{ path: string; reason: string }>;
  units: Array<{ files: string[] }>;
};

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: {
    manifest?: ManifestShape;
    written?: boolean;
    manifestPath?: string;
    errors?: string[];
  };
  nextActions: string[];
};

function git(root: string, args: string[]): string {
  const result = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    windowsHide: true
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr ?? '').trim()}`);
  }
  return (result.stdout ?? '').trim();
}

function makeChangedRepo(root: string): void {
  git(root, ['init', '--quiet']);
  git(root, ['config', 'user.email', 'rd@peaks.invalid']);
  git(root, ['config', 'user.name', 'Reviewer Fixture']);
  git(root, ['config', 'commit.gpgsign', 'false']);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/keep.ts'), 'export const x = 1;\n', 'utf8');
  git(root, ['add', '.']);
  git(root, ['commit', '--quiet', '-m', 'seed']);
  writeFileSync(join(root, 'src/keep.ts'), 'export const x = 1;\nexport const y = 2;\n', 'utf8');
  writeFileSync(join(root, 'src/new.ts'), 'export const z = 3;\n', 'utf8');
}

async function runUnits(args: string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}> {
  const { io, captured } = makeCapturedIo();
  const reviewer = new Command('reviewer');
  reviewer.exitOverride();
  reviewer.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerUnitsCommand(reviewer, io);
  await reviewer.parseAsync(['units', ...args], { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

describe('peaks reviewer units command', () => {
  const ws = withTmpWorkspacePerTest('peaks-reviewer-units-cmd-');

  afterEach(() => {
    process.exitCode = undefined;
    sessionControl.activeSid = null;
    unitsControl.buildImpl = null;
  });

  it('when the working tree has changes and no --project is passed, should build the manifest from cwd', async () => {
    // given: a throwaway git repo with one modified and one untracked file
    // when: reviewer units runs with only --rid and --json
    // then: the manifest counts both reviewable files and reports no write
    const root = ws().path;
    makeChangedRepo(root);
    const result = await runUnits(['--rid', 'R-1', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.stderr).toBe('');
    expect(result.exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('reviewer.units');
    expect(envelope.data.manifest?.rid).toBe('R-1');
    expect(envelope.data.manifest?.reviewableCount).toBe(2);
    expect(envelope.data.manifest?.units.length).toBeGreaterThan(0);
    expect(envelope.data.written).toBeUndefined();
  });

  it('when --max-files is 1 with an explicit --project, should split files into separate units', async () => {
    // given: a changed git repo and a one-file bound
    // when: reviewer units runs with --project, --max-files 1 and --max-lines 5
    // then: the manifest carries two separate units
    const root = ws().path;
    makeChangedRepo(root);
    const result = await runUnits([
      '--rid',
      'R-1',
      '--project',
      root,
      '--max-files',
      '1',
      '--max-lines',
      '5',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.manifest?.units).toHaveLength(2);
  });

  it('when the bounds are not positive integers, should refuse with REVIEWER_UNITS_INVALID_ARGUMENT', async () => {
    // given: a non-integer --max-files and a zero --max-lines
    // when: reviewer units runs once per invalid bound with --json
    // then: both runs exit 1 with the invalid-argument code
    const root = ws().path;
    const fractional = await runUnits([
      '--rid',
      'R-1',
      '--max-files',
      '1.5',
      '--project',
      root,
      '--json'
    ]);
    const zero = await runUnits(['--rid', 'R-1', '--max-lines', '0', '--project', root, '--json']);
    expect(JSON.parse(fractional.stdout).code).toBe('REVIEWER_UNITS_INVALID_ARGUMENT');
    expect(JSON.parse(zero.stdout).code).toBe('REVIEWER_UNITS_INVALID_ARGUMENT');
    expect(fractional.exitCode).toBe(1);
    expect(zero.exitCode).toBe(1);
  });

  it('when the rid is invalid, should report REVIEWER_UNITS_FAILED with the errors array', async () => {
    // given: a changed repo and a rid containing a space
    // when: reviewer units runs with --json
    // then: the build failure envelope names the invalid rid and exits 1
    const root = ws().path;
    makeChangedRepo(root);
    const result = await runUnits(['--rid', 'bad rid', '--project', root, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('REVIEWER_UNITS_FAILED');
    expect(envelope.message).toContain('invalid rid');
    expect(envelope.data.errors).toHaveLength(1);
    expect(envelope.nextActions).toHaveLength(1);
  });

  it('when the build returns no manifest and no errors, should fall back to the default failure message', async () => {
    // given: a build control that returns ok=true with a null manifest and no errors
    // when: reviewer units runs with --json
    // then: the fallback message is used and the run exits 1
    unitsControl.buildImpl = () => ({ ok: true, errors: [], manifest: null });
    const result = await runUnits(['--rid', 'R-1', '--project', ws().path, '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('REVIEWER_UNITS_FAILED');
    expect(envelope.message).toBe('could not build review units');
    expect(envelope.data.errors).toEqual([]);
  });

  it('when --write has no session id available, should report MISSING_SESSION_ID and exit 1', async () => {
    // given: an active session probe returning null
    // when: reviewer units runs with --write and --json
    // then: the write is refused before any manifest file is produced
    const root = ws().path;
    makeChangedRepo(root);
    sessionControl.activeSid = null;
    const result = await runUnits(['--rid', 'R-1', '--project', root, '--write', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.code).toBe('MISSING_SESSION_ID');
    expect(envelope.message).toBe('--write needs an active session id');
    expect(envelope.nextActions).toEqual(['Re-run with --session-id <sessionId>']);
    expect(envelope.data.written).toBeUndefined();
  });

  it('when --write picks up the active session id, should write and report the manifest path', async () => {
    // given: an active session probe returning a valid session id
    // when: reviewer units runs with --write and --json
    // then: the manifest file exists under that session and written=true is reported
    const root = ws().path;
    makeChangedRepo(root);
    sessionControl.activeSid = 'sid-active';
    const result = await runUnits(['--rid', 'R-1', '--project', root, '--write', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    const manifestPath = String(envelope.data.manifestPath);
    expect(result.exitCode).toBeUndefined();
    expect(envelope.ok).toBe(true);
    expect(envelope.data.written).toBe(true);
    expect(manifestPath).toContain('sid-active');
    expect(existsSync(manifestPath)).toBe(true);
    const written = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestShape;
    expect(written.rid).toBe('R-1');
  });

  it('when --write has an explicit --session-id, should prefer it over the active session', async () => {
    // given: both an active session id and an explicit --session-id
    // when: reviewer units runs with --write and --json
    // then: the manifest path uses the explicit session id
    const root = ws().path;
    makeChangedRepo(root);
    sessionControl.activeSid = 'sid-active';
    const result = await runUnits([
      '--rid',
      'R-1',
      '--project',
      root,
      '--write',
      '--session-id',
      'sid-explicit',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    const manifestPath = String(envelope.data.manifestPath);
    expect(envelope.data.written).toBe(true);
    expect(manifestPath).toContain('sid-explicit');
    expect(existsSync(manifestPath)).toBe(true);
  });

  it('when the session id cannot be a path segment, should report ARTIFACT_WRITE_FAILED', async () => {
    // given: a traversal-shaped --session-id
    // when: reviewer units runs with --write and --json
    // then: the write error is caught and reported with exit 1 and no next actions
    const root = ws().path;
    makeChangedRepo(root);
    const result = await runUnits([
      '--rid',
      'R-1',
      '--project',
      root,
      '--write',
      '--session-id',
      '../escape',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('ARTIFACT_WRITE_FAILED');
    expect(envelope.message).toContain('Invalid session id');
    expect(envelope.nextActions).toEqual([]);
  });

  it('when a refusal runs without --json, should render the failure on stderr', async () => {
    // given: an invalid bound and no --json flag
    // when: reviewer units runs
    // then: stdout is empty, stderr names the code and the exit code is 1
    const result = await runUnits(['--rid', 'R-1', '--max-files', '0', '--project', ws().path]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('REVIEWER_UNITS_INVALID_ARGUMENT:');
  });
});
