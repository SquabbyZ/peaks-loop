/**
 * `peaks reviewer units` — build the deterministic P4 review-unit manifest
 * (required files, excluded paths, bounded units, file-feature templates).
 */
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import {
  buildReviewerManifest,
  REVIEWER_DEFAULT_MAX_FILES,
  REVIEWER_DEFAULT_MAX_LINES,
  writeReviewerManifest,
  type ReviewerManifest,
  type ReviewerUnitsOutcome
} from '../../services/reviewer/reviewer-units.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { readActiveSid } from './code-runtime-session.js';
import { isJson } from './reviewer-command-types.js';

const COMMAND = 'reviewer.units';

export interface ReviewerUnitsOptions {
  rid: string;
  project?: string;
  sessionId?: string;
  write?: boolean;
  maxFiles?: string;
  maxLines?: string;
  json?: boolean;
}

interface ParsedBounds {
  readonly maxFiles: number;
  readonly maxLines: number;
}

interface FailureArgs {
  readonly options: ReviewerUnitsOptions;
  readonly io: ProgramIO;
  readonly code: string;
  readonly message: string;
  readonly data: Record<string, unknown>;
  readonly nextActions?: string[];
}

function parsePositive(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseBounds(options: ReviewerUnitsOptions): ParsedBounds | null {
  const maxFiles = parsePositive(options.maxFiles, REVIEWER_DEFAULT_MAX_FILES);
  const maxLines = parsePositive(options.maxLines, REVIEWER_DEFAULT_MAX_LINES);
  return maxFiles === null || maxLines === null ? null : { maxFiles, maxLines };
}

function emitFailure(args: FailureArgs): void {
  printResult(
    args.io,
    fail(COMMAND, args.code, args.message, args.data, args.nextActions ?? []),
    isJson(args.options)
  );
  process.exitCode = 1;
}

function writeManifestIfAsked(
  options: ReviewerUnitsOptions,
  projectRoot: string,
  manifest: ReviewerManifest,
  io: ProgramIO
): string | null {
  if (options.write !== true) return null;
  const sessionId = options.sessionId ?? readActiveSid(projectRoot) ?? undefined;
  if (sessionId === undefined) {
    emitFailure({
      options,
      io,
      code: 'MISSING_SESSION_ID',
      message: '--write needs an active session id',
      data: {},
      nextActions: ['Re-run with --session-id <sessionId>']
    });
    return null;
  }
  return writeReviewerManifest({ projectRoot, sessionId, rid: options.rid, manifest });
}

function emitBuildFailure(
  options: ReviewerUnitsOptions,
  io: ProgramIO,
  outcome: ReviewerUnitsOutcome
): void {
  emitFailure({
    options,
    io,
    code: 'REVIEWER_UNITS_FAILED',
    message: outcome.errors.join('; ') || 'could not build review units',
    data: { errors: outcome.errors },
    nextActions: ['Verify the rid and that the project is a readable git working tree.']
  });
}

export function runReviewerUnits(options: ReviewerUnitsOptions, io: ProgramIO): void {
  const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
  const bounds = parseBounds(options);
  if (bounds === null) {
    emitFailure({
      options,
      io,
      code: 'REVIEWER_UNITS_INVALID_ARGUMENT',
      message: '--max-files and --max-lines must be positive integers',
      data: {},
      nextActions: ['Pass positive integer bounds or omit them for the defaults.']
    });
    return;
  }
  const outcome = buildReviewerManifest({
    projectRoot,
    rid: options.rid,
    maxFiles: bounds.maxFiles,
    maxLines: bounds.maxLines
  });
  if (!outcome.ok || outcome.manifest === null) {
    emitBuildFailure(options, io, outcome);
    return;
  }
  try {
    const manifestPath = writeManifestIfAsked(options, projectRoot, outcome.manifest, io);
    if (options.write === true && manifestPath === null) return;
    printResult(
      io,
      ok(COMMAND, {
        manifest: outcome.manifest,
        ...(manifestPath === null ? {} : { written: true, manifestPath })
      }),
      isJson(options)
    );
  } catch (error) {
    emitFailure({
      options,
      io,
      code: 'ARTIFACT_WRITE_FAILED',
      message: getErrorMessage(error),
      data: {}
    });
  }
}

export function registerUnitsCommand(reviewer: Command, io: ProgramIO): void {
  addJsonOption(
    reviewer
      .command('units')
      .description('Build the deterministic review-unit manifest for the current working tree')
      .requiredOption('--rid <rid>', 'request id (slice) the review units belong to')
      .option('--project <path>', 'project root (default: cwd; promotes to the git root)')
      .option('--write', 'write rd/reviewer-manifest-<rid>.json under the session runtime')
      .option('--session-id <id>', 'session id for --write (defaults to the active session)')
      .option('--max-files <n>', 'maximum files per review unit (default 8)')
      .option('--max-lines <n>', 'maximum changed lines per review unit (default 400)')
  ).action((options: ReviewerUnitsOptions) => runReviewerUnits(options, io));
}
