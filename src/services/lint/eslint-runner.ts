/**
 * ESLint runner — read-only verifier for peaks code lint.
 * Pins the 4 toolchain packages to the same major versions
 * `config/eslint/.peaks-rules.cjs` requires; the runner loads them
 * via `npx --package` so peaks-loop devDeps do not grow. Per the
 * G-lint-2 red line, --fix / --write are FORBIDDEN.
 *
 * PRD-002b slice: three new options enforce the
 * incremental-first / no-touch-stockcode / project-aware baseline
 * invariants:
 *
 *   - diffOnly (default true): filter findings to git-diff hunks;
 *    存量违规 silently skipped. Enforces D4 + D5.
 *   - baselineFile (default '.peaks/lint/baseline.json'): waiver
 *     matching findings (ruleId + file + line). Enforces D5.
 *   - redLineMode (default 'baseline-aware'): aggregate baseline
 *     violations by ruleId so the envelope carries an LLM-readable
 *     red-line. Enforces D6 + supplementary S2.
 */
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import type { NonSharedBuffer } from 'node:buffer';
import { repoRelativeKey } from '../../shared/path-utils.js';
import {
  type EslintFinding,
  type EslintRunOptions,
  type EslintRunResult,
  type EslintState,
  type RedLineMode
} from './eslint-runner-types.js';
import {
  aggregateRedLine,
  emptyPopulationReason,
  EMPTY_REDLINE,
  emptyResult,
  inDiff,
  loadBaseline,
  matchBaseline,
  resolveProjectRoot,
  type DiffRange
} from './eslint-runner-support.js';
import {
  buildArgsOrFailure,
  buildSuccessResult,
  eslintMissingResult,
  parseStdoutReport,
  resolveRunnerInvocation
} from './eslint-runner-pipeline.js';

export { ESLINT_PACKAGE_PINS } from './eslint-runner-types.js';
export { ESLINT_CONFIG_RUNTIME_PINS } from './eslint-runner-types.js';
export { buildEslintArgs, resolveProjectRoot } from './eslint-runner-support.js';
export type {
  BaselineViolation,
  EslintFinding,
  EslintRunOptions,
  EslintRunResult,
  EslintState,
  EslintSummary,
  RedLineEntry,
  RedLineMode
} from './eslint-runner-types.js';

/**
 * Runner-pipeline magic numbers (ESLint severity codes, buffer / timeout
 * budgets, max project-root walk depth, red-line top-N aggregation cap, base
 * severity defaults). Values are bytewise-identical to the original literals.
 */
const ESLINT_DEFAULT_TIMEOUT_MS = 60_000;
const KB_PER_MB = 1024;
const BYTES_PER_KB = 1024;
const MB_TO_BYTES = KB_PER_MB * BYTES_PER_KB;
const DIFF_BUFFER_MB = 16;
const OUTPUT_BUFFER_MB = 32;
const DIFF_BUFFER_BYTES = DIFF_BUFFER_MB * MB_TO_BYTES;
const OUTPUT_BUFFER_BYTES = OUTPUT_BUFFER_MB * MB_TO_BYTES;
const DIFF_HEADER_PREFIX = '+++ ';

function diffFileFromHeader(line: string): string {
  const path = line.slice(DIFF_HEADER_PREFIX.length).split('\t')[0] ?? '';
  return path.startsWith('b/') ? path.slice(2) : path;
}

function hunkStartLine(line: string): number | null {
  const hunk = /^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line);
  return hunk === null ? null : Number.parseInt(hunk[1] ?? '0', 10);
}

function isAddedLine(line: string): boolean {
  return line.startsWith('+') && !line.startsWith('+++');
}

function collectDiffRanges(stdout: string, ranges: DiffRange[]): void {
  let currentFile: string | null = null;
  let currentLine = 0;
  for (const raw of stdout.split('\n')) {
    const line = raw;
    if (line.startsWith(DIFF_HEADER_PREFIX)) {
      currentFile = diffFileFromHeader(line);
      continue;
    }
    if (line.startsWith('--- ')) {
      continue;
    }
    const hunkStart = hunkStartLine(line);
    if (hunkStart !== null) {
      currentLine = hunkStart;
      continue;
    }
    if (currentFile !== null && isAddedLine(line)) {
      if (Number.isFinite(currentLine) && currentLine > 0) {
        ranges.push({ file: currentFile, lines: [currentLine] });
      }
      currentLine += 1;
    }
  }
}

function loadDiffRanges(cwd: string): readonly DiffRange[] {
  const ranges: DiffRange[] = [];
  try {
    const result = spawnSync('git', ['diff', 'HEAD', '--unified=0', '--no-color'], {
      cwd,
      encoding: 'utf8',
      maxBuffer: DIFF_BUFFER_BYTES,
      windowsHide: true
    });
    if (result.status !== 0 || typeof result.stdout !== 'string') return [];
    collectDiffRanges(result.stdout, ranges);
  } catch {
    return [];
  }
  return ranges;
}

function stdoutText(result: SpawnSyncReturns<string | NonSharedBuffer>): string {
  return typeof result.stdout === 'string' ? result.stdout : '';
}

function spawnFailureReason(error: Error, budgetMs: number): string {
  // A spawn timeout arrives HERE as ETIMEDOUT; it was spawned and did not
  // finish, so it must not be reported as "could not be spawned".
  const timedOut = (error as NodeJS.ErrnoException).code === 'ETIMEDOUT';
  return timedOut
    ? `eslint did not finish within the ${budgetMs}ms spawn timeout`
    : `eslint could not be spawned: ${error.message}`;
}

function spawnFailureResult(
  result: SpawnSyncReturns<string | NonSharedBuffer>,
  options: EslintRunOptions,
  start: number
): EslintRunResult | null {
  if (result.error !== undefined && result.error !== null) {
    const state: EslintState = /ENOENT/.test(result.error.message)
      ? 'npx-failed'
      : 'execution-failed';
    const budgetMs = options.timeoutMs ?? ESLINT_DEFAULT_TIMEOUT_MS;
    return emptyResult(state, start, stdoutText(result), {
      reason: spawnFailureReason(result.error, budgetMs)
    });
  }
  if (result.signal !== null && result.signal !== undefined) {
    const budgetMs = options.timeoutMs ?? ESLINT_DEFAULT_TIMEOUT_MS;
    return emptyResult('execution-failed', start, stdoutText(result), {
      reason: `eslint was killed by ${result.signal} after ${Date.now() - start}ms (spawn timeout ${budgetMs}ms)`
    });
  }
  return null;
}

function applyFindingFilters(
  findings: EslintFinding[],
  projectRoot: string,
  options: EslintRunOptions,
  baseline: ReturnType<typeof loadBaseline>
): { activeFindings: EslintFinding[]; waived: EslintFinding[] } {
  let activeFindings = findings;
  if (options.diffOnly !== false) {
    // `git diff` reports repo-relative paths; ESLint reports absolute ones.
    const diffRanges = loadDiffRanges(projectRoot);
    activeFindings = findings.filter((f) =>
      inDiff(repoRelativeKey(f.filePath, projectRoot), f.line, diffRanges)
    );
  }
  if (baseline.length === 0) return { activeFindings, waived: [] };
  const next: EslintFinding[] = [];
  const waived: EslintFinding[] = [];
  for (const f of activeFindings) {
    if (matchBaseline(f, baseline, projectRoot)) {
      waived.push(f);
    } else {
      next.push(f);
    }
  }
  return { activeFindings: next, waived };
}

function emptyScopeResult(
  options: EslintRunOptions,
  result: { checkedFiles: number; ignoredFiles: number; stdout: string; start: number }
): EslintRunResult | null {
  const { checkedFiles, ignoredFiles, stdout, start } = result;
  if (checkedFiles !== 0 || options.allowEmpty === true) return null;
  // Backlog §2.41: a count of findings must carry the population that
  // produced it, and an empty population is refused rather than reported
  // green. eslint skips dot-directories by default, so this is the state a
  // scope like `.husky` used to reach silently.
  return emptyResult('empty-scope', start, stdout, {
    reason: emptyPopulationReason(options.scope, ignoredFiles),
    checkedFiles,
    ignoredFiles
  });
}

interface FilteredFindings {
  activeFindings: EslintFinding[];
  waived: EslintFinding[];
  baseline: ReturnType<typeof loadBaseline>;
  diffOnly: boolean;
}

function collectFilteredFindings(
  findings: EslintFinding[],
  projectRoot: string,
  options: EslintRunOptions
): FilteredFindings {
  const diffOnly = options.diffOnly !== false;
  const baselinePath = options.baselineFile ?? '.peaks/lint/baseline.json';
  const baseline = loadBaseline(projectRoot, baselinePath);
  const { activeFindings, waived } = applyFindingFilters(findings, projectRoot, options, baseline);
  return { activeFindings, waived, baseline, diffOnly };
}

export function runEslint(options: EslintRunOptions): EslintRunResult {
  const start = Date.now();
  const argsResult = buildArgsOrFailure(options, start);
  if (!argsResult.ok) return argsResult.result;
  const { args } = argsResult;

  const projectRoot = resolveProjectRoot(options.cwd);
  const invocation = resolveRunnerInvocation(projectRoot, args, {
    timeoutMs: options.timeoutMs ?? ESLINT_DEFAULT_TIMEOUT_MS,
    maxBuffer: OUTPUT_BUFFER_BYTES
  });
  const result = spawnSync(invocation.command, invocation.invocationArgs, {
    ...invocation.spawnOptions,
    windowsHide: true,
    env: invocation.baseEnv
  });
  const spawnFailure = spawnFailureResult(result, options, start);
  if (spawnFailure !== null) return spawnFailure;

  const stdout = typeof result.stdout === 'string' ? result.stdout : '';
  // A valid JSON report means eslint RAN. Its exit code is 2 when nothing
  // matched the scope, so the exit code alone cannot tell "the scope is empty"
  // from "the toolchain is missing" — that distinction is §2.41's whole point.
  const parsed = parseStdoutReport(stdout, start);
  if (!parsed.ok) return parsed.result;
  const { findings, checkedFiles, ignoredFiles } = parsed.report;

  const parsedOutput = parsed.parsedOutput;
  const missing = eslintMissingResult({ result, findings, parsedOutput, stdout, start });
  if (missing !== null) return missing;

  // PRD-002b slice: incremental-first / no-touch-stockcode filters.
  // PRD-002b D6: baselineFile is project-level; if missing we surface
  // state='baseline-missing' so the caller can re-run `peaks lint baseline`.
  const filtered = collectFilteredFindings(findings, projectRoot, options);
  const redLineMode: RedLineMode = options.redLineMode ?? 'baseline-aware';
  const redLine =
    redLineMode === 'baseline-aware' ? aggregateRedLine(filtered.baseline) : EMPTY_REDLINE;

  const emptyScope = emptyScopeResult(options, { checkedFiles, ignoredFiles, stdout, start });
  if (emptyScope !== null) return emptyScope;

  return buildSuccessResult({
    findings: filtered.activeFindings,
    waived: filtered.waived,
    redLine,
    checkedFiles,
    ignoredFiles,
    rawOutput: stdout,
    start,
    baselineEmpty: filtered.baseline.length === 0,
    diffOnly: filtered.diffOnly,
    baselineFileProvided: options.baselineFile !== undefined
  });
}
