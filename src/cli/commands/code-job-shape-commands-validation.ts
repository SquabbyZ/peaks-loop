import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import { fail } from 'peaks-loop-shared/result';

/** A non-Job decision names no Job; it records this valid, deterministic slug. */
const DEFAULT_SINGLE_TASK_JOB_ID = 'single-task';

export type DetectJobOpts = {
  isJob: string;
  rationale: string;
  suggestedJobId?: string;
  suggestedStrategy: string;
  confidence: string;
  force?: boolean;
  sessionId?: string;
  project?: string;
  prompt?: string;
  json?: boolean;
};

export function validateIsJob(io: ProgramIO, opts: DetectJobOpts): boolean {
  if (opts.isJob !== 'true' && opts.isJob !== 'false') {
    printResult(
      io,
      fail(
        'code.detect-job',
        'INVALID_FLAG',
        `--is-job must be true | false (got "${opts.isJob}")`,
        { provided: opts.isJob },
        ['Pass --is-job true or --is-job false']
      ),
      opts.json
    );
    process.exitCode = 1;
    return false;
  }
  return true;
}

export function validateStrategy(io: ProgramIO, opts: DetectJobOpts): 'single' | 'rotating' | null {
  if (opts.suggestedStrategy !== 'single' && opts.suggestedStrategy !== 'rotating') {
    printResult(
      io,
      fail(
        'code.detect-job',
        'INVALID_FLAG',
        `--suggested-strategy must be single | rotating (got "${opts.suggestedStrategy}")`,
        { provided: opts.suggestedStrategy },
        ['Pass --suggested-strategy single or --suggested-strategy rotating']
      ),
      opts.json
    );
    process.exitCode = 1;
    return null;
  }
  return opts.suggestedStrategy;
}

export function validateConfidence(
  io: ProgramIO,
  opts: DetectJobOpts
): 'high' | 'medium' | 'low' | null {
  if (opts.confidence !== 'high' && opts.confidence !== 'medium' && opts.confidence !== 'low') {
    printResult(
      io,
      fail(
        'code.detect-job',
        'INVALID_FLAG',
        `--confidence must be high | medium | low (got "${opts.confidence}")`,
        { provided: opts.confidence },
        ['Pass --confidence high | medium | low']
      ),
      opts.json
    );
    process.exitCode = 1;
    return null;
  }
  return opts.confidence;
}

export function resolveSuggestedJobId(io: ProgramIO, opts: DetectJobOpts): string | null {
  // The id names the Job a decision creates, so only a Job decision
  // requires one. A non-Job decision records the deterministic default;
  // an explicit id still wins for both values of --is-job.
  const suggestedJobId =
    opts.suggestedJobId ?? (opts.isJob === 'false' ? DEFAULT_SINGLE_TASK_JOB_ID : undefined);
  if (suggestedJobId === undefined) {
    printResult(
      io,
      fail(
        'code.detect-job',
        'INVALID_FLAG',
        '--suggested-job-id is required when --is-job true (it names the Job the decision creates)',
        { provided: null },
        [
          'Pass --suggested-job-id <slug> (lowercase, digits, dashes; 3-41 chars)',
          'Or answer --is-job false and let the id default to `single-task`'
        ]
      ),
      opts.json
    );
    process.exitCode = 1;
    return null;
  }
  const jidRe = /^[a-z0-9][a-z0-9-]{2,40}$/;
  if (!jidRe.test(suggestedJobId)) {
    printResult(
      io,
      fail(
        'code.detect-job',
        'INVALID_FLAG',
        `--suggested-job-id must match /^[a-z0-9][a-z0-9-]{2,40}$/ (got "${suggestedJobId}")`,
        { provided: suggestedJobId },
        ['Pass a slug-safe id (lowercase, digits, dashes; 3-41 chars)']
      ),
      opts.json
    );
    process.exitCode = 1;
    return null;
  }
  return suggestedJobId;
}

export function resolveJobShapeSession(
  io: ProgramIO,
  opts: DetectJobOpts,
  projectRoot: string,
  readActiveSid: (root: string) => string | null
): string | null {
  const sessionId = opts.sessionId ?? readActiveSid(projectRoot);
  if (sessionId === null) {
    printResult(
      io,
      fail(
        'code.detect-job',
        'NO_ACTIVE_SESSION',
        'no active session id; pass --session-id or set presence via `peaks skill presence:set peaks-code`',
        null,
        ['Re-run with --session-id <sid>']
      ),
      opts.json
    );
    process.exitCode = 1;
    return null;
  }
  // The sid reaches both the `last-prompt.txt` read and `writeJobShapeDecision`,
  // so one guard at resolution covers the file.
  if (isUnsafePathInput(sessionId)) {
    printResult(
      io,
      fail(
        'code.detect-job',
        'INVALID_SESSION_ID',
        `Invalid session id: ${sessionId} (must be a single path segment)`,
        { provided: sessionId },
        ['Pass a session id that is a single path segment']
      ),
      opts.json
    );
    process.exitCode = 1;
    return null;
  }
  return sessionId;
}

export function readPromptText(
  projectRoot: string,
  sessionId: string,
  promptOverride: string | undefined
): string {
  // Prompt source: explicit --prompt > last-prompt.txt > empty.
  let promptText = promptOverride ?? '';
  if (promptOverride === undefined) {
    const lastPromptPath = join(
      projectRoot,
      '.peaks',
      '_runtime',
      sessionId,
      'txt',
      'last-prompt.txt'
    );
    if (existsSync(lastPromptPath)) {
      try {
        promptText = readFileSync(lastPromptPath, 'utf8');
      } catch (error: unknown) {
        // Missing or unreadable prompt file: keep the empty fallback.
        void error;
        promptText = '';
      }
    }
  }
  return promptText;
}
