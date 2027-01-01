import type { Command } from 'commander';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import { getSessionDir } from '../../services/session/getSessionDir.js';
import { read24hState } from '../../services/24h-mode/index.js';
import { getErrorMessage, type ProgramIO } from '../cli-helpers.js';

const SINCE_PATTERN = /^(\d+)([smhd])$/i;
const WINDOW_CAP_HOURS = 24;
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;
const MS_PER_HOUR = MINUTES_PER_HOUR * MS_PER_MINUTE;
const MS_PER_DAY = HOURS_PER_DAY * MS_PER_HOUR;
const WINDOW_CAP_MS = WINDOW_CAP_HOURS * MS_PER_HOUR;

type ParseResult = { ok: true; ms: number } | { ok: false; error: string };

type LongRunOptions = { since?: string; project?: string; sessionId?: string; json?: boolean };

function unitMultiplier(unit: string): number {
  if (unit === 'd') return MS_PER_DAY;
  if (unit === 'h') return MS_PER_HOUR;
  if (unit === 'm') return MS_PER_MINUTE;
  return MS_PER_SECOND;
}

function parseSince(raw: string | undefined): ParseResult {
  if (!raw) return { ok: false, error: '--since is required (e.g. 24h, 8h, 30m)' };
  const match = SINCE_PATTERN.exec(raw);
  if (!match) return { ok: false, error: `--since must match <n><s|m|h|d> (got ${raw})` };
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0)
    return { ok: false, error: `--since must be a non-negative integer (got ${raw})` };
  const multiplier = unitMultiplier((match[2] ?? 'h').toLowerCase());
  return { ok: true, ms: Math.min(WINDOW_CAP_MS, value * multiplier) };
}

function readSlices(projectRoot: string, sessionId: string): number {
  // Sid axis: `--session-id` reaches this join unmodified, and a traversal
  // value resolved `metrics/slices.jsonl` outside every project root.
  if (isUnsafePathInput(sessionId)) {
    throw new Error(`Invalid session id: ${sessionId} (must be a single path segment)`);
  }
  const path = join(getSessionDir(projectRoot, sessionId), 'metrics', 'slices.jsonl');
  if (!existsSync(path)) return 0;
  try {
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0).length;
  } catch {
    return 0;
  }
}

function readLastCheckpointAgeMs(snapshot: { lastCheckpointAt: string | null }): number | null {
  if (!snapshot.lastCheckpointAt) return null;
  const ts = Date.parse(snapshot.lastCheckpointAt);
  return Number.isFinite(ts) ? Math.max(0, Date.now() - ts) : null;
}

type Boundary = { key: 'empty' | 'cap' | 'valid'; message: string };
const ZERO_SINCE = new Set(['0h', '0m', '0s', '0d']);
function boundaryLabel(raw: string): Boundary {
  if (ZERO_SINCE.has(raw)) {
    return { key: 'empty', message: 'since=0 produces an empty window' };
  }
  const match = SINCE_PATTERN.exec(raw);
  if (!match) return { key: 'valid', message: 'unparseable' };
  const value = Number(match[1]);
  const multiplier = unitMultiplier((match[2] ?? 'h').toLowerCase());
  if (value * multiplier > WINDOW_CAP_MS) {
    return { key: 'cap', message: 'since>24h is capped to the 24h window' };
  }
  return { key: 'valid', message: 'within window' };
}

export function registerDashboardLongRunCommand(dashboard: Command, io: ProgramIO): void {
  dashboard
    .command('long-run')
    .description('24h long-run indicator dashboard (read-only) for the active 24h state')
    .option('--since <duration>', 'time window (e.g. 24h, 8h, 30m); capped at 24h')
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--session-id <sessionId>', 'explicit session id')
    .option('--json', 'emit machine-readable JSON')
    .action((options: LongRunOptions) => runDashboardLongRun(io, options));
}

async function runDashboardLongRun(io: ProgramIO, options: LongRunOptions): Promise<void> {
  const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
  const parsed = parseSince(options.since);
  if (!parsed.ok) {
    emitSinceError(io, options, parsed.error);
    return;
  }
  const sid = await resolveLongRunSession(io, options, projectRoot);
  if (sid === null) return;
  const boundary = boundaryLabel(options.since ?? '');
  try {
    const payload = buildLongRunPayload({ projectRoot, sid, parsed, boundary, options });
    io.stdout(
      (options.json === true ? JSON.stringify(payload) : JSON.stringify(payload.data, null, 2)) +
        '\n'
    );
  } catch (error) {
    emitLongRunFailure(io, options, getErrorMessage(error));
  }
}

async function resolveLongRunSession(
  io: ProgramIO,
  options: LongRunOptions,
  projectRoot: string
): Promise<string | null> {
  let sid: string | null = options.sessionId ?? null;
  if (!sid) {
    const { getSessionIdCanonical } = await import('../../services/session/session-manager.js');
    sid = getSessionIdCanonical(projectRoot);
  }
  if (!sid) {
    emitLongRunFailure(io, options, 'no --session-id and no canonical binding', {
      code: 'NO_ACTIVE_SESSION',
      trailingNewline: false
    });
    return null;
  }
  return sid;
}

function computeLongRunIndicators(
  snapshot: ReturnType<typeof read24hState>,
  sliceCount: number
): Record<string, unknown> {
  const checkpointFrequency =
    snapshot.checkpoints > 0 && snapshot.enteredAt
      ? Math.max(
          1,
          Math.round(
            (Date.now() - Date.parse(snapshot.enteredAt)) / snapshot.checkpoints / MS_PER_MINUTE
          )
        )
      : null;
  return {
    dispatchCount: sliceCount,
    autoCompactCount: snapshot.autoCompactCount,
    monotonicTriggerCount: snapshot.monotonicGuards,
    subAgentFailureCount: Object.values(snapshot.attempts).reduce((a, b) => a + b, 0),
    checkpointFrequency
  };
}

type LongRunPayloadInput = {
  projectRoot: string;
  sid: string;
  parsed: Extract<ParseResult, { ok: true }>;
  boundary: Boundary;
  options: LongRunOptions;
};

function buildLongRunPayload(input: LongRunPayloadInput): {
  ok: true;
  data: Record<string, unknown>;
} {
  const { projectRoot, sid, parsed, boundary, options } = input;
  const snapshot = read24hState(projectRoot, sid);
  const sliceCount = readSlices(projectRoot, sid);
  const checkpointAgeMs = readLastCheckpointAgeMs(snapshot);
  return {
    ok: true,
    data: {
      sessionId: sid,
      since: options.since ?? null,
      sinceMs: parsed.ms,
      sinceCapped: parsed.ms === WINDOW_CAP_MS && boundary.key === 'cap',
      boundary: boundary.key,
      snapshot: {
        state: snapshot.state,
        enteredAt: snapshot.enteredAt,
        lastCheckpointAt: snapshot.lastCheckpointAt
      },
      indicators: computeLongRunIndicators(snapshot, sliceCount),
      checkpointAgeMs
    }
  };
}

function emitSinceError(io: ProgramIO, options: LongRunOptions, message: string): void {
  io.stdout(
    (options.json === true
      ? JSON.stringify({ ok: false, code: 'INVALID_SINCE', message })
      : `${message}\n`) + '\n'
  );
  process.exitCode = 1;
}

function emitLongRunFailure(
  io: ProgramIO,
  options: LongRunOptions,
  message: string,
  failure: { code?: string; trailingNewline?: boolean } = {}
): void {
  const { code = 'LONG_RUN_READ_FAILED', trailingNewline = true } = failure;
  const body =
    options.json === true ? JSON.stringify({ ok: false, code, message }) : `${code}: ${message}\n`;
  io.stdout(trailingNewline ? body + '\n' : body);
  process.exitCode = 1;
}

export const DASHBOARD_LONG_RUN_CONSTANTS = { WINDOW_CAP_HOURS, WINDOW_CAP_MS } as const;
export const __test__ = { parseSince, boundaryLabel };
