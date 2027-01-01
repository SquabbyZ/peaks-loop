/**
 *
 * Read-only 5-metric surface derived from raw observability events
 * (cycle / token / dispatch / compact / monotonic-trigger). Distinct
 * from `peaks dashboard long-run` (which reads 24h-state indicators);
 * the two commands answer different questions and intentionally
 * coexist.
 */
import type { Command } from 'commander';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { aggregateDashboardMetrics } from '../../services/observability/aggregation.js';
import { getErrorMessage, type ProgramIO } from '../cli-helpers.js';
import { __test__ as longRunTest } from './dashboard-long-run.js';

const { parseSince } = longRunTest;

type DashboardSummaryOptions = {
  since?: string;
  project?: string;
  sessionId?: string;
  json?: boolean;
};

export function registerDashboardSummaryCommand(dashboard: Command, io: ProgramIO): void {
  dashboard
    .command('summary')
    .description('Read-only 24h dashboard summary (5 metric classes from observability events)')
    .option('--since <duration>', 'time window (e.g. 24h, 8h, 30m); defaults to 24h', '24h')
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--session-id <sessionId>', 'explicit session id (defaults to canonical binding)')
    .option('--json', 'emit machine-readable JSON', false)
    .action((options: DashboardSummaryOptions) => runDashboardSummary(io, options));
}

async function runDashboardSummary(io: ProgramIO, options: DashboardSummaryOptions): Promise<void> {
  const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
  const parsed = parseSince(options.since ?? '24h');
  if (!parsed.ok) {
    emitSinceError(io, options, parsed.error);
    return;
  }
  const since = new Date(Date.now() - parsed.ms);
  const sid = await resolveSummarySession(io, options, projectRoot);
  if (sid === null) return;
  try {
    emitSummaryMetrics(io, options, { projectRoot, sid, since, sinceMs: parsed.ms });
  } catch (error) {
    emitSummaryFailure(io, options, {
      code: 'SUMMARY_READ_FAILED',
      message: getErrorMessage(error)
    });
  }
}

async function resolveSummarySession(
  io: ProgramIO,
  options: DashboardSummaryOptions,
  projectRoot: string
): Promise<string | null> {
  let sid: string | null = options.sessionId ?? null;
  if (!sid) {
    const { getSessionIdCanonical } = await import('../../services/session/session-manager.js');
    sid = getSessionIdCanonical(projectRoot);
  }
  if (!sid) {
    emitSummaryFailure(io, options, {
      code: 'NO_ACTIVE_SESSION',
      message: 'no --session-id and no canonical binding',
      trailingNewline: false
    });
    return null;
  }
  return sid;
}

function emitSummaryMetrics(
  io: ProgramIO,
  options: DashboardSummaryOptions,
  input: { projectRoot: string; sid: string; since: Date; sinceMs: number }
): void {
  const { projectRoot, sid, since, sinceMs } = input;
  const metrics = aggregateDashboardMetrics(projectRoot, sid, since);
  const payload = {
    ok: true,
    data: {
      sessionId: sid,
      since: options.since ?? '24h',
      sinceMs,
      windowStart: since.toISOString(),
      metrics
    }
  };
  io.stdout(
    (options.json === true ? JSON.stringify(payload) : JSON.stringify(payload.data, null, 2)) + '\n'
  );
}

function emitSinceError(io: ProgramIO, options: DashboardSummaryOptions, message: string): void {
  io.stdout(
    (options.json === true
      ? JSON.stringify({ ok: false, code: 'INVALID_SINCE', message })
      : `${message}\n`) + '\n'
  );
  process.exitCode = 1;
}

function emitSummaryFailure(
  io: ProgramIO,
  options: DashboardSummaryOptions,
  failure: { code: string; message: string; trailingNewline?: boolean }
): void {
  const { code, message, trailingNewline = true } = failure;
  const body =
    options.json === true ? JSON.stringify({ ok: false, code, message }) : `${code}: ${message}\n`;
  io.stdout(trailingNewline ? body + '\n' : body);
  process.exitCode = 1;
}
