// tests/unit/cli/commands/quality-scope-commands.test.ts
//
// `peaks quality scope draft|freeze` through its registered Commander tree:
// input refusals, a real git-backed draft summary, draft writing, freeze
// confirmation, write errors and both JSON / human render paths.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerScopeCommands } from '../../../../src/cli/commands/quality-scope-commands.js';
import {
  QUALITY_SCHEMA_VERSION,
  type ReleaseScope,
  type RouteDecision
} from '../../../../src/services/quality/quality-types.js';

declareDimensions('tests/unit/cli/commands/quality-scope-commands.test.ts', [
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
  data: {
    summary?: Record<string, number> | null;
    draftPath?: string | null;
    scope?: ReleaseScope | null;
  };
  nextActions: string[];
};

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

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

function setupDraftProject(root: string): void {
  git(root, ['init', '--quiet']);
  git(root, ['config', 'user.email', 'rd@peaks.invalid']);
  git(root, ['config', 'user.name', 'Quality Fixture']);
  git(root, ['config', 'commit.gpgsign', 'false']);
  mkdirSync(join(root, 'src/pages'), { recursive: true });
  writeFileSync(join(root, 'src/pages/home.tsx'), 'export default 1;\n', 'utf8');
  writeFileSync(join(root, 'src/pages/changed.tsx'), 'export default 2;\n', 'utf8');
  git(root, ['add', '.']);
  git(root, ['commit', '--quiet', '-m', 'base']);
  const base = git(root, ['rev-parse', 'HEAD']);
  writeFileSync(join(root, 'src/pages/changed.tsx'), 'export default 3;\n', 'utf8');
  writeFileSync(join(root, 'src/pages/beta.tsx'), 'export default 4;\n', 'utf8');
  git(root, ['add', '.']);
  git(root, ['commit', '--quiet', '-m', 'head']);
  const head = git(root, ['rev-parse', 'HEAD']);
  writeJson(join(root, '.peaks/quality/base-manifest.json'), {
    buildId: 'base',
    commit: base,
    routes: [
      { route: '/home', sourceFile: 'src/pages/home.tsx', line: 1 },
      { route: '/changed', sourceFile: 'src/pages/changed.tsx', line: 1 }
    ]
  });
  writeJson(join(root, '.peaks/quality/build-manifest.json'), {
    buildId: 'head',
    commit: head,
    routes: [
      { route: '/home', sourceFile: 'src/pages/home.tsx', line: 1 },
      { route: '/changed', sourceFile: 'src/pages/changed.tsx', line: 1 },
      { route: '/beta-in-test', sourceFile: 'src/pages/beta.tsx', line: 1 },
      { route: '/beta-blocked', sourceFile: 'src/pages/beta.tsx', line: 1 },
      { route: '/accepted', sourceFile: 'src/pages/beta.tsx', line: 1 }
    ]
  });
  writeJson(join(root, '.peaks/quality/requirements.json'), [
    { id: 'R-1', status: 'accepted', routes: ['/accepted'] },
    { id: 'R-2', status: 'unaccepted', routes: ['/beta-in-test'] }
  ]);
  writeJson(join(root, '.peaks/quality/bugs.json'), []);
  writeJson(join(root, '.peaks/quality/config.json'), {
    buildManifestPath: '.peaks/quality/build-manifest.json',
    baseManifestPath: '.peaks/quality/base-manifest.json',
    requirementsPath: '.peaks/quality/requirements.json',
    bugsPath: '.peaks/quality/bugs.json'
  });
}

function decision(route: string, kind: RouteDecision['decision']): RouteDecision {
  return {
    route,
    decision: kind,
    basis: 'fixture',
    ticketIds: [],
    sourceFile: `src/pages${route}.tsx`,
    line: 1
  };
}

function frozenCandidate(): ReleaseScope {
  return {
    schemaVersion: QUALITY_SCHEMA_VERSION,
    releaseId: 'rel-1',
    baseCommit: 'base1',
    headCommit: 'head1',
    requirementTickets: [],
    bugTickets: [],
    diff: { newRoutes: [], changedRoutes: [], newApis: [], changedApis: [] },
    routeDecisions: [
      decision('/home', 'production'),
      decision('/test', 'in-test'),
      decision('/blocked', 'blocked'),
      decision('/changed', 'unknown')
    ],
    sourceProvenance: [],
    confirmedBy: null,
    confirmedAt: null,
    frozenBy: null,
    frozenAt: null,
    scopeHash: null
  };
}

async function runScope(args: string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}> {
  const { io, captured } = makeCapturedIo();
  const quality = new Command('quality');
  quality.exitOverride();
  quality.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerScopeCommands(quality, io);
  await quality.parseAsync(['scope', ...args], { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined
  };
}

describe('peaks quality scope commands', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-scope-cmd-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when --release is omitted, should refuse with QUALITY_RELEASE_ID_MISSING and exit 2', async () => {
    // given: a draft invocation with no --release and no --project (cwd fallback)
    // when: the draft action runs with --json
    // then: it exits 2 with the missing-release code
    const result = await runScope(['draft', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_RELEASE_ID_MISSING');
    expect(envelope.data.summary).toBeNull();
  });

  it('when --release is an empty string, should also refuse as missing', async () => {
    // given: a temp project and an empty --release value
    // when: the draft action runs with --json
    // then: the empty release id is refused with the same code
    const root = ws().path;
    const result = await runScope(['draft', '--project', root, '--release', '', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.code).toBe('QUALITY_RELEASE_ID_MISSING');
  });

  it('when the draft project is complete, should classify all four route decisions in the summary', async () => {
    // given: a git-backed draft project with production, in-test, blocked and unknown routes
    // when: the draft action runs without --write and with --json
    // then: the summary counts every decision and draftPath stays null
    const root = ws().path;
    setupDraftProject(root);
    const result = await runScope(['draft', '--project', root, '--release', 'rel-1', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('quality.scope.draft');
    expect(envelope.data.summary).toEqual({
      production: 2,
      inTest: 1,
      blocked: 1,
      unknown: 1
    });
    expect(envelope.data.draftPath).toBeNull();
    expect(envelope.nextActions).toHaveLength(1);
  });

  it('when --write is passed, should write the draft scope file and report its path', async () => {
    // given: a complete draft project
    // when: the draft action runs with --write and --json
    // then: the draft file exists with the release id and draftPath names it
    const root = ws().path;
    setupDraftProject(root);
    const result = await runScope([
      'draft',
      '--project',
      root,
      '--release',
      'rel-1',
      '--write',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    const draftPath = String(envelope.data.draftPath);
    expect(result.exitCode).toBe(0);
    expect(draftPath.endsWith('release-scope.draft.json')).toBe(true);
    expect(existsSync(draftPath)).toBe(true);
    const written = JSON.parse(readFileSync(draftPath, 'utf8')) as ReleaseScope;
    expect(written.releaseId).toBe('rel-1');
  });

  it('when the draft write target is a directory, should report a generic QUALITY_ERROR and exit 2', async () => {
    // given: a complete draft project where the draft file path is a directory
    // when: the draft action runs with --write and --json
    // then: the non-QualityInputError write failure maps to QUALITY_ERROR
    const root = ws().path;
    setupDraftProject(root);
    mkdirSync(join(root, '.peaks/quality/release-scope.draft.json'), { recursive: true });
    const result = await runScope([
      'draft',
      '--project',
      root,
      '--release',
      'rel-1',
      '--write',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_ERROR');
  });

  it('when the draft succeeds in human mode, should print the data JSON and next action', async () => {
    // given: a complete draft project
    // when: the draft action runs without --json
    // then: the scope data and the human next-action line reach stdout
    const root = ws().path;
    setupDraftProject(root);
    const result = await runScope(['draft', '--project', root, '--release', 'rel-1']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"releaseId": "rel-1"');
    expect(result.stdout).toContain('next: Ask the person to confirm the draft');
  });

  it('when --by is omitted or blank, should refuse freeze with QUALITY_SCOPE_FREEZE_REFUSED', async () => {
    // given: a project root and freeze invocations with no and whitespace --by
    // when: each freeze action runs with --json
    // then: both are refused with exit 2
    const root = ws().path;
    const missing = await runScope(['freeze', '--project', root, '--json']);
    const blank = await runScope(['freeze', '--project', root, '--by', '   ', '--json']);
    expect(JSON.parse(missing.stdout).code).toBe('QUALITY_SCOPE_FREEZE_REFUSED');
    expect(JSON.parse(blank.stdout).code).toBe('QUALITY_SCOPE_FREEZE_REFUSED');
    expect(missing.exitCode).toBe(2);
    expect(blank.exitCode).toBe(2);
  });

  it('when a confirmed draft exists, should freeze it and write release-scope.json', async () => {
    // given: a valid draft file with one route per decision kind
    // when: the freeze action runs with --by and --json
    // then: the frozen scope carries the confirmer, hash and all summary counts
    const root = ws().path;
    writeJson(join(root, '.peaks/quality/release-scope.draft.json'), frozenCandidate());
    const result = await runScope(['freeze', '--project', root, '--by', 'Alice', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('quality.scope.freeze');
    expect(envelope.data.scope?.confirmedBy).toBe('Alice');
    expect(envelope.data.scope?.frozenBy).toBe('Alice');
    expect(envelope.data.scope?.scopeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(envelope.data.summary).toEqual({
      production: 1,
      inTest: 1,
      blocked: 1,
      unknown: 1
    });
    const scopeFile = join(root, '.peaks/quality/release-scope.json');
    expect(existsSync(scopeFile)).toBe(true);
    expect((JSON.parse(readFileSync(scopeFile, 'utf8')) as ReleaseScope).frozenBy).toBe('Alice');
  });

  it('when the draft file is not a release scope, should report a generic QUALITY_ERROR', async () => {
    // given: a draft JSON object missing every release-scope field
    // when: the freeze action runs with --by and --json
    // then: the non-QualityInputError hash failure maps to QUALITY_ERROR
    const root = ws().path;
    writeJson(join(root, '.peaks/quality/release-scope.draft.json'), {});
    const result = await runScope(['freeze', '--project', root, '--by', 'Alice', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_ERROR');
    expect(envelope.data.scope).toBeNull();
  });

  it('when the stored draft is corrupt JSON, should refuse freeze with QUALITY_SCOPE_CORRUPT', async () => {
    // given: a release-scope draft file containing invalid JSON
    // when: the freeze action runs with --by and --json
    // then: the QualityInputError code is surfaced with exit 2
    const root = ws().path;
    mkdirSync(join(root, '.peaks/quality'), { recursive: true });
    writeFileSync(join(root, '.peaks/quality/release-scope.draft.json'), '{oops', 'utf8');
    const result = await runScope(['freeze', '--project', root, '--by', 'Alice', '--json']);
    const envelope = JSON.parse(result.stdout) as Envelope;
    expect(result.exitCode).toBe(2);
    expect(envelope.code).toBe('QUALITY_SCOPE_CORRUPT');
  });
});
