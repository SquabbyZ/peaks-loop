/**
 * `peaks design prototype capture` — snapshot a local/loopback/LAN prototype at
 * the design viewports, optionally capture the same viewports from the locally
 * running implementation, and write a first-screen pixel diff for each pair.
 *
 * The command is advisory. Every refusal is a named code and exits 2; a
 * snapshot that was already written stays on disk and is named in the refusal.
 * A public URL is deferred, not fetched. A login wall without a storage state is
 * blocked, not screenshotted as a result.
 */
import { resolve } from 'node:path';

import { fail, ok } from 'peaks-loop-shared/result';

import { repoRelativeKey } from '../../../shared/path-utils.js';
import { getErrorMessage, printResult, type ProgramIO } from '../../../cli/cli-helpers.js';
import { PROTOTYPE_CAPTURE_CODES, capturePrototypePage } from './prototype-capture.js';
import { runPrototypeDiff } from './prototype-diff.js';
import { executeCapture } from './prototype-execute.js';
import { prepare } from './prototype-prepare.js';
import {
  runFailure,
  type CaptureOutcome,
  type DesignPrototypeCaptureOptions,
  type PrototypeRunDeps,
  type RunFailure
} from './prototype-run-model.js';
import { classifyPrototypeSource } from './prototype-source.js';
import { writeSnapshotMeta } from './prototype-snapshot.js';

export type { DesignPrototypeCaptureOptions, PrototypeRunDeps } from './prototype-run-model.js';

const COMMAND = 'design.prototype.capture';
const REFUSAL_EXIT_CODE = 2;
const UNEXPECTED_EXIT_CODE = 1;

const DEFAULT_DEPS: PrototypeRunDeps = {
  classify: classifyPrototypeSource,
  capture: capturePrototypePage,
  // Loaded lazily: `fidelity-static-server` imports `createServer` from
  // `node:http`, and the read-only proof replaces that namespace with a wrapper
  // exporting only `request`/`get`. A static import would break every command at
  // CLI startup under that proof.
  serve: async (bytes) => {
    const { servePrototype } = await import('../layout/fidelity-static-server.js');
    return servePrototype(bytes);
  },
  diff: runPrototypeDiff,
  now: () => new Date()
};

function refuse(
  io: ProgramIO,
  options: DesignPrototypeCaptureOptions,
  failure: RunFailure,
  data: Record<string, unknown>
): void {
  printResult(
    io,
    fail(COMMAND, failure.code, failure.message, data, failure.actions),
    options.json === true
  );
  process.exitCode = failure.exitCode ?? REFUSAL_EXIT_CODE;
}

function unexpectedFailure(message: string): RunFailure {
  return { ...runFailure(PROTOTYPE_CAPTURE_CODES.failed, message), exitCode: UNEXPECTED_EXIT_CODE };
}

/** Run one capture; the CLI action supplies IO and a unit test injects the deps. */
export async function runDesignPrototypeCapture(
  options: DesignPrototypeCaptureOptions,
  io: ProgramIO,
  deps: PrototypeRunDeps = DEFAULT_DEPS
): Promise<void> {
  const prepared = prepare(options, deps);
  if (!prepared.ok) {
    refuse(io, options, prepared, { projectRoot: resolve(options.project) });
    return;
  }
  const ready = prepared.prepared;
  const snapshotDir = repoRelativeKey(ready.paths.dir, ready.projectRoot);
  let outcome: CaptureOutcome;
  try {
    outcome = await executeCapture(ready, deps);
  } catch (error) {
    refuse(io, options, unexpectedFailure(getErrorMessage(error)), {
      projectRoot: ready.projectRoot,
      snapshotDir
    });
    return;
  }
  if (!outcome.ok) {
    refuse(io, options, outcome, { projectRoot: ready.projectRoot, snapshotDir });
    return;
  }
  try {
    writeSnapshotMeta(ready.paths, outcome.meta);
    printResult(io, ok(COMMAND, outcome.data), options.json === true);
    process.exitCode = 0;
  } catch (error) {
    refuse(io, options, unexpectedFailure(getErrorMessage(error)), {
      projectRoot: ready.projectRoot,
      snapshotDir
    });
  }
}
