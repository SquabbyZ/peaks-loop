/**
 * `peaks observability <subcommand>` — Slice B/C of v2.11.1.
 *
 *
 * markdown report formatter is implemented.
 *
 * Read-only over the JSONL metrics files emitted
 * by the `peaks request transition` hook (Slice A) plus the future
 * Slice C hook sites (dispatch / checkpoint / mode-gate / context
 * / post-compact). The aggregations tolerate zero events gracefully
 * so each subcommand returns a meaningful empty result on a fresh
 * tree.
 *
 * WRITE PATHS: `peaks observability baseline --write` regenerates the tracked
 * results-layer baseline at `.peaks/observability/results-baseline.json`.
 * `benchmark freeze` writes the tracked benchmark artifact and `benchmark
 * measure` writes a runtime measurement record.
 */

import type { Command } from 'commander';

import { addJsonOption, type ProgramIO } from '../cli-helpers.js';

import {
  runFanout,
  runRepairCycles,
  runSlices,
  runStatus,
  type ObservabilityQueryOptions
} from './observability-commands-queries.js';
import { runReport } from './observability-commands-report.js';
import { runBaseline } from './observability-commands-baseline.js';
import { registerNearMissCommand } from './observability-commands-near-miss.js';
import { registerSessionRowCommand } from './observability-commands-session-row.js';
import { registerHotspotsCommand } from './observability-commands-hotspots.js';
import { registerFirstPassCommand } from './observability-commands-first-pass.js';
import { registerBenchmarkCommands } from './observability-commands-benchmark.js';
import { registerTaskCommands } from './observability-commands-task.js';

/** The `--all-sessions` help text, ONE string for every command that carries it. */
const ALL_SESSIONS_DESCRIPTION =
  'measure the whole recorded history of the project instead of the canonical session binding';

/**
 * Register one read-only scoped query command. The four query commands share
 * the same three options and the same `.action` shape, so the wiring lives in
 * one place and each registration only supplies its name, description and
 * runner.
 */
function registerScopedQuery(
  observability: Command,
  io: ProgramIO,
  spec: {
    readonly name: string;
    readonly description: string;
    readonly run: (io: ProgramIO, options: ObservabilityQueryOptions) => void;
  }
): void {
  addJsonOption(
    observability
      .command(spec.name)
      .description(spec.description)
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
      .option(
        '--session <sessionId>',
        'scope to one session (defaults to the canonical session binding)'
      )
      .option('--all-sessions', ALL_SESSIONS_DESCRIPTION)
  ).action((options: ObservabilityQueryOptions) => {
    spec.run(io, options);
  });
}

/** Register the `baseline` and `report` subcommands. */
function registerBaselineAndReport(observability: Command, io: ProgramIO): void {
  addJsonOption(
    observability
      .command('baseline')
      .description(
        'Results-layer baseline over the whole recorded history. Prints the computed baseline; --write regenerates the tracked artifact at .peaks/observability/results-baseline.json; --check compares the computed baseline with the tracked one and reports drift. The tracked artifact is NOT CI-enforceable: its source data is gitignored session state.'
      )
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
      .option('--write', 'regenerate the tracked results baseline artifact')
      .option(
        '--check',
        'compare the computed baseline against the tracked artifact and report drift'
      )
  ).action((options: { project?: string; json?: boolean; write?: boolean; check?: boolean }) => {
    runBaseline(io, options);
  });

  addJsonOption(
    observability
      .command('report')
      .description(
        'Render a markdown summary suitable for paste into PR descriptions or .peaks/PROJECT.md timeline entries. Default period = day; --json emits an envelope wrapping the markdown body. Output sections: header + status summary + near-miss section (rate, denominator, per-class coverage, unobserved classes) + slice table + hotspot tables + fanout table + repair-cycle table + top-N slowest slices.'
      )
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
      .option(
        '--session <sessionId>',
        'scope to one session (defaults to the canonical session binding)'
      )
      .option('--period <period>', 'one of: day | week | month (defaults to day)', 'day')
      .option('--all-sessions', ALL_SESSIONS_DESCRIPTION)
  ).action((options: ObservabilityQueryOptions & { period?: string }) => {
    runReport(io, options);
  });
}

export function registerObservabilityCommands(program: Command, io: ProgramIO): void {
  const observability = program
    .command('observability')
    .description(
      'Read-only slice topology observability queries (v2.11.1). Reads JSONL metrics from .peaks/_runtime/<sessionId>/metrics/slices.jsonl.'
    );

  registerScopedQuery(observability, io, {
    name: 'status',
    description:
      'Aggregate metrics for the active session (or all sessions with --project + omitted --session). Includes totalEvents / totalSlices / successCount / failCount / stalledCount / repairCyclePeak / fanoutCostTotal.',
    run: runStatus
  });

  registerScopedQuery(observability, io, {
    name: 'slices',
    description:
      'List all slices for the scope. Per slice: rid, transition count, first/last ts, durationMs, finalState, fanoutCount, repairCycleCount, success.',
    run: runSlices
  });

  registerScopedQuery(observability, io, {
    name: 'fanout',
    description:
      'Fanout cost breakdown by sub-agent role (prd / ui / rd / qa / sc / txt / code-reviewer / karpathy-reviewer / peaks-security-audit / peaks-perf-audit; v2.12.0 collapse — `security-reviewer` removed from the role enum). Returns 0 per role until Slice C wires the `peaks sub-agent dispatch` hook.',
    run: runFanout
  });

  registerScopedQuery(observability, io, {
    name: 'repair-cycles',
    description:
      'RD → QA repair-cycle count per slice (metric version 2: a repair cycle is a return to an RD work state after a QA phase). Cap = 3 (peaks-code repair-loop contract); capHit flag is set when any slice hits the cap. The version-1 qa-role event count is reported beside it as legacyQaEventCount — it is NOT a repair-cycle count.',
    run: runRepairCycles
  });

  registerBaselineAndReport(observability, io);

  registerNearMissCommand(observability, io);
  registerSessionRowCommand(observability, io);
  registerHotspotsCommand(observability, io);
  registerFirstPassCommand(observability, io);
  registerBenchmarkCommands(observability, io);
  registerTaskCommands(observability, io);
}
