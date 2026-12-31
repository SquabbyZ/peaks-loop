/**
 * `src/services/standards/concurrency-block.ts`
 *
 * The SessionStart upsert of the small concurrency block into a project's
 * instruction file (`AGENTS.md` / `CLAUDE.md`).
 *
 * WHY IT EXISTS. The concurrency rule normally travels inside the peaks-*
 * SKILL.md files, so a session that never activates a peaks skill never sees
 * it. Every installed consumer project already runs `peaks session primer` at
 * SessionStart, so the primer can place the same rule in the always-loaded
 * instruction file — marker-bounded, idempotent, and only for projects that
 * already consented to peaks hooks.
 *
 * THE MARKER CONTRACT. Everything between the two markers is owned by this
 * writer; every byte outside them is the user's and is never reformatted. A
 * half-marker or duplicated-marker file is left untouched and reported as an
 * error, so a malformed file never becomes a corrupt rewrite.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { getErrorMessage } from 'peaks-loop-shared/result';
import { assertSafeConstitutionPath } from './standards-constitution.js';
import { AGENTS_MD_FILENAME, CLAUDE_MD_FILENAME } from './standards-render-agents.js';
import { hasPointerLine } from './standards-pointer.js';

export const CONCURRENCY_BLOCK_START = '<!-- peaks:concurrency:start -->';
export const CONCURRENCY_BLOCK_END = '<!-- peaks:concurrency:end -->';

const BLOCK_BODY = [
  '## Peaks-Loop concurrency',
  '',
  '- Every command goes through one `peaks exec --manifest <file> --json` manifest — a single command or several in parallel (per-task logs, timeouts, process-tree cleanup; warm call ~0.16 s through the session daemon); never issue one Bash tool call per command and do not hand-aggregate with `&`/`wait`/`xargs -P`.',
  '- Harness Bash only for interactive/streaming commands, shell state shared across calls, or shell syntax you cannot express as argv.'
].join('\n');

/** The canonical marker-bounded block the primer upserts. */
export function renderConcurrencyBlock(): string {
  return [CONCURRENCY_BLOCK_START, BLOCK_BODY, CONCURRENCY_BLOCK_END].join('\n');
}

export type ConcurrencyBlockTarget = {
  readonly relativePath: string;
  readonly filePath: string;
};

export type ConcurrencyBlockPlan =
  | { readonly action: 'added' | 'updated'; readonly content: string }
  | { readonly action: 'current' }
  | { readonly action: 'error'; readonly warning: string };

export type ConcurrencyBlockOutcome = {
  readonly action: 'added' | 'updated' | 'current' | 'skipped' | 'error';
  readonly file?: string;
  readonly warning?: string;
};

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

function appendBlock(content: string, block: string): string {
  if (content.length === 0) return `${block}\n`;
  const separator = content.endsWith('\n\n') ? '' : content.endsWith('\n') ? '\n' : '\n\n';
  return `${content}${separator}${block}\n`;
}

/** Apply one canonical block to file content without touching bytes outside the markers. */
export function planConcurrencyBlockUpsert(content: string, block: string): ConcurrencyBlockPlan {
  const startCount = countOccurrences(content, CONCURRENCY_BLOCK_START);
  const endCount = countOccurrences(content, CONCURRENCY_BLOCK_END);
  if (startCount === 0 && endCount === 0) {
    return { action: 'added', content: appendBlock(content, block) };
  }
  if (startCount !== 1 || endCount !== 1) {
    return {
      action: 'error',
      warning: `concurrency block markers are malformed (start=${startCount}, end=${endCount}); left untouched`
    };
  }
  const startIndex = content.indexOf(CONCURRENCY_BLOCK_START);
  const endIndex = content.indexOf(CONCURRENCY_BLOCK_END);
  if (endIndex < startIndex) {
    return {
      action: 'error',
      warning: 'concurrency block end marker precedes start marker; left untouched'
    };
  }
  const blockEnd = endIndex + CONCURRENCY_BLOCK_END.length;
  if (content.slice(startIndex, blockEnd) === block) return { action: 'current' };
  return {
    action: 'updated',
    content: content.slice(0, startIndex) + block + content.slice(blockEnd)
  };
}

/**
 * Resolve the instruction file that carries the block.
 *
 * Claude Code reads `CLAUDE.md` only; it loads `AGENTS.md` when `CLAUDE.md`
 * imports it with the standalone `@AGENTS.md` pointer line. When that import
 * is present the block belongs in `AGENTS.md` (never duplicated in both);
 * otherwise the block goes wherever the reader will actually see it. Neither
 * file present means no instruction file is created.
 */
export function resolveConcurrencyBlockTarget(projectRoot: string): ConcurrencyBlockTarget | null {
  const claudePath = resolve(projectRoot, CLAUDE_MD_FILENAME);
  const agentsPath = resolve(projectRoot, AGENTS_MD_FILENAME);
  const hasClaude = existsSync(claudePath);
  const hasAgents = existsSync(agentsPath);
  if (hasClaude) {
    assertSafeConstitutionPath(claudePath, projectRoot);
    const claudeContent = readFileSync(claudePath, 'utf8');
    if (hasPointerLine(claudeContent) && hasAgents) {
      assertSafeConstitutionPath(agentsPath, projectRoot);
      return { relativePath: AGENTS_MD_FILENAME, filePath: agentsPath };
    }
    return { relativePath: CLAUDE_MD_FILENAME, filePath: claudePath };
  }
  if (hasAgents) {
    assertSafeConstitutionPath(agentsPath, projectRoot);
    return { relativePath: AGENTS_MD_FILENAME, filePath: agentsPath };
  }
  return null;
}

function blockWarning(error: unknown): string {
  return `concurrency block upsert failed: ${getErrorMessage(error)}`;
}

/**
 * Consent-gated, fail-soft upsert for one primer run.
 *
 * `consented` is the same consent the session-start hooks reconcile uses:
 * marker `installed`, or marker absent with peaks-managed hooks already
 * present. Anything else leaves every instruction file untouched.
 */
export function applySessionStartConcurrencyBlock(
  projectRoot: string,
  consented: boolean
): ConcurrencyBlockOutcome {
  if (!consented) return { action: 'skipped' };
  let target: ConcurrencyBlockTarget | null;
  try {
    target = resolveConcurrencyBlockTarget(projectRoot);
  } catch (error) {
    return { action: 'error', warning: blockWarning(error) };
  }
  if (target === null) return { action: 'skipped' };
  try {
    const existing = readFileSync(target.filePath, 'utf8');
    const plan = planConcurrencyBlockUpsert(existing, renderConcurrencyBlock());
    if (plan.action === 'error') {
      return { action: 'error', file: target.relativePath, warning: plan.warning };
    }
    if (plan.action === 'current') return { action: 'current', file: target.relativePath };
    writeFileSync(target.filePath, plan.content, 'utf8');
    return { action: plan.action, file: target.relativePath };
  } catch (error) {
    return { action: 'error', file: target.relativePath, warning: blockWarning(error) };
  }
}
