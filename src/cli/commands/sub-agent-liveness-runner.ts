/**
 * `peaks sub-agent liveness` — a READ-ONLY probe over one session's dispatch
 * records. It answers one question for the orchestrator: is any sub-agent really
 * running right now? It never writes, never finalizes, never mutates a record.
 *
 * The verdict comes from `judgeDispatchLiveness` (status + heartbeat age +
 * optional detached pid + optional observed-agent list). The optional
 * `--observed-agents <file>` takes a `ListAgents`-shaped JSON array: an entry
 * observes a dispatch when its stringified text contains the record's requestId
 * (case-insensitive substring). A record that list does not mention is reported
 * `quiet` / `not-observed`, even if its own record says `running`.
 *
 * Users never type this command; the LLM runs it on their behalf.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import { isSinglePathSegment } from '../../services/session/getSessionDir.js';
import { readRecord } from '../../services/dispatch/dispatch-record-read.js';
import type { DispatchRecord } from '../../services/dispatch/dispatch-record-types.js';
import {
  DEFAULT_QUIET_AFTER_MS,
  judgeDispatchLiveness,
  readDetachedPidSignal,
  type LivenessState
} from '../../services/dispatch/dispatch-liveness.js';
import { safeRecordPath } from './share-record-paths.js';

export interface LivenessOptions {
  project?: string;
  sessionId?: string;
  quietAfterMs?: string;
  observedAgents?: string;
  json?: boolean;
}

export interface LivenessRow {
  readonly recordPath: string;
  readonly role: string;
  readonly requestId: string;
  readonly status: string;
  readonly liveness: LivenessState;
  readonly ageMs: number;
  readonly lastBeatAgoMs: number | null;
  readonly reason: string;
  readonly borderViolationCount?: number;
  readonly borderViolation?: string;
}

export interface LivenessData {
  readonly dispatches: LivenessRow[];
  readonly liveCount: number;
  readonly quietCount: number;
  readonly neverStartedCount: number;
  readonly unknownCount: number;
  readonly anyLive: boolean;
  readonly sessionId: string;
}

interface ProbeInput {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly quietAfterMs: number;
  readonly observedAgents: readonly unknown[] | null;
}

export async function runLiveness(options: LivenessOptions, io: ProgramIO): Promise<void> {
  const asJson = options.json === true;
  try {
    const probe = resolveProbeInput(options);
    if (!probe.ok) {
      printResult(io, probe.failure, asJson);
      process.exitCode = 1;
      return;
    }
    const result = probeRecords(probe.value);
    printResult(
      io,
      ok('sub-agent.liveness', result.data, result.warnings, buildHints(result.data)),
      asJson
    );
  } catch (error: unknown) {
    printResult(
      io,
      fail('sub-agent.liveness', 'LIVENESS_ERROR', getErrorMessage(error), { ok: false } as never, [
        'Inspect the error; the probe made no changes.'
      ]),
      asJson
    );
    process.exitCode = 1;
  }
}

function resolveProbeInput(
  options: LivenessOptions
): { ok: true; value: ProbeInput } | { ok: false; failure: ReturnType<typeof fail> } {
  const quietAfterMs = parseQuietAfterMs(options.quietAfterMs);
  if (quietAfterMs === null) {
    return {
      ok: false,
      failure: fail(
        'sub-agent.liveness',
        'INVALID_QUIET_AFTER_MS',
        '--quiet-after-ms must be a positive whole number of milliseconds',
        { ok: false } as never,
        ['Omit the flag to use the 5-minute default.']
      )
    };
  }
  // The session id is the last caller-supplied segment of two paths this probe
  // builds (`.peaks/_sub_agents/<sid>` and `.peaks/_runtime/<sid>/detached/...`).
  // Validate it BEFORE any filesystem read so a traversal value cannot escape.
  const explicitSession = options.sessionId;
  if (explicitSession !== undefined && !isSinglePathSegment(explicitSession)) {
    return { ok: false, failure: invalidSessionFailure() };
  }
  const observed = readObservedAgents(options.observedAgents);
  if (!observed.ok) {
    return { ok: false, failure: observed.failure };
  }
  const projectRoot = resolve(options.project ?? process.cwd());
  const sessionId = explicitSession ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  return {
    ok: true,
    value: { projectRoot, sessionId, quietAfterMs, observedAgents: observed.value }
  };
}

/** Refuse a traversal session id without echoing the caller's raw value. */
function invalidSessionFailure(): ReturnType<typeof fail> {
  return fail(
    'sub-agent.liveness',
    'INVALID_SESSION_ID',
    '--session-id must be a single path segment (no separators or "..").',
    { ok: false } as never,
    ['Pass the session id alone, or omit --session-id to use the active session.']
  );
}

function parseQuietAfterMs(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_QUIET_AFTER_MS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readObservedAgents(
  path: string | undefined
):
  { ok: true; value: readonly unknown[] | null } | { ok: false; failure: ReturnType<typeof fail> } {
  if (path === undefined) return { ok: true, value: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolve(path), 'utf8'));
  } catch (error: unknown) {
    return {
      ok: false,
      failure: fail(
        'sub-agent.liveness',
        'OBSERVED_AGENTS_UNREADABLE',
        `Could not read the observed-agent list: ${getErrorMessage(error)}`,
        { ok: false } as never,
        ['Pass a JSON array, or omit --observed-agents.']
      )
    };
  }
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      failure: fail(
        'sub-agent.liveness',
        'OBSERVED_AGENTS_INVALID',
        'The observed-agent file must hold a JSON array.',
        { ok: false } as never,
        ['Pass a JSON array, or omit --observed-agents.']
      )
    };
  }
  return { ok: true, value: parsed };
}

function probeRecords(input: ProbeInput): { data: LivenessData; warnings: string[] } {
  const rows: LivenessRow[] = [];
  const warnings: string[] = [];
  for (const recordPath of listRecordPaths(input.projectRoot, input.sessionId)) {
    const record = tryRead(recordPath, warnings);
    if (record === null) continue;
    rows.push(judgeRecord(record, recordPath, input));
  }
  return { data: summarize(rows, input.sessionId), warnings };
}

function listRecordPaths(projectRoot: string, sessionId: string): string[] {
  const dir = resolve(projectRoot, '.peaks', '_sub_agents', sessionId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.startsWith('dispatch-') && name.endsWith('.json'))
    .sort()
    .map((name) => safeRecordPath(join(dir, name)));
}

function tryRead(recordPath: string, warnings: string[]): DispatchRecord | null {
  try {
    return readRecord(recordPath);
  } catch (error: unknown) {
    // An unreadable record is reported, never silently folded into "not running".
    warnings.push(
      `Skipped an unreadable dispatch record: ${recordPath} (${getErrorMessage(error)})`
    );
    return null;
  }
}

function judgeRecord(record: DispatchRecord, recordPath: string, input: ProbeInput): LivenessRow {
  const detached =
    record.mode === 'detached'
      ? readDetachedPidSignal(input.projectRoot, input.sessionId, record.requestId)
      : null;
  const judged = judgeDispatchLiveness(record, new Date(), {
    quietAfterMs: input.quietAfterMs,
    observedAgents: input.observedAgents,
    ...(detached !== null
      ? { detachedPid: detached.pid, detachedPidUnreadable: detached.unreadable }
      : {})
  });
  const violations = record.borderViolations ?? [];
  const firstViolation = violations[0];
  return {
    recordPath,
    role: record.role,
    requestId: record.requestId,
    status: record.status,
    liveness: judged.state,
    ageMs: judged.ageMs,
    lastBeatAgoMs: judged.lastBeatAgoMs,
    reason: judged.reason,
    ...(firstViolation !== undefined
      ? {
          borderViolationCount: violations.length,
          borderViolation: firstViolation.message
        }
      : {})
  };
}

function summarize(rows: LivenessRow[], sessionId: string): LivenessData {
  const liveCount = rows.filter((row) => row.liveness === 'live').length;
  return {
    dispatches: rows,
    liveCount,
    quietCount: rows.filter((row) => row.liveness === 'quiet').length,
    neverStartedCount: rows.filter((row) => row.liveness === 'never-started').length,
    unknownCount: rows.filter((row) => row.liveness === 'unknown').length,
    anyLive: liveCount > 0,
    sessionId
  };
}

function buildHints(data: LivenessData): string[] {
  if (data.anyLive) {
    return [
      'At least one dispatch has a live liveness verdict; you may narrate its stage as in progress.'
    ];
  }
  return [
    'No dispatch is live. Say "not running" instead of narrating a stage from a record or a task notification alone.'
  ];
}
