/**
 * `src/cli/commands/primer-result.ts`
 *
 * Renders the `peaks session primer` outcome: the additive JSON data, the
 * warnings, and the compact non-JSON lines. Split out of `primer-command.ts` so
 * that entry point stays under the 300-line file-size cap.
 */
import { printResult, type ProgramIO } from '../cli-helpers.js';
import { ok } from 'peaks-loop-shared/result';
import { gcStalePresenceLeases } from '../../services/skills/presence-lease-service.js';
import type { ConcurrencyBlockOutcome } from '../../services/standards/concurrency-block.js';
import type { SessionStartHooksReconcile } from './hooks-command-shared.js';

export type PrimerRotationResult = {
  readonly sessionId: string;
  readonly previousSessionId: string | null;
};

export type PrimerClearOutcome = {
  cleared: boolean;
  reason: string | null;
  recordedOuter?: string;
} | null;

export type PrimerResultInput = {
  readonly io: ProgramIO;
  readonly json?: boolean;
  readonly projectRoot: string;
  readonly rotation: PrimerRotationResult;
  readonly rotationOccurred: boolean;
  readonly clearOutcome: PrimerClearOutcome;
  readonly hooksReconcile: SessionStartHooksReconcile;
  readonly concurrencyBlock: ConcurrencyBlockOutcome;
};

function formatReconciledLine(outcome: SessionStartHooksReconcile): string {
  const sentinels = outcome.added.map((entry) => entry.sentinel);
  const detail =
    sentinels.length > 0
      ? `${sentinels.length} ${sentinels.length === 1 ? 'entry' : 'entries'}: ${sentinels.join(', ')}`
      : 'peaks-managed entries';
  return `hooks reconciled: added ${detail} (Claude Code applies settings changes after a brief delay)`;
}

function formatConcurrencyBlockLine(outcome: ConcurrencyBlockOutcome): string {
  const verb = outcome.action === 'added' ? 'added to' : 'updated in';
  return (
    `concurrency block ${verb} ${outcome.file ?? 'the project instruction file'} ` +
    '(takes effect from the next session; instruction files are read at session start)'
  );
}

function errorWarnings(
  hooksReconcile: SessionStartHooksReconcile,
  concurrencyBlock: ConcurrencyBlockOutcome
): string[] {
  const warnings: string[] = [];
  if (hooksReconcile.action === 'error' && hooksReconcile.warning !== undefined) {
    warnings.push(hooksReconcile.warning);
  }
  if (concurrencyBlock.action === 'error' && concurrencyBlock.warning !== undefined) {
    warnings.push(concurrencyBlock.warning);
  }
  return warnings;
}

function printCompactLines(input: PrimerResultInput): void {
  if (input.json === true) return;
  if (input.hooksReconcile.action === 'reconciled') {
    input.io.stdout(formatReconciledLine(input.hooksReconcile));
  }
  if (input.concurrencyBlock.action === 'added' || input.concurrencyBlock.action === 'updated') {
    input.io.stdout(formatConcurrencyBlockLine(input.concurrencyBlock));
  }
}

export function printPrimerResult(input: PrimerResultInput): void {
  const { io, projectRoot, rotation, rotationOccurred, clearOutcome } = input;
  // Sync call (verified presence-lease-service.ts:383-414) —
  // documented as legacy-compat no-op on 4.0.11-A sid-scoped
  // data; iterates `input.leases ?? []` and gets `[]` on the
  // real init-command.ts:463-466 caller.
  const gcOutcome = gcStalePresenceLeases({
    projectRoot,
    trigger: 'manual'
  });
  printResult(
    io,
    ok(
      'session.primer',
      {
        projectRoot,
        sessionId: rotation.sessionId,
        rotationOccurred,
        ...(rotation.previousSessionId !== null
          ? { previousSessionId: rotation.previousSessionId }
          : {}),
        clearOutcome,
        gcOutcome: {
          removed: gcOutcome.removed,
          retained: gcOutcome.retained
        },
        hooksReconcile: input.hooksReconcile,
        concurrencyBlock: input.concurrencyBlock
      },
      errorWarnings(input.hooksReconcile, input.concurrencyBlock)
    ),
    input.json
  );
  printCompactLines(input);
}
