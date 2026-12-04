/**
 * `peaks reviewer run` — the producer surface of the G4 third-party reviewer.
 *
 * The CLI assembles the slice context (RD request, PRD handoff, changed
 * files, working-tree diff) before the service builds its prompt, and carries
 * the provenance through to the emitted envelope: absent sources are recorded
 * in the reason, and a same-family verdict is refused rather than written.
 */
import type { Command } from 'commander';
import {
  runReviewer,
  type ReviewerEnvelope,
  type ReviewerRunOutput
} from '../../services/reviewer/reviewer-service.js';
import { assembleReviewerContext } from '../../services/reviewer/reviewer-context.js';
import { writeReviewerArtifacts } from '../../services/reviewer/reviewer-artifacts.js';
import type {
  ReviewerContextMeta,
  ReviewerDistinctness
} from '../../services/reviewer/reviewer-types.js';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { readActiveSid } from './code-runtime-session.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { isJson, type RunOptions } from './reviewer-command-types.js';
import { fail, ok } from 'peaks-loop-shared/result';

type RunExtras = {
  envelope: ReviewerEnvelope;
  context: ReviewerContextMeta;
  distinctness: ReviewerDistinctness;
};

type WriteContext = { projectRoot: string; sessionId: string | undefined; options: RunOptions };

type RunFailure = { code: string; message: string; nextActions: string[] };

function printRunFailure(io: ProgramIO, options: RunOptions, failure: RunFailure): void {
  printResult(
    io,
    fail('reviewer.run', failure.code, failure.message, null, failure.nextActions),
    isJson(options)
  );
}

async function handleRun(options: RunOptions, io: ProgramIO): Promise<void> {
  const rid = options.rid ?? '';
  if (rid.length === 0) {
    printRunFailure(io, options, {
      code: 'MISSING_RID',
      message: '--rid is required',
      nextActions: []
    });
    process.exitCode = 2;
    return;
  }
  const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
  const sessionId = options.sessionId ?? readActiveSid(projectRoot) ?? undefined;
  const assembled = await assembleReviewerContext({
    projectRoot,
    rid,
    ...(sessionId !== undefined ? { sessionId } : {})
  });
  const result = await runReviewer({
    rid,
    context: assembled.text,
    contextMeta: assembled.meta,
    projectRoot,
    ...(options.config !== undefined ? { configPath: options.config } : {})
  });
  if (!result.ok) {
    handleRunFailure(result, options, io, assembled.meta);
    return;
  }
  printRunSuccess(result, { rid, io, meta: assembled.meta }, { projectRoot, sessionId, options });
}

function handleRunFailure(
  result: Extract<ReviewerRunOutput, { ok: false }>,
  options: RunOptions,
  io: ProgramIO,
  meta: ReviewerContextMeta
): void {
  if (result.reason === 'schema-missing') {
    printRunFailure(io, options, {
      code: 'SCHEMA_MISSING',
      message: `Reviewer schema not found; searched: ${(result.schemaCandidates ?? []).join(', ')}`,
      nextActions: [
        'Fix the reviewer config schemaPath or place the schema at one of the searched paths.'
      ]
    });
    process.exitCode = 1;
    return;
  }
  printConfigSkip(result, options, io, meta);
}

function printConfigSkip(
  result: Extract<ReviewerRunOutput, { ok: false }>,
  options: RunOptions,
  io: ProgramIO,
  meta: ReviewerContextMeta
): void {
  const data = {
    envelope: result.envelope,
    context: result.contextMeta ?? meta,
    reason: result.reason,
    ...(options.write === true
      ? { written: false, writeSkippedReason: result.envelope.reason }
      : {})
  };
  printResult(
    io,
    ok(
      'reviewer.run',
      data,
      [],
      [
        `Configure the reviewer with: peaks reviewer config --provider <name:model> --provider <name:model>`
      ]
    ),
    isJson(options)
  );
}

type RunTarget = { rid: string; io: ProgramIO; meta: ReviewerContextMeta };

function printRunSuccess(
  result: Extract<ReviewerRunOutput, { ok: true }>,
  target: RunTarget,
  context: WriteContext
): void {
  const extras: RunExtras = {
    envelope: result.envelope,
    context: result.contextMeta ?? target.meta,
    distinctness: result.distinctness
  };
  if (context.options.write !== true) {
    printResult(target.io, ok('reviewer.run', extras), isJson(context.options));
    return;
  }
  if (result.skipped) {
    printResult(
      target.io,
      ok(
        'reviewer.run',
        { ...extras, written: false, writeSkippedReason: result.envelope.reason },
        []
      ),
      isJson(context.options)
    );
    return;
  }
  writeArtifacts({ envelope: result.envelope, context, target, extras });
}

type WriteArtifactsInput = {
  envelope: ReviewerEnvelope;
  context: WriteContext;
  target: RunTarget;
  extras: RunExtras;
};

function writeArtifacts({ envelope, context, target, extras }: WriteArtifactsInput): void {
  const { rid, io } = target;
  const { projectRoot, options } = context;
  const sessionId = context.sessionId ?? readActiveSid(projectRoot) ?? '';
  if (sessionId.length === 0) {
    printResult(
      io,
      fail(
        'reviewer.run',
        'MISSING_SESSION_ID',
        '--write needs an active session id; pass --session-id <id>',
        extras,
        ['Re-run with --session-id <sessionId>']
      ),
      isJson(options)
    );
    process.exitCode = 1;
    return;
  }
  try {
    printResult(
      io,
      ok('reviewer.run', {
        ...extras,
        written: true,
        artifacts: writeReviewerArtifacts({ projectRoot, sessionId, rid, envelope })
      }),
      isJson(options)
    );
  } catch (error) {
    printResult(
      io,
      fail('reviewer.run', 'ARTIFACT_WRITE_FAILED', getErrorMessage(error), extras),
      isJson(options)
    );
    process.exitCode = 1;
  }
}

export function registerRunCommand(reviewer: Command, io: ProgramIO): void {
  addJsonOption(
    reviewer
      .command('run')
      .description('Run the configured third-party reviewer on a slice.')
      .option('--rid <rid>', 'request id (slice) to review')
      .option('--write', 'write rd/third-party-review-<rid>.md + .json under the session runtime')
      .option('--session-id <id>', 'session id for --write (defaults to the active session)')
      .option(
        '--project <path>',
        'project root for schema resolution and --write (promotes to the git root)'
      )
      .option('--config <path>', 'reviewer config path (defaults to ~/.peaks/config.json)')
  ).action((options: RunOptions) => handleRun(options, io));
}
