import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { isLockTimeoutError, withFileLockSync } from './file-lock.js';
import { ProcessSupervisor } from './process-supervisor.js';
import { LifecycleOwner } from './lifecycle.js';
import { VendorAdapterRegistry } from './vendor/registry.js';
import { ClaudeAdapter } from './vendor/claude-adapter.js';
import { CodexAdapter } from './vendor/codex-adapter.js';
import { CopilotAdapter } from './vendor/copilot-adapter.js';
import { PromptBuilder } from './prompt-builder.js';
import { AutoCompactAdapter } from './auto-compact-adapter.js';

/** Structured bounded-subtask declaration carried into a detached launch. */
export interface DispatchBordersPayload {
  readonly version: 1;
  readonly stepBudget: { readonly maxSteps: number };
  readonly costBudget: { readonly maxCostUsd: number };
  readonly toolFace: {
    readonly role: string;
    readonly allowedTools: readonly string[];
    readonly source: 'role-registry' | 'default';
  };
  readonly stopAssertion: { readonly gate: string; readonly ref: string };
  readonly failureExit: {
    readonly path: 'repair-loop-blocked-txt';
    // eslint-disable-next-line no-magic-numbers
    readonly maxRepairCycles: 3;
    readonly blockCommand: 'peaks job block';
  };
}

export interface DispatchInput {
  sid: string;
  rid: string;
  role: 'rd' | 'qa' | 'ui' | 'txt' | 'general-purpose';
  vendor: 'claude' | 'codex' | 'copilot';
  userTask: string;
  files: string[];
  refs: string[];
  runtimeDir: string;
  subAgentsDir: string;
  verbatimBlocks?: string[];
  /** Additive border declaration; omitted by direct callers keeps the old shape. */
  borders?: DispatchBordersPayload;
}
export interface DispatchResult {
  pid: number;
  dispatchRecordPath: string;
  child?: ChildProcess;
  /**
   * Typed launch failure, or `null` when the vendor CLI started. A vendor CLI
   * that is not installed is an expected environment, not a crash: the ENOENT
   * used to surface as an unhandled 'error' event (see ProcessSupervisor.spawn)
   * and escape every awaiting caller's promise chain.
   */
  spawnError: NodeJS.ErrnoException | null;
}

export async function dispatchDetached(i: DispatchInput): Promise<DispatchResult> {
  const registry = new VendorAdapterRegistry([
    new ClaudeAdapter(),
    new CodexAdapter(),
    new CopilotAdapter()
  ]);
  const adapter = registry.get(i.vendor);
  if (!adapter) throw new Error(`vendor adapter not registered: ${i.vendor}`);

  const pb = new PromptBuilder();
  const ac = new AutoCompactAdapter();
  // `adapter.maxPromptBytes / 40` as its `vendor-window` — 204.8 for the claude
  // adapter. That is not a context window (it is a prompt BYTE budget divided by
  // forty), and the child was then told to measure "85% of" it, with no way to
  // tell the number was fabricated. peaks-loop does not know the child's window
  // here — the child's own harness owns it — so the attribute is omitted rather
  // than invented.
  const marker = ac.marker({ rid: i.rid, sid: i.sid });
  const prompt = pb.assemble({
    rid: i.rid,
    role: i.role,
    vendor: i.vendor,
    files: i.files,
    refs: i.refs,
    userTask: i.userTask,
    verbatimBlocks: [marker, ...(i.verbatimBlocks ?? [])]
  });

  const args = adapter.headlessArgs(prompt, {
    autoCompactMarker: marker,
    ...(i.borders !== undefined
      ? {
          toolFace: i.borders.toolFace.allowedTools,
          maxSteps: i.borders.stepBudget.maxSteps
        }
      : {})
  });

  const dir = join(i.runtimeDir, i.rid);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'owner-session'), i.sid);

  const recPath = detachedRecordPath(i);
  writeDispatchRecord(i, null, recPath);

  const sup = new ProcessSupervisor({ runtimeDir: i.runtimeDir });
  const lo = new LifecycleOwner(i.runtimeDir);
  // F2: in-shell background subprocess. The `detach` field is retained
  // for backward compat with the public SpawnOpts surface but is now a
  // no-op (ProcessSupervisor forces detached:false). Pass `false` to
  // reflect the post-F2 contract explicitly.
  const handle = await sup.spawn(adapter.binary, args, {
    detach: false,
    rid: i.rid,
    env: { ...process.env, PEAKS_DISPATCH_RECORD: recPath }
  });
  // `settled` never rejects; it carries the launch outcome as a value. Awaiting
  // it here is what makes a missing vendor CLI an assertable result rather than
  // an exception thrown from outside this function's promise chain.
  const spawnError = (await handle.settled) ?? null;
  lo.register(handle.pid, i.rid, i.sid);
  if (spawnError !== null) writeDispatchRecord(i, spawnError, recPath);

  return { pid: handle.pid, dispatchRecordPath: recPath, child: handle.child, spawnError };
}

function detachedRecordPath(i: DispatchInput): string {
  return resolve(i.subAgentsDir, `dispatch-${i.rid}-${Date.now()}.json`);
}

/**
 * Write the detached dispatch record. Exported so the real writer can be driven
 * directly by a test and judged through the root reader.
 *
 * The record is a schema-valid v4.1.0 dispatch record: `readRecord` /
 * `upgradeRecord` require `version`, `role`, `requestId`, `sessionId`, `prompt`,
 * `toolCall` and `createdAt`, and every other field is written explicitly so a
 * live detached child is visible to `judgeDispatchLiveness` instead of being
 * skipped as an unreadable file. The prior placeholder (`{rid, mode, vendor,
 * status, heartbeats, at}`) had no `version`/`requestId`/`createdAt`, so the
 * liveness probe could never see a detached dispatch.
 */
function buildDetachedRecordPayload(
  i: DispatchInput,
  spawnError: NodeJS.ErrnoException | null
): Record<string, unknown> {
  return {
    version: '4.1.0',
    createdAt: new Date().toISOString(),
    completedAt: null,
    outcome: spawnError ? 'failed' : 'no-execution',
    artifactPaths: [],
    disposed: false,
    disposedAt: null,
    role: i.role,
    requestId: i.rid,
    sessionId: i.sid,
    prompt: i.userTask,
    toolCall: { name: 'Task', args: {}, toolCallVersion: '2.0.0' },
    batchId: 'detached',
    heartbeats: [],
    lastBeatAt: null,
    status: spawnError ? 'failed' : 'running',
    stage: null,
    leaseId: null,
    isolationStartedAt: null,
    serviceKill: [],
    mergeBackAttempts: 0,
    workflowId: null,
    graphNodeId: null,
    graphRef: null,
    mode: 'detached',
    vendor: i.vendor,
    autoCompactEvents: [],
    tokenUsage: null,
    auditPlan: null,
    ...(i.borders !== undefined ? { borders: i.borders } : {}),
    // The record must not claim a child is running when the launch failed —
    // that is the on-disk form of "looks green, checked nothing".
    ...(spawnError ? { spawnError: { code: spawnError.code, message: spawnError.message } } : {}),
    at: Date.now()
  };
}

const TERMINAL_RECORD_STATUSES: ReadonlySet<unknown> = new Set([
  'cancelled',
  'done',
  'failed',
  'no-execution',
  'never-started',
  'unreadable'
]);

/** An existing record that is terminal (or unreadable) must not be overwritten. */
function hasTerminalExistingRecord(recPath: string): boolean {
  if (!existsSync(recPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(recPath, 'utf8')) as { status?: unknown } | null;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return true;
    return TERMINAL_RECORD_STATUSES.has(parsed.status);
  } catch (error) {
    void error;
    return true;
  }
}

export interface WriteDispatchRecordOptions {
  /** Upper bound on the shared record-lock retry wait (defaults to 30s). */
  readonly lockMaxWaitMs?: number;
}

/**
 * The launch failed (`spawnError` non-null) but the record lock stayed held
 * past the wait bound, so the failure could not be written over the existing
 * record. Thrown instead of silently returning the untouched path.
 */
export class SpawnErrorRecordUnwrittenError extends Error {
  readonly code = 'SPAWN_ERROR_RECORD_UNWRITTEN';
  readonly recordPath: string;
  readonly spawnErrorCode: string | undefined;

  constructor(recordPath: string, spawnError: NodeJS.ErrnoException) {
    super(
      `SPAWN_ERROR_RECORD_UNWRITTEN: spawnError (${spawnError.code ?? 'unknown'}) ` +
        `could not be written to ${recordPath}; the existing record was left untouched`
    );
    this.name = 'SpawnErrorRecordUnwrittenError';
    this.recordPath = recordPath;
    this.spawnErrorCode = spawnError.code;
  }
}

function writeLockedRecord(
  recPath: string,
  i: DispatchInput,
  spawnError: NodeJS.ErrnoException | null
): void {
  mkdirSync(dirname(recPath), { recursive: true });
  writeFileSync(recPath, JSON.stringify(buildDetachedRecordPayload(i, spawnError), null, 2));
}

export function writeDispatchRecord(
  i: DispatchInput,
  spawnError: NodeJS.ErrnoException | null,
  recordPath?: string,
  options: WriteDispatchRecordOptions = {}
): string {
  const recPath = recordPath ?? detachedRecordPath(i);
  const lockOptions =
    options.lockMaxWaitMs !== undefined ? { maxWaitMs: options.lockMaxWaitMs } : {};
  try {
    withFileLockSync(
      recPath,
      () => {
        if (hasTerminalExistingRecord(recPath)) return;
        writeLockedRecord(recPath, i, spawnError);
      },
      lockOptions
    );
  } catch (error) {
    if (!isLockTimeoutError(error)) throw error;
    if (existsSync(recPath)) {
      if (spawnError !== null) throw new SpawnErrorRecordUnwrittenError(recPath, spawnError);
      return recPath;
    }
    throw error;
  }
  return recPath;
}
