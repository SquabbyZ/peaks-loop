/**
 * The three finalize sweep branches — `--all-stale`, `--request-id` and
 * `--batch` — split out of `finalize-runners.ts` to keep each module under the
 * line cap. Each branch reads records, decides which to act on, and records
 * the outcome in the shared accumulator; the runner owns the envelope.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { fail, getErrorMessage } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { assertSafeDispatchRecordPath } from '../../services/security/safe-settings-path.js';
import type {
  ActiveDispatchEntry,
  DispatchRecord
} from '../../services/dispatch/dispatch-record-writer.js';
import type { DispatchLivenessVerdict } from '../../services/dispatch/dispatch-liveness.js';
import {
  FINALIZE_SELECTION_RULE,
  describeFinalizeRejection,
  selectFinalizeTarget,
  type FinalizeCandidate,
  type FinalizeSelection
} from './finalize-selection.js';
import { safeRecordPath } from './share-record-paths.js';
import type { FinalizeAccumulator } from './finalize-accumulator.js';

export async function finalizeAllStale(input: {
  readActiveDispatchIndex: (
    projectRoot: string,
    sessionId: string
  ) => Record<string, ActiveDispatchEntry>;
  projectRoot: string;
  sessionId: string;
  apply: (recordPath: string, rid: string) => Promise<void> | void;
  acc: FinalizeAccumulator;
}): Promise<void> {
  const index = input.readActiveDispatchIndex(input.projectRoot, input.sessionId);
  for (const [recordPath, entry] of Object.entries(index)) {
    if (entry.status !== 'queued') {
      input.acc.skipped.push({ recordPath, reason: 'status is ' + entry.status });
      continue;
    }
    try {
      await input.apply(recordPath, entry.requestId);
    } catch (e: unknown) {
      input.acc.errors.push({ recordPath, error: getErrorMessage(e) });
    }
  }
}

export async function finalizeByRequestId(input: {
  projectRoot: string;
  sessionId: string;
  requestId: string;
  io: ProgramIO;
  asJson: boolean;
  readOne: (recordPath: string) => DispatchRecord | null;
  apply: (recordPath: string, rid: string) => Promise<void> | void;
  acc: FinalizeAccumulator;
}): Promise<{ kind: 'not-found' } | { kind: 'ok'; selection: FinalizeSelection }> {
  const candidates = await collectRequestIdCandidates(input);
  if (candidates.length === 0) {
    printResult(
      input.io,
      fail(
        'sub-agent.finalize',
        'RECORD_NOT_FOUND',
        'No dispatch record for requestId=' + input.requestId,
        { ok: false } as never,
        ['Check --request-id matches the dispatch envelope.']
      ),
      input.asJson
    );
    process.exitCode = 1;
    return { kind: 'not-found' };
  }
  // N3: same rule as `--batch` — see `selectFinalizeTarget`.
  const { selection, chosen } = buildRequestIdSelection(candidates, input.requestId);
  for (const rejected of selection.rejected) {
    input.acc.skipped.push({ recordPath: rejected.recordPath, reason: rejected.reason });
  }
  if (chosen !== null) {
    try {
      await input.apply(chosen.recordPath, chosen.requestId);
    } catch (e: unknown) {
      input.acc.errors.push({ recordPath: chosen.recordPath, error: getErrorMessage(e) });
    }
  }
  return { kind: 'ok', selection };
}

async function collectRequestIdCandidates(input: {
  projectRoot: string;
  sessionId: string;
  requestId: string;
  readOne: (recordPath: string) => DispatchRecord | null;
}): Promise<FinalizeCandidate[]> {
  const fs2 = await import('node:fs');
  const path2 = await import('node:path');
  const dir = path2.resolve(input.projectRoot, '.peaks', '_sub_agents', input.sessionId);
  const candidates: FinalizeCandidate[] = [];
  if (fs2.existsSync(dir)) {
    for (const f of fs2.readdirSync(dir)) {
      // Only dispatch records are readable records. The session directory also
      // holds `active-dispatches.json` (an index) and `batch-<uuid>.counter.json`
      // (batch counters); neither carries a `version` field, so `readRecord` on
      // them throws `Dispatch record version mismatch ... got undefined`. The
      // `--batch` branch below has always used this same filter.
      if (!f.startsWith('dispatch-') || !f.endsWith('.json')) continue;
      const p = safeRecordPath(path2.join(dir, f));
      const r = input.readOne(p);
      if (r === null || r.requestId !== input.requestId) continue;
      candidates.push({
        recordPath: p,
        requestId: r.requestId,
        status: r.status,
        createdAt: r.createdAt
      });
    }
  }
  return candidates;
}

function buildRequestIdSelection(
  candidates: readonly FinalizeCandidate[],
  requestId: string
): { selection: FinalizeSelection; chosen: FinalizeCandidate | null } {
  const chosen = selectFinalizeTarget(candidates);
  const selection: FinalizeSelection = {
    requestId,
    rule: FINALIZE_SELECTION_RULE,
    matched: candidates.length,
    chosen: chosen?.recordPath ?? null,
    rejected: candidates
      .filter((candidate) => candidate !== chosen)
      .map((candidate) => ({
        recordPath: candidate.recordPath,
        status: candidate.status,
        reason: describeFinalizeRejection(candidate, chosen)
      }))
  };
  return { selection, chosen };
}

export async function finalizeByBatch(input: {
  projectRoot: string;
  sessionId: string;
  batchId: string | undefined;
  readOne: (recordPath: string) => DispatchRecord | null;
  apply: (recordPath: string, rid: string) => Promise<void> | void;
  acc: FinalizeAccumulator;
}): Promise<void> {
  const fs2 = await import('node:fs');
  const path2 = await import('node:path');
  const dir = path2.resolve(input.projectRoot, '.peaks', '_sub_agents', input.sessionId);
  if (!fs2.existsSync(dir)) return;
  for (const f of fs2.readdirSync(dir)) {
    if (!f.startsWith('dispatch-') || !f.endsWith('.json')) continue;
    const p = safeRecordPath(path2.join(dir, f));
    const r = input.readOne(p);
    if (r === null) continue;
    if (r.batchId !== input.batchId) continue;
    if (r.status !== 'queued') {
      input.acc.skipped.push({ recordPath: p, reason: 'status is ' + r.status });
      continue;
    }
    try {
      await input.apply(p, r.requestId);
    } catch (e: unknown) {
      input.acc.errors.push({ recordPath: p, error: getErrorMessage(e) });
    }
  }
}

/**
 * `--all-quiet` — the explicit, never-automatic sweep for records that look
 * dead. A `running`/`finalizing` record whose liveness verdict is `quiet`, or a
 * `queued` record past its startup budget (`never-started`), is terminalized;
 * a `live` record is left alone and reported in `skipped[]`.
 *
 * Why scan the records instead of the index: an index row reads `queued` even
 * for a dispatch that is running right now, so the row cannot decide. The
 * `--all-stale` branch has the same blind spot by construction.
 */
export async function finalizeAllQuiet(input: {
  projectRoot: string;
  sessionId: string;
  readOne: (recordPath: string) => DispatchRecord | null;
  judge: (record: DispatchRecord) => DispatchLivenessVerdict;
  apply: (
    recordPath: string,
    rid: string,
    verdict: DispatchLivenessVerdict
  ) => Promise<void> | void;
  acc: FinalizeAccumulator;
}): Promise<void> {
  const dir = resolve(input.projectRoot, '.peaks', '_sub_agents', input.sessionId);
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('dispatch-') || !name.endsWith('.json')) continue;
    // Defense in depth: even with a validated session id, assert the record is
    // under `.peaks/_sub_agents/` before it is read OR written. A symlink/
    // junction or a future caller cannot escape the ledger.
    const candidate = safeRecordPath(join(dir, name));
    let recordPath: string;
    try {
      recordPath = assertSafeDispatchRecordPath(candidate, input.projectRoot);
    } catch {
      input.acc.skipped.push({ recordPath: candidate, reason: 'outside .peaks/_sub_agents/' });
      continue;
    }
    const record = input.readOne(recordPath);
    if (record === null) continue;
    await applyIfQuiet(input, recordPath, record);
  }
}

const ACTIVE_STATUSES: ReadonlySet<DispatchRecord['status']> = new Set([
  'queued',
  'running',
  'finalizing'
]);

async function applyIfQuiet(
  input: {
    judge: (record: DispatchRecord) => DispatchLivenessVerdict;
    apply: (
      recordPath: string,
      rid: string,
      verdict: DispatchLivenessVerdict
    ) => Promise<void> | void;
    acc: FinalizeAccumulator;
  },
  recordPath: string,
  record: DispatchRecord
): Promise<void> {
  if (!ACTIVE_STATUSES.has(record.status)) {
    input.acc.skipped.push({ recordPath, reason: 'status is ' + record.status });
    return;
  }
  const verdict = input.judge(record);
  if (verdict.state !== 'quiet' && verdict.state !== 'never-started') {
    input.acc.skipped.push({ recordPath, reason: 'liveness is ' + verdict.state });
    return;
  }
  try {
    await input.apply(recordPath, record.requestId, verdict);
  } catch (e: unknown) {
    input.acc.errors.push({ recordPath, error: getErrorMessage(e) });
  }
}
