/**
 *
 * Owns: detect-job (write JobShapeDecision), read-job-shape (read+print).
 */

import type { Command } from 'commander';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';
import {
  writeJobShapeDecision,
  JobShapeDecisionError,
  JOB_SHAPE_NOT_DECIDED,
  JOB_SHAPE_ALREADY_DECIDED
} from '../../services/code/job-shape-decision.js';
import { findProjectRoot } from '../../services/config/config-safety.js';
import { getSkillPresence } from '../../services/skills/skill-presence-service.js';
import { registerCodeJobShapeReadCommand } from './code-job-shape-commands-read-job-shape.js';
import {
  validateIsJob,
  validateStrategy,
  validateConfidence,
  resolveSuggestedJobId,
  resolveJobShapeSession,
  readPromptText,
  type DetectJobOpts
} from './code-job-shape-commands-validation.js';

export function registerCodeJobShapeCommands(code: Command, io: ProgramIO): void {
  // The CLI is a *recorder*, not a judge. The LLM supplies the verdict
  // (--is-job, --rationale, --suggested-job-id, --suggested-strategy,
  // --confidence); the CLI validates the shape, stamps `decidedAt`
  // server-side, and writes to `.peaks/_runtime/<sessionId>/job-shape.json`.
  addJsonOption(
    code
      .command('detect-job')
      .description(
        "v3.1.1 Step 0.8: record the LLM's Job-shape judgement. CLI is a recorder, NOT a detector. " +
          'Pass --is-job true|false and --rationale <text>; --suggested-job-id <slug> is required ' +
          'when --is-job true and defaults to `single-task` when false. ' +
          'Downstream steps call `peaks code read-job-shape` and refuse to proceed if missing.'
      )
      .requiredOption('--is-job <bool>', "true | false (the LLM's semantic verdict)")
      .requiredOption('--rationale <text>', '1-3 sentences the LLM writes explaining the call')
      .option(
        '--suggested-job-id <jid>',
        'LLM-chosen stable id, slug-safe (/^[a-z0-9][a-z0-9-]{2,40}$/). ' +
          'Required when --is-job true; defaults to `single-task` when --is-job false.'
      )
      .option('--suggested-strategy <single|rotating>', 'single | rotating', 'single')
      .option('--confidence <high|medium|low>', 'high | medium | low', 'medium')
      .option('--force', 'overwrite an existing decision file')
      .option('--session-id <sid>', 'override session id (default: read from active presence)')
      .option('--project <path>', 'target project root (default: findProjectRoot(cwd))')
      .option(
        '--prompt <text>',
        'override the prompt hashed into promptHash (default: read last-prompt.txt if present, else empty)'
      )
  ).action((opts: DetectJobOpts) => runDetectJob(io, opts));

  // Read-only validator. Downstream steps call this to refuse to proceed if
  // the LLM has not yet recorded a decision. The command lives in
  // code-job-shape-commands-read-job-shape.ts; the active-sid reader is passed
  // in so the presence-reading `catch` is not duplicated into a second
  // silent-swallow site.
  registerCodeJobShapeReadCommand(code, io, readActiveSidForJobShape);
}

type DecisionInput = {
  projectRoot: string;
  sessionId: string;
  suggestedJobId: string;
  promptText: string;
  strategy: 'single' | 'rotating';
  confidence: 'high' | 'medium' | 'low';
};

function writeAndPrintDecision(io: ProgramIO, opts: DetectJobOpts, input: DecisionInput): void {
  const { projectRoot, sessionId, suggestedJobId, promptText, strategy, confidence } = input;
  const record = writeJobShapeDecision(
    projectRoot,
    sessionId,
    {
      isJob: opts.isJob === 'true',
      rationale: opts.rationale,
      suggestedJobId,
      suggestedStrategy: strategy,
      confidence,
      prompt: promptText
    },
    { force: opts.force === true }
  );
  printResult(
    io,
    ok(
      'code.detect-job',
      {
        sessionId: record.sessionId,
        promptHash: record.promptHash,
        decision: record.decision,
        schemaVersion: record.schemaVersion
      },
      [],
      [
        `Decision recorded: isJob=${record.decision.isJob} strategy=${record.decision.suggestedStrategy} confidence=${record.decision.confidence}`,
        `File: .peaks/_runtime/${record.sessionId}/job-shape.json`
      ]
    ),
    opts.json
  );
}

function handleDetectJobError(io: ProgramIO, opts: DetectJobOpts, err: unknown): void {
  if (err instanceof JobShapeDecisionError) {
    const code =
      err.code === JOB_SHAPE_ALREADY_DECIDED
        ? JOB_SHAPE_ALREADY_DECIDED
        : err.code === JOB_SHAPE_NOT_DECIDED
          ? JOB_SHAPE_NOT_DECIDED
          : err.code;
    printResult(
      io,
      fail('code.detect-job', code, err.message, err.details ?? null, [
        err.code === JOB_SHAPE_ALREADY_DECIDED
          ? 'Re-run with --force to overwrite the existing decision.'
          : 'Re-run with valid flags.'
      ]),
      opts.json
    );
    process.exitCode = 1;
    return;
  }
  printResult(
    io,
    fail('code.detect-job', 'DETECT_JOB_FAILED', getErrorMessage(err), null, [
      'Verify the flags and try again'
    ]),
    opts.json
  );
  process.exitCode = 1;
}

async function runDetectJob(io: ProgramIO, opts: DetectJobOpts): Promise<void> {
  try {
    if (!validateIsJob(io, opts)) return;
    const strategy = validateStrategy(io, opts);
    if (strategy === null) return;
    const confidence = validateConfidence(io, opts);
    if (confidence === null) return;
    const suggestedJobId = resolveSuggestedJobId(io, opts);
    if (suggestedJobId === null) return;
    const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
    const sessionId = resolveJobShapeSession(io, opts, projectRoot, readActiveSidForJobShape);
    if (sessionId === null) return;
    const promptText = readPromptText(projectRoot, sessionId, opts.prompt);
    writeAndPrintDecision(io, opts, {
      projectRoot,
      sessionId,
      suggestedJobId,
      promptText,
      strategy,
      confidence
    });
  } catch (err) {
    handleDetectJobError(io, opts, err);
  }
}

// Both detect-job and read-job-shape need to read the active sid from
// presence. Kept in this module so the presence-reading `catch` is not
// duplicated into a second silent-swallow site.
function readActiveSidForJobShape(projectRoot: string): string | null {
  try {
    const presence = getSkillPresence(projectRoot);
    if (presence === null || presence === undefined) return null;
    return presence.sessionId ?? null;
  } catch (error: unknown) {
    void error; // Presence read failure: no active sid for this call.
    return null;
  }
}
