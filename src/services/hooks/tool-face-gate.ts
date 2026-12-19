/**
 * Tool-face refusal point at `peaks hook handle`: when the hook payload or
 * environment names a dispatch record whose declared tool face excludes the
 * invoked tool, deny the tool, record a `tool-face` violation trace on the
 * record, and force the bounded subtask into its failed terminal state.
 *
 * With no record context this gate returns not-handled and the existing hook
 * flow continues unchanged. When a record path IS supplied but is unsafe or
 * unreadable it fails closed (denies and logs a trace line) rather than
 * passing the tool through.
 */
import { writeLogEntry } from '../log/logger.js';
import { assertSafeDispatchRecordPath } from '../security/safe-settings-path.js';
import { buildBorderViolation, evaluateToolFace } from '../dispatch/borders-evaluator.js';
import { recordBorderViolation } from '../dispatch/borders-enforcement.js';
import { isCancelledRecord } from '../dispatch/cancel-guard.js';
import type { BorderViolation } from '../dispatch/borders-types.js';
import { readRecord } from '../dispatch/dispatch-record-read.js';
import type { DispatchRecord } from '../dispatch/dispatch-record-types.js';

export type ToolFaceGateResult =
  | { readonly handled: false }
  | { readonly handled: true; readonly decision: 'deny'; readonly reason: string };

type LoadedRecord =
  | { readonly ok: true; readonly record: DispatchRecord; readonly safePath: string }
  | { readonly ok: false; readonly kind: 'unsafe' | 'unreadable'; readonly reason: string };

const RECORD_ENV = 'PEAKS_DISPATCH_RECORD';
const PAYLOAD_KEYS = ['dispatchRecordPath', 'dispatch_record', 'peaks_dispatch_record'] as const;

function payloadRecordPath(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  for (const key of PAYLOAD_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function resolveRecordPath(
  payload: unknown,
  env: Record<string, string | undefined>
): string | undefined {
  const fromEnv = env[RECORD_ENV];
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
  return payloadRecordPath(payload);
}

function loadSafeRecord(recordPath: string, projectRoot: string): LoadedRecord {
  let safePath: string;
  try {
    safePath = assertSafeDispatchRecordPath(recordPath, projectRoot);
  } catch (error) {
    return { ok: false, kind: 'unsafe', reason: (error as Error).message };
  }
  try {
    return { ok: true, record: readRecord(safePath), safePath };
  } catch (error) {
    return { ok: false, kind: 'unreadable', reason: (error as Error).message };
  }
}

function traceContextDenial(input: {
  readonly projectRoot: string;
  readonly recordPath: string;
  readonly toolName: string;
  readonly kind: 'unsafe' | 'unreadable';
  readonly reason: string;
}): void {
  writeLogEntry({
    ts: new Date().toISOString(),
    level: 'warn',
    command: 'hook.tool-face',
    msg: 'denied-context',
    data: {
      projectRoot: input.projectRoot,
      recordPath: input.recordPath,
      tool: input.toolName,
      kind: input.kind,
      reason: input.reason
    }
  });
}

/** Evaluate one hook tool against the referenced dispatch record's tool face. */
export function handleToolFaceGate(
  projectRoot: string,
  toolName: string,
  parsedPayload: unknown,
  env: Record<string, string | undefined>
): ToolFaceGateResult {
  const recordPath = resolveRecordPath(parsedPayload, env);
  if (recordPath === undefined) return { handled: false };
  const loaded = loadSafeRecord(recordPath, projectRoot);
  if (!loaded.ok) {
    const label =
      loaded.kind === 'unsafe' ? 'dispatch record path is unsafe' : 'dispatch record is unreadable';
    const reason = `tool-face denied: ${label} for tool "${toolName}": ${loaded.reason}`;
    traceContextDenial({
      projectRoot,
      recordPath,
      toolName,
      kind: loaded.kind,
      reason: loaded.reason
    });
    return { handled: true, decision: 'deny', reason };
  }
  if (isCancelledRecord(loaded.record)) {
    return {
      handled: true,
      decision: 'deny',
      reason: `tool-face denied: dispatch record is cancelled for tool "${toolName}"`
    };
  }
  const face = loaded.record.borders?.toolFace;
  if (face === undefined) return { handled: false };
  const evaluation = evaluateToolFace(face.allowedTools, toolName, face.role);
  if (evaluation.allowed) return { handled: false };
  const skeleton = buildBorderViolation(
    'tool-face',
    face.role,
    face.allowedTools,
    evaluation.tool,
    evaluation.message
  );
  const violation: BorderViolation = { ...skeleton, evidence: `tool:${toolName}` };
  recordBorderViolation({ recordPath: loaded.safePath, violation, projectRoot });
  return { handled: true, decision: 'deny', reason: evaluation.message };
}
