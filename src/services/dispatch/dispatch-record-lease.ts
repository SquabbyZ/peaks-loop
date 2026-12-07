/**
 * Detached worktree-lease auto-release owned by the dispatch lifecycle.
 *
 * Split out of `dispatch-record-writer.ts`: the release spawns a child
 * process, which is a different concern from the record's on-disk format,
 * and its failure path emits an observability event rather than touching
 * the record.
 */
import type { ChildProcess } from 'node:child_process';

import { emitLeaseEvent } from '../observability/observability-service.js';

/** The 16-hex lease id the gate and the release CLI both use. */
const LEASE_ID_PATTERN = /^[a-f0-9]{16}$/;

/**
 * auto-release for the lease owned by a dispatch. Called from
 * `markCompleted` (terminal status) and from the heartbeat CLI
 * (`--status done`).
 *
 * Design:
 * - The release subprocess is spawned ASYNC and detached. The
 *   finalize-time caller (heartbeat / share / dispatch reducer)
 *   does NOT await it; the caller's job is to record the
 *   finalization, not to wait for the lease cleanup.
 * - Failures are swallowed (best-effort, same as `git worktree
 *   remove` inside `peaks worktree release` itself). The next
 *   `peaks worktree gc` pass is the safety net.
 * - Idempotent: re-calling with the same leaseId is a no-op on
 *   the release side (the CLI refuses to re-release an already-
 *   released lease; see Part 1 release command).
 * - The leaseId MUST be 16-hex (same regex the gate uses). Any
 *   other value is silently ignored — we never shell out to
 *   `peaks worktree release` with attacker-controlled input.
 */
export function tryAutoReleaseLease(args: {
  projectRoot: string;
  sessionId: string;
  leaseId: string;
  /** Best-effort logging hook (e.g. logger.writeLogEntry). Returns null on failure. */
  logger?: (line: string) => void;
}): void {
  if (typeof args.leaseId !== 'string' || !LEASE_ID_PATTERN.test(args.leaseId)) {
    return;
  }
  if (typeof args.projectRoot !== 'string' || args.projectRoot.length === 0) {
    return;
  }
  // Spawn detached. The CLI itself runs `git worktree remove` and
  // marks the lease released; we trust its at-least-once semantics.
  // `node:child_process` is loaded via dynamic import so this module
  // remains ESM-compatible (the compiled heartbeat CLI throws
  // `require is not defined` if we use `require` here).
  void spawnLeaseReleaseChild(args);
  // NB: we deliberately do NOT log per-call here — every heartbeat
  // that reports done in a busy session would otherwise spam the
  // log. The release CLI itself emits a structured envelope on
  // success; that's the audit record.
  if (args.logger !== undefined) {
    args.logger(`peaks.worktree.autoRelease leaseId=${args.leaseId} sessionId=${args.sessionId}`);
  }
}

/**
 * Spawn the detached `peaks worktree release` subprocess.
 * PRD-002b slice 6: extracted from `tryAutoReleaseLease` so the
 * public wrapper stays under the `max-lines-per-function: 50`
 * ESLint ceiling. Behavior is byte-identical to the previous
 * inline IIFE.
 */
async function spawnLeaseReleaseChild(args: {
  projectRoot: string;
  sessionId: string;
  leaseId: string;
}): Promise<void> {
  let spawned = false;
  try {
    const cp = await import('node:child_process');
    const child = cp.spawn(
      process.execPath,
      [
        process.argv[1] ?? '',
        'worktree',
        'release',
        '--lease-id',
        args.leaseId,
        '--project',
        args.projectRoot,
        '--session',
        args.sessionId,
        '--json'
      ],
      // `pipe` rather than `ignore` so a spawn failure (e.g. ENOENT
      // on process.argv[1] in a test) shows up on stderr instead
      // of vanishing into the void. The release CLI is short-lived
      // so buffering is irrelevant.
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: true }
    );
    spawned = true;
    wireReleaseChildOutput(child);
    child.unref();
  } catch (e) {
    // auto-release failures to the observability stream so the
    // dashboard can alert. The spawn-attempt itself threw (not
    // a child-process exit-code failure — those are not
    // catchable from the parent because the child is detached
    // and unref'd). emitLeaseEvent is fire-and-forget; it
    // returns a result we don't inspect.
    emitLeaseEvent({
      sessionId: args.sessionId,
      projectRoot: args.projectRoot,
      kind: 'autoRelease-failed',
      leaseId: args.leaseId,
      reason: (e as Error).message
    });
  }
  if (spawned) {
    // Record the success path. Idempotent with the manual
    // `peaks worktree release` metric — the release CLI itself
    // emits a 'release' event when it runs and lands. Two
    // events for one logical release is acceptable; the
    // dashboard can dedup or count both under
    // lease.autoRelease.count.
    emitLeaseEvent({
      sessionId: args.sessionId,
      projectRoot: args.projectRoot,
      kind: 'autoRelease',
      leaseId: args.leaseId
    });
  }
}

/** Wire the debug / drain handlers onto the spawned child's stdio. */
function wireReleaseChildOutput(child: ChildProcess): void {
  if (process.env.PEAKS_WORKTREE_LEASE_DEBUG) {
    child.stderr?.on('data', (d: Buffer) =>
      process.stderr.write(`[release] ${d.toString('utf8')}`)
    );
    child.stdout?.on('data', (d: Buffer) =>
      process.stderr.write(`[release] ${d.toString('utf8')}`)
    );
    child.on('error', (e) => process.stderr.write(`[release error] ${e.message}\n`));
    child.on('exit', (code) => process.stderr.write(`[release exit] code=${code}\n`));
  } else {
    child.stderr?.on('data', () => {
      /* drain */
    });
    child.stdout?.on('data', () => {
      /* drain */
    });
    child.on('error', () => {
      /* detached best-effort */
    });
  }
}
