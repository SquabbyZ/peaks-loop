// src/cli/exec-fast-path.ts
//
// First stop for `peaks exec`: when argv is the plain real-run form and a
// session daemon answers (or lazily starts), forward the run there and print
// the daemon's rendered stdout/stderr/exit code. Every other shape, and every
// daemon problem before the request is acked, returns `null` so the caller
// falls through to the existing lazy `exec` command route unchanged.
//
// Nothing heavy is imported on the common path: the session resolver and the
// daemon client load lazily only after the argv has matched.

import { resolve } from 'node:path';

import type { ProgramIO } from './cli-helpers.js';
import { parseExecFastArgv, type ParsedExecFastArgv } from './exec-fast-argv.js';
import { resolveManifestPathLight } from './exec-fast-root.js';
import { resolveExecProjectRoot } from '../services/exec/exec-project-root.js';

const defaultIo: ProgramIO = {
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`)
};

async function renderInterrupted(
  parsed: ParsedExecFastArgv,
  projectLabel: string
): Promise<number> {
  const { renderExecFailure } = await import('../services/exec/exec-result-render.js');
  const { ExecRunnerError } = await import('../services/exec/exec-types.js');
  const error = new ExecRunnerError(
    'EXEC_DAEMON_RUN_INTERRUPTED',
    'The exec daemon exited during the run; the task may have started, so it was not retried.'
  );
  return renderExecFailure(
    defaultIo,
    error,
    { manifest: parsed.manifest, projectRoot: projectLabel },
    parsed.json
  );
}

/** Handle a fast-path `peaks exec` invocation; `null` means fall back to Commander. */
export async function tryExecFastPath(argv: readonly string[]): Promise<number | null> {
  const parsed = parseExecFastArgv(argv);
  if (parsed === null) return null;
  const cwd = process.cwd();
  const projectRoot =
    parsed.project === undefined ? resolveExecProjectRoot(cwd) : resolve(cwd, parsed.project);
  const projectLabel = parsed.project ?? projectRoot;
  const { resolveExecDaemonSessionId } = await import('../services/exec/exec-daemon-session.js');
  const { runViaExecDaemon } = await import('../services/exec/exec-daemon-client.js');
  const sessionId = resolveExecDaemonSessionId(projectRoot, process.env);
  const manifestPath = resolveManifestPathLight(projectRoot, parsed.manifest, cwd);
  const outcome = await runViaExecDaemon({
    projectRoot,
    sessionId,
    manifestPath,
    manifestLabel: parsed.manifest,
    projectLabel,
    ...(parsed.jobs === undefined ? {} : { jobs: parsed.jobs }),
    runner: parsed.runner,
    json: parsed.json
  });
  if (outcome.kind === 'fallback') return null;
  if (outcome.kind === 'interrupted') return renderInterrupted(parsed, projectLabel);
  if (outcome.stdout.length > 0) process.stdout.write(outcome.stdout);
  if (outcome.stderr.length > 0) process.stderr.write(outcome.stderr);
  return outcome.exitCode;
}
