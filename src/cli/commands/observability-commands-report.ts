/**
 * Report body construction and emission for `peaks observability report`.
 * Extracted from `observability-commands.ts` so that module stays under the
 * 300 raw-line cap; the command surface and every emitted string are unchanged.
 */

import { fail, ok } from 'peaks-loop-shared/result';

import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

import {
  aggregateFanout,
  aggregateRepairCycles,
  aggregateSlices,
  aggregateStatus,
  filterByPeriod,
  periodStartIso,
  type Period
} from '../../services/observability/aggregation.js';
import { renderObservabilityReport } from '../../services/observability/report-formatter.js';
import { computeNearMiss } from '../../services/observability/near-miss.js';
import { aggregateHotspots } from '../../services/observability/hotspots.js';
import type { ObservabilityEvent } from '../../services/observability/observability-service.js';

import { hotspotRequestTypes } from './observability-commands-hotspots.js';
import {
  readScopedEvents,
  resolveProjectRoot,
  scopeOf,
  scopeWarnings,
  type ObservabilityQueryOptions
} from './observability-commands-queries.js';

const VALID_PERIODS: ReadonlyArray<Period> = ['day', 'week', 'month'];

/**
 * The warning a report carries when its PERIOD emptied the result.
 *
 * The scope and the period are two different axes: `--all-sessions` widens
 * WHICH sessions are read, `--period` narrows WHICH DAYS of them count. A
 * reader who scoped correctly and still saw an empty table was narrowed by
 * the period, so the warning says the scope holds events and names the
 * period window that reaches the most of them.
 */
function periodWarnings(
  scopedEvents: readonly ObservabilityEvent[],
  period: Period,
  now: () => Date
): string[] {
  if (scopedEvents.length === 0) return [];
  if (filterByPeriod(scopedEvents, period, now).length > 0) return [];
  let reaching: Period | undefined;
  let reachingCount = 0;
  for (const candidate of VALID_PERIODS) {
    const count = filterByPeriod(scopedEvents, candidate, now).length;
    if (count > 0 && count >= reachingCount) {
      reaching = candidate;
      reachingCount = count;
    }
  }
  if (reaching === undefined) {
    return [
      `No observability events fall inside the \`${period}\` period, and the scope's ` +
        `${scopedEvents.length} event(s) are older than every period window — ` +
        'no `--period` value reaches them.'
    ];
  }
  return [
    `No observability events fall inside the \`${period}\` period, though the scope holds ` +
      `${scopedEvents.length} event(s) — use \`--period ${reaching}\` to read them.`
  ];
}

interface ReportBody {
  readonly periodStart: string;
  readonly events: ObservabilityEvent[];
  readonly warnings: string[];
  readonly markdown: string;
}

interface ReportBodyInput {
  readonly projectRoot: string;
  readonly sessionId: string | undefined;
  readonly allEvents: readonly ObservabilityEvent[];
  readonly period: Period;
  readonly at: Date;
  readonly now: () => Date;
}

/**
 * Build the report body: period window, scoped events, warnings and the
 * rendered markdown. Kept out of `runReport` so the command wrapper stays a
 * thin JSON/plain branch.
 */
function buildReportBody(input: ReportBodyInput): ReportBody {
  const { projectRoot, sessionId, allEvents, period, at, now } = input;
  const periodStart = periodStartIso(period, now);
  const events = filterByPeriod(allEvents, period, now);
  // The two measurements the report leads with. The request types are
  // resolved through the hotspots command's own lookup, so the ranking in
  // the report and the ranking the `hotspots` command prints cannot drift.
  const { requestTypes } = hotspotRequestTypes(projectRoot, events);
  const warnings = [
    ...scopeWarnings(projectRoot, sessionId, allEvents.length),
    ...periodWarnings(allEvents, period, now)
  ];
  const markdown = renderObservabilityReport({
    scope: sessionId !== undefined ? 'session' : 'all-sessions',
    scopeId: sessionId ?? 'all',
    period,
    generatedAt: at.toISOString(),
    status: aggregateStatus(events),
    slices: aggregateSlices(events),
    fanout: aggregateFanout(events),
    repairCycles: aggregateRepairCycles(events),
    nearMiss: computeNearMiss(events, requestTypes),
    hotspots: aggregateHotspots(events, requestTypes),
    warnings
  });
  return { periodStart, events, warnings, markdown };
}

/** The `--period` value, defaulting to `day` and refusing unknown values. */
function parsePeriod(value: string | undefined): Period {
  return value !== undefined && (VALID_PERIODS as readonly string[]).includes(value)
    ? (value as Period)
    : 'day';
}

/** Build and emit the report body (JSON envelope or plain markdown). */
function emitReport(
  io: ProgramIO,
  options: ObservabilityQueryOptions & { period?: string },
  projectRoot: string,
  period: Period
): void {
  const { sessionId, events: allEvents } = readScopedEvents(projectRoot, options);
  // ONE clock for the whole report: the window the events are filtered by
  // and the window the warning names must be the same one.
  const at = new Date();
  const now = (): Date => new Date(at);
  const { periodStart, events, warnings, markdown } = buildReportBody({
    projectRoot,
    sessionId,
    allEvents,
    period,
    at,
    now
  });
  if (options.json === true) {
    // --json on report: emit a metadata envelope so callers can
    // machine-parse the markdown body without losing the envelope contract.
    printResult(
      io,
      ok(
        'observability.report',
        {
          scope: scopeOf(sessionId),
          period,
          periodStart,
          totalEventsScanned: allEvents.length,
          totalEventsInPeriod: events.length,
          markdown
        },
        warnings
      ),
      true
    );
    return;
  }
  // The warnings are IN the markdown header: the body is what gets pasted.
  io.stdout(markdown);
}

export function runReport(
  io: ProgramIO,
  options: ObservabilityQueryOptions & { period?: string }
): void {
  const projectRoot = resolveProjectRoot(options.project);
  const period = parsePeriod(options.period);
  try {
    emitReport(io, options, projectRoot, period);
  } catch (error) {
    printResult(
      io,
      fail(
        'observability.report',
        'OBSERVABILITY_REPORT_FAILED',
        getErrorMessage(error),
        { projectRoot },
        []
      ),
      options.json
    );
    process.exitCode = 1;
  }
}
