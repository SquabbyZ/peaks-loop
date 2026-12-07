/**
 * Peaks-Loop Code Step 0.7 — Resume-mode detector.
 *
 * Mirrors the classification table in
 * `skills/peaks-code/SKILL.md` "Peaks-Loop Step 0.7: Detect unfinished work
 * and offer resume". The function is a pure read of session artifacts;
 * it performs no side effects and is safe to call from hooks, scripts,
 * and skills.
 *
 * Two classification sources are merged:
 *   1. State-based (PRD / RD / QA request artifact `state:` field) →
 *      determines the *deepest completed gate*.
 *   2. File-presence ("Other resume triggers" table) → if a required
 *      artifact is missing for a gate that state says is complete, the
 *      classifier emits a `resume:<earlier-point>` verdict AND a
 *      `warnings[]` entry flagging the inconsistency.
 *
 * Primary vs. abandoned filter: when multiple RD/QA request artifacts
 * exist for the same session (the 8-slice governance pass leaves
 * `deferred`/`abandoned` artifacts alongside the active one), the
 * classifier filters out files whose `state: blocked` field is paired
 * with a `user-requested-abandon` transition note. The remaining
 * artifacts are sorted by filename (alphabetical) and the first is the
 * primary.
 *
 * Legacy path fallback: prefers the canonical
 * `.peaks/_runtime/<sid>/` layout introduced in slice
 * `.peaks/_runtime/<sid>/` for one minor release so older trees do not show as
 * false "fresh". The `usedLegacyPath` field reports which path was
 * read.
 *
 * The type surface, session/request readers, classification constructors and
 * terminal-gate classifiers live in sibling `resume-detector-*.ts` modules;
 * this file keeps the entry classifier and re-exports the types unchanged.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pickPrimary, readRequestStates, resolveSessionDir } from './resume-detector-helpers.js';
import { completeResult, freshResult, inFlightResult } from './resume-detector-result.js';
import { classifyTerminalGates } from './resume-detector-terminal.js';
import {
  MID_IMPL_RD_STATES,
  type InFlightState,
  type RequestState,
  type ResumeClassification
} from './resume-detector-types.js';

export type {
  ResumeKind,
  ResumePoint,
  InFlightState,
  ResumeClassification
} from './resume-detector-types.js';

/**
 * Primary selection filter: when there are MULTIPLE RD/QA requests, the
 * abandoned ones are excluded from the candidate set so the classifier
 * surfaces the active slice, not the audit-only trail. With only ONE request,
 * the abandoned flag is informational only — a single blocked RD with an
 * abandoned note is still the primary, because the user might want to unblock
 * and continue.
 */
function selectPrimaryStates(states: RequestState[]): RequestState[] {
  return states.length > 1 ? states.filter((s) => !s.abandoned) : states;
}

/**
 * Phase 2 condition: every RD/QA request is abandoned (filtered out) AND there
 * were multiple to begin with, so the slice is effectively dead.
 */
function allRequestsAbandoned(input: {
  primaryRd: RequestState | null;
  primaryQa: RequestState | null;
  abandonedCount: number;
  rdStatesRaw: RequestState[];
  qaStatesRaw: RequestState[];
}): boolean {
  return (
    input.primaryRd === null &&
    input.primaryQa === null &&
    input.abandonedCount > 0 &&
    (input.rdStatesRaw.length > 1 || input.qaStatesRaw.length > 1)
  );
}

/**
 * Classify a session's resume state. Pure function — does not write
 * files, does not call any peaks CLI.
 *
 * @param sid        The session id (e.g. `2026-06-06-session-22f08c`).
 * @param peaksRoot  The canonical peaks runtime root, i.e. the
 *                   directory containing `<sid>/` subdirs. For the
 *                   v1.3.2 layout this is `<repo>/.peaks/_runtime`.
 *                   The legacy `<repo>/.peaks` layout is also accepted
 *                   for one minor release (see `usedLegacyPath`).
 */
export function classifyResume(sid: string, peaksRoot: string): ResumeClassification {
  const resolved = resolveSessionDir(sid, peaksRoot);
  if (resolved === null) {
    return freshResult(0, false);
  }
  const { sessionDir, usedLegacyPath } = resolved;

  const prdStates = readRequestStates(sessionDir, 'prd');
  const rdStatesRaw = readRequestStates(sessionDir, 'rd');
  const qaStatesRaw = readRequestStates(sessionDir, 'qa');

  // Filter abandoned (state=blocked + user-requested-abandon note).
  const abandonedRd = rdStatesRaw.filter((s) => s.abandoned);
  const abandonedQa = qaStatesRaw.filter((s) => s.abandoned);
  const abandonedCount = abandonedRd.length + abandonedQa.length;

  const rdStates = selectPrimaryStates(rdStatesRaw);
  const qaStates = selectPrimaryStates(qaStatesRaw);

  const primaryPrd = pickPrimary(prdStates);
  const primaryRd = pickPrimary(rdStates);
  const primaryQa = pickPrimary(qaStates);

  // Phase 1: TXT handoff present → workflow complete. Always wins.
  if (existsSync(join(sessionDir, 'txt', 'handoff.md'))) {
    return completeResult(abandonedCount, usedLegacyPath);
  }

  // Phase 2: every RD/QA request is abandoned and there were multiple to begin
  // with — return fresh so the user can start over without re-attaching.
  if (
    allRequestsAbandoned({
      primaryRd,
      primaryQa,
      abandonedCount,
      rdStatesRaw,
      qaStatesRaw
    })
  ) {
    return freshResult(abandonedCount, usedLegacyPath);
  }

  // Phase 3: mid-implementation RD states (spec-locked / implemented /
  // running / blocked). Wins over the PRD-handed-off branch because
  // the slice IS in flight — the LLM should not be told to "re-run
  // the swarm" when an RD artifact is already mid-edit.
  if (primaryRd !== null && MID_IMPL_RD_STATES.has(primaryRd.state)) {
    return inFlightResult(primaryRd.state as InFlightState, abandonedCount, usedLegacyPath);
  }

  // Phase 4: terminal gates (QA verdict-issued / RD qa-handoff / PRD
  // handed-off, with file-presence overrides).
  const terminal = classifyTerminalGates(sessionDir, {
    primaryPrd,
    primaryRd,
    primaryQa,
    usedLegacyPath,
    abandonedCount
  });
  if (terminal !== null) return terminal;

  // Phase 5: PRD exists with a non-handed-off state — treat as
  // in-flight:spec-locked placeholder. The user can confirm whether
  // they want to advance the PRD or start fresh.
  if (primaryPrd !== null && primaryPrd.state.length > 0) {
    return inFlightResult('spec-locked', abandonedCount, usedLegacyPath);
  }

  return freshResult(abandonedCount, usedLegacyPath);
}
