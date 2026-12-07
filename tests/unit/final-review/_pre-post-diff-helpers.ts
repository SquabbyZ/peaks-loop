// tests/unit/final-review/_pre-post-diff-helpers.ts
//
// Fixtures for the three `pre-post-diff` test files: the rid/session/path
// constants, temp-git-repo creation with per-file cleanup, the artifact writers
// and the LLM runner stub. Extracted when the original test file sat over the
// 500-line root-`tests/` cap; every fixture is unchanged.
//
// The `afterEach` cleanup hook is registered HERE, once per importing test file
// (vitest isolates modules per file), so no caller re-declares it. No `it()`
// lives here and the filename has no `.test.ts` suffix, so the unit collection
// ignores it.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import type { LlmRunner } from '~/src/services/final-review/final-review-service';

export const RID = '2026-09-12-pre-post-diff-fixture';
export const SESSION_ID = '2026-09-12-session-fixture';
export const ARTIFACT_RELATIVE = `.peaks/_runtime/${SESSION_ID}/final-review/api-diff.txt`;

const REQUIRED = [
  'functional-completeness',
  'problem-resolution',
  'no-new-bugs',
  'existing-functionality-intact'
] as const;
type RequiredDimension = (typeof REQUIRED)[number];

let tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
  tempRoots = [];
});

export function git(root: string, args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
}

export function write(root: string, relativePath: string, content: string): string {
  const file = join(root, ...relativePath.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

/** A temp directory that is NOT a git work tree; cleaned up with the others. */
export function makePlainProject(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

/** A temp git repo whose single commit is the baseline for every test below. */
export function makeRepo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-pre-post-diff-'));
  tempRoots.push(root);
  git(root, ['init', '-q', '.']);
  git(root, ['config', 'user.email', 'fixture@peaks.local']);
  git(root, ['config', 'user.name', 'peaks fixture']);
  git(root, ['config', 'commit.gpgsign', 'false']);
  for (const [relativePath, content] of Object.entries(files)) write(root, relativePath, content);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'baseline']);
  return root;
}

/**
 * Commit more files on top of the baseline and return the BASELINE sha, so a
 * test can compare against a real ancestor instead of against `HEAD`.
 */
export function commitMore(root: string, files: Readonly<Record<string, string>>): string {
  const baseline = git(root, ['rev-parse', 'HEAD']).trim();
  for (const [relativePath, content] of Object.entries(files)) write(root, relativePath, content);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'second']);
  return baseline;
}

export function writeAuditGoal(root: string): void {
  write(
    root,
    `.peaks/_runtime/${SESSION_ID}/audit-goal/${RID}.json`,
    JSON.stringify({ successCriteria: ['AC1: the widget renders'] })
  );
}

export function reviewJson(verdict: 'pass' | 'fail' | 'inconclusive'): string {
  return JSON.stringify({
    rid: RID,
    generatedAt: '2026-09-12T00:00:00.000Z',
    dimensions: REQUIRED.map((dimension: RequiredDimension) => ({
      dimension,
      verdict,
      summary: `model summary for ${dimension}`,
      evidence: [{ kind: 'test-result', description: `${dimension} evidence` }],
      confidence: 'high'
    })),
    overallSummary: 'model overall summary',
    allPass: verdict === 'pass',
    needsAttention: []
  });
}

export function captureRunner(output: string): { runner: LlmRunner; prompts: string[] } {
  const prompts: string[] = [];
  const runner: LlmRunner = {
    async call(_systemPrompt, userPrompt) {
      prompts.push(userPrompt);
      return { output, tokens: { input: 0, output: 0 } };
    }
  };
  return { runner, prompts };
}
