/**
 *
 * Reads a checkpoint JSON (written by `peaks session checkpoint`) and
 * emits a structured markdown "resume context" block the skill can
 * prepend to its own prompt. Default behavior writes the block to
 * stdout so the skill (LLM) can pick it up directly.
 *
 * When the session has no checkpoint, the command classifies its artifact
 * tree instead of refusing: the `source` field says which read answered.
 */

import type { Command } from 'commander';
import { buildResumeContext } from '../../services/session/session-resume-service.js';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { classifyResume, type ResumeClassification } from '../../services/skill/resume-detector.js';
import { guardRuntimeSegment, runtimeRoot } from '../../shared/runtime-root.js';
import { getErrorMessage, type ProgramIO } from '../cli-helpers.js';

type SessionResumeOptions = {
  from?: string;
  project?: string;
  sessionId?: string;
  json?: boolean;
};

/** Error code the envelope carries when the artifact-tree classifier throws. */
const CLASSIFIER_FAILED = 'CLASSIFIER_FAILED';

/**
 * Classify the session's artifact tree, independent of checkpoints.
 *
 * The session id is the caller-supplied segment of the joined path, so it is
 * checked before `classifyResume` joins it. A throw from the classifier is
 * re-thrown as the NAMED `CLASSIFIER_FAILED` code: the no-checkpoint case must
 * not report "nothing to resume" just because the read failed.
 */
function classifyOrThrow(projectRoot: string, sessionId: string): ResumeClassification {
  const segment = guardRuntimeSegment(sessionId, 'session id');
  try {
    return classifyResume(segment, runtimeRoot(projectRoot).dir());
  } catch (error) {
    throw new Error(`${CLASSIFIER_FAILED}: ${getErrorMessage(error)}`);
  }
}

/** Print the classifier's verdict — the fallback the checkpoint list has none for. */
function writeClassifierResult(classification: ResumeClassification, asJson: boolean): void {
  if (asJson) {
    process.stdout.write(
      JSON.stringify({
        ok: true,
        data: { source: 'classifier', classification }
      }) + '\n'
    );
    return;
  }
  const point = classification.point === null ? '' : ` point=${classification.point}`;
  const state = classification.state === null ? '' : ` state=${classification.state}`;
  process.stdout.write(
    `resume classification (classifier): kind=${classification.kind}${point}${state}\n`
  );
}

function printResumeMissingPath(asJson: boolean | undefined): void {
  if (asJson === true) {
    process.stdout.write(
      JSON.stringify({
        ok: false,
        error: 'MISSING_PATH: pass --from <path> or --session-id <sid>'
      }) + '\n'
    );
  } else {
    process.stderr.write('MISSING_PATH: pass --from <path> or --session-id <sid>\n');
  }
  process.exitCode = 1;
}

function printResumeError(error: unknown, asJson: boolean | undefined): void {
  if (asJson === true) {
    process.stdout.write(JSON.stringify({ ok: false, error: getErrorMessage(error) }) + '\n');
  } else {
    process.stderr.write(getErrorMessage(error) + '\n');
  }
  process.exitCode = 1;
}

function writeResumeFromCheckpoint(fromPath: string, asJson: boolean): void {
  const ctx = buildResumeContext({ checkpointPath: fromPath });
  if (asJson) {
    process.stdout.write(
      JSON.stringify({
        ok: true,
        data: {
          source: 'checkpoints',
          sourcePath: ctx.sourcePath,
          relativeAgeLabel: ctx.relativeAgeLabel,
          checkpointAgeMs: ctx.checkpointAgeMs,
          markdown: ctx.markdown,
          snapshot: ctx.snapshot
        }
      }) + '\n'
    );
  } else {
    process.stdout.write(ctx.markdown + '\n');
  }
}

async function runSessionResumeAction(opts: SessionResumeOptions): Promise<void> {
  try {
    const projectRoot = resolveCanonicalProjectRoot(opts.project ?? process.cwd());
    let fromPath = opts.from;
    if (!fromPath && opts.sessionId) {
      const { latestCheckpointPath } =
        await import('../../services/session/session-checkpoint-service.js');
      const latest = latestCheckpointPath(projectRoot, opts.sessionId);
      if (!latest) {
        // No checkpoint is not "nothing to resume": the artifact tree
        // carries the canonical classification, so fall back to it instead
        // of making every consumer invent one.
        const classification = classifyOrThrow(projectRoot, opts.sessionId);
        writeClassifierResult(classification, opts.json === true);
        return;
      }
      fromPath = latest;
    }
    if (!fromPath) {
      printResumeMissingPath(opts.json);
      return;
    }
    writeResumeFromCheckpoint(fromPath, opts.json === true);
  } catch (error) {
    printResumeError(error, opts.json);
  }
}

export function registerSessionResumeCommand(session: Command, _io: ProgramIO): void {
  void _io;
  session
    .command('resume')
    .description(
      'Read a checkpoint JSON and emit a markdown "resume context" block ' +
        '(LLM-friendly structured format), or classify the artifact tree when ' +
        'the session has no checkpoint. Wire to peaks session * namespace.'
    )
    .option(
      '--from <path>',
      'path to a checkpoint JSON file (required, or use --session-id for latest)'
    )
    .option('--project <path>', 'project root (defaults to current directory)', process.cwd())
    .option(
      '--session-id <sid>',
      'use the latest checkpoint for this session id (alternative to --from)'
    )
    .option('--json', 'emit a JSON envelope { ok, data: { source, ... } }')
    .action(async (opts: SessionResumeOptions) => runSessionResumeAction(opts));
}
