// tests/unit/artifacts/rd-transition-gates-no-git.test.ts
//
// F33 (rid 2026-12-05-governance-batch-2): a project with no `.git` has no diff
// to measure, so the file-size ratchet used to hard-refuse every `implemented` /
// `qa-handoff` transition. It now SKIPS — but only when `git rev-parse
// --is-inside-work-tree` says "not a repository", and the skip is a NAMED
// warning plus `bypass` events, never a silent pass. A real git repository keeps
// the real check: an over-cap changed file still refuses.
//
// Dimensions: behavior (the transition verdict), integration (git present and
// absent, the real service), render (the artifact note and the warning text),
// a11y (verify-pipeline does not turn the skip into a violation).

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { transitionRequestArtifact } from '../../../src/services/artifacts/request-artifact-service.js';
import { FileSizeViolationError } from '../../../src/services/artifacts/request-artifact-state-helpers.js';
import { isGitWorkTree } from '../../../src/services/scan/file-size-baseline.js';
import { verifyPipeline } from '../../../src/services/workflow/pipeline-verify-service.js';

declareDimensions('tests/unit/artifacts/rd-transition-gates-no-git.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = '2026-12-05-session-f33';
const RID = '2026-12-05-governance-batch-2';
const WARNING = 'file-size scan skipped: not a git repository';
const CAP_LINES = 301;

let roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

/** A temp project with no `.git` anywhere above it (the mkdtemp contract). */
function makeNoGitRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-f33-no-git-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks', '_runtime', SESSION_ID), { recursive: true });
  return root;
}

/** A temp git repository with one commit, so `HEAD` resolves. */
function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-f33-git-'));
  roots.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', windowsHide: true });
  execFileSync(
    'git',
    [
      '-C',
      root,
      '-c',
      'user.email=t@t',
      '-c',
      'user.name=t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'init'
    ],
    {
      stdio: 'ignore',
      windowsHide: true
    }
  );
  mkdirSync(join(root, '.peaks', '_runtime', SESSION_ID), { recursive: true });
  return root;
}

/** Write the RD artifact with the type and starting state the case needs. */
function writeRdArtifact(root: string, type: string, state: string): void {
  const path = join(root, '.peaks', '_runtime', SESSION_ID, 'rd', 'requests', `001-${RID}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `# RD Request ${RID}\n\n- session: ${SESSION_ID}\n- type: ${type}\n\n## Status\n\n- state: ${state}\n`,
    'utf8'
  );
}

function transition(root: string, state: 'implemented' | 'qa-handoff') {
  return transitionRequestArtifact({
    role: 'rd',
    requestId: RID,
    projectRoot: root,
    sessionId: SESSION_ID,
    newState: state,
    confirmed: true
  });
}

describe('(behavior) the probe answers only the repository question', () => {
  it('when the directory is not a repository, should answer false; in a repo, true', () => {
    // given: a bare temp directory and a real git repository
    // when: the work-tree probe runs in each
    // then: the directory is false and the repository is true
    const plain = mkdtempSync(join(tmpdir(), 'peaks-f33-probe-'));
    roots.push(plain);
    const repo = makeRepo();

    expect(isGitWorkTree(plain)).toBe(false);
    expect(isGitWorkTree(repo)).toBe(true);
  });
});

describe('(integration) a non-repository transition skips with a named warning', () => {
  it('when a feature rid moves to implemented without git, should pass and record the skip', async () => {
    // given: a feature artifact in a project with no .git
    // when: the transition runs without --allow-incomplete
    // then: it succeeds and the artifact note carries the exact warning
    const root = makeNoGitRoot();
    writeRdArtifact(root, 'feature', 'spec-locked');

    const result = await transition(root, 'implemented');

    expect(result?.state).toBe('implemented');
    expect(result?.content).toContain(WARNING);
  });

  it('when a docs rid moves from implemented to qa-handoff without git, should pass', async () => {
    // given: a docs artifact already at implemented, no .git
    // when: it moves to qa-handoff
    // then: the type rule and claim table also skip, with the same warning
    const root = makeNoGitRoot();
    writeRdArtifact(root, 'docs', 'implemented');

    const result = await transition(root, 'qa-handoff');

    expect(result?.state).toBe('qa-handoff');
    expect(result?.content).toContain(WARNING);
  });
});

describe('(render) a real repository keeps the real file-size check', () => {
  it('when a changed file is over the cap, should refuse with FileSizeViolationError', async () => {
    // given: a git repo and an untracked 301-line source file
    // when: the feature rid moves to implemented
    // then: the ratchet refuses and names the file
    const root = makeRepo();
    writeRdArtifact(root, 'feature', 'spec-locked');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'big.ts'),
      Array.from({ length: CAP_LINES }, (_, i) => `export const v${i} = ${i};`).join('\n'),
      'utf8'
    );

    const attempt = transition(root, 'implemented');

    await expect(attempt).rejects.toBeInstanceOf(FileSizeViolationError);
    await attempt.catch((error: FileSizeViolationError) => {
      expect(error.violations.map((v) => v.file)).toContain('src/big.ts');
    });
  });
});

describe('(a11y) verify-pipeline reports no violation for the skip', () => {
  it('when the transition skipped on a no-git project, should not surface it as a violation', async () => {
    // given: a completed no-git transition
    // when: the pipeline verifier reads the same project
    // then: its violations never name the skip — a warning, not a failure
    const root = makeNoGitRoot();
    writeRdArtifact(root, 'docs', 'implemented');
    await transition(root, 'qa-handoff');

    const verified = await verifyPipeline({
      projectRoot: root,
      rid: RID,
      sessionId: SESSION_ID
    });

    expect(verified.violations.join('\n')).not.toContain('file-size scan skipped');
  });
});
