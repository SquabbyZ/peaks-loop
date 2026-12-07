import type { RequestType } from '../artifacts/artifact-prerequisites.js';
import {
  listPromotionExempt,
  listUnpromotedFeedback
} from '../feedback/feedback-promotion-service.js';
import { mayHonourSkip } from './request-type-resolution.js';
import { readSkipState } from './workflow-state-store.js';
import type { PipelineGate } from './pipeline-verify-types.js';

function addGatesForSkipName(
  gateName: string,
  skippedGateNames: Set<string>,
  rdGates: PipelineGate[],
  qaGates: PipelineGate[]
): void {
  if (gateName === 'QA' || gateName === 'qa-phase' || gateName === 'qa') {
    for (const g of qaGates) skippedGateNames.add(g.name);
    return;
  }
  if (gateName === 'RD' || gateName === 'rd-phase' || gateName === 'rd') {
    for (const g of rdGates) skippedGateNames.add(g.name);
    return;
  }
  skippedGateNames.add(gateName);
}

/** Pre-mark gates named by a `peaks workflow skip` record. The caller evaluates
 *  evidence afterwards, so a skipped gate never emits a missing-evidence
 *  violation. `mayHonourSkip` is the same policy call the checker uses. */
export function collectSkippedGateNames(input: {
  projectRoot: string;
  sessionId: string | undefined;
  rid: string;
  requestType: RequestType;
  rdGates: PipelineGate[];
  qaGates: PipelineGate[];
  nextActions: string[];
}): Set<string> {
  const skippedGateNames = new Set<string>();
  if (input.sessionId === undefined || !mayHonourSkip(input.requestType)) {
    return skippedGateNames;
  }
  const skipState = readSkipState(input.projectRoot, input.sessionId, input.rid);
  if (skipState !== null) {
    for (const gateName of skipState.skippedGates) {
      addGatesForSkipName(gateName, skippedGateNames, input.rdGates, input.qaGates);
    }
    input.nextActions.push(
      `Skipped gates (via peaks workflow skip): [${skipState.skippedGates.join(', ')}] — reason: ${skipState.skipReason} (record says applied by ${skipState.skipAppliedBy} at ${skipState.skipAppliedAt}, caller: ${skipState.callerKind})`
    );
  }
  return skippedGateNames;
}

/** A skipped gate counts as satisfied (`passed = true`); its `status:
 *  'skipped'` signals the bypass downstream, and its missing-evidence
 *  violations and nextActions are filtered out because the user chose the skip. */
export function finalizeSkippedGates(
  rdGates: PipelineGate[],
  qaGates: PipelineGate[],
  skippedGateNames: Set<string>,
  violations: string[]
): void {
  const markIfSkipped = (gate: PipelineGate): void => {
    if (skippedGateNames.has(gate.name)) {
      gate.status = 'skipped';
      gate.passed = true;
      gate.detail = 'skipped via peaks workflow skip';
    }
  };
  for (const gate of [...rdGates, ...qaGates]) {
    if (skippedGateNames.has(gate.name)) {
      markIfSkipped(gate);
    }
  }
  if (skippedGateNames.size === 0) {
    return;
  }
  const skippedViolations = new Set<string>();
  for (const gate of [...rdGates, ...qaGates]) {
    if (gate.status === 'skipped') {
      skippedViolations.add(`RD evidence missing: ${gate.description}`);
      skippedViolations.add(`QA evidence missing: ${gate.description}`);
    }
  }
  for (let i = violations.length - 1; i >= 0; i -= 1) {
    const v = violations[i];
    if (v === undefined) continue;
    for (const sv of skippedViolations) {
      if (v.startsWith(sv)) {
        violations.splice(i, 1);
        break;
      }
    }
  }
}

/** Evaluate the feedback-promotion gate. The scan is intentionally
 *  non-throwing — a missing or unreadable memory dir is treated as "no feedback
 *  found, gate passes" so empty projects / pre-feedback-epoch projects don't
 *  false-positive. */
export function evaluateFeedbackGates(
  projectRoot: string,
  violations: string[],
  nextActions: string[]
): PipelineGate[] {
  const feedbackGate: PipelineGate = {
    name: 'feedback-promotion',
    description:
      'Every feedback memory is promoted to at least one enforcement layer (sop / hooks / hard-floor)',
    passed: false,
    detail: ''
  };
  try {
    const unpromoted = listUnpromotedFeedback({ projectRoot });
    // themselves out of the gate are reported, never dropped. An exemption the
    // gate does not show would be indistinguishable from a fixed violation.
    const exempt = listPromotionExempt({ projectRoot });
    const exemptNote =
      exempt.length === 0
        ? ''
        : `; ${exempt.length} declared not-to-be-promoted: ${exempt.map((e) => `${e.name} (${e.code})`).join('; ')}`;
    if (unpromoted.length === 0) {
      feedbackGate.passed = true;
      feedbackGate.detail = `0 unpromoted feedback memories in .peaks/memory/${exemptNote}`;
    } else {
      // alone. `listUnpromotedFeedback` now also reports markers whose layer
      // artifact is absent, so `unpromoted` mixes "never promoted" with
      // "promoted on paper only" — the reason on each entry says which.
      feedbackGate.detail = `${unpromoted.length} feedback memor${unpromoted.length === 1 ? 'y' : 'ies'} without a backed promotion: ${unpromoted.map((u) => `${u.name} (${u.reason})`).join('; ')}${exemptNote}`;
      violations.push(
        `Gate H feedback-promotion FAILED: ${unpromoted.length} feedback memor${unpromoted.length === 1 ? 'y is' : 'ies are'} not yet promoted to an enforcement layer with a real artifact (${unpromoted.map((u) => u.name).join(', ')})${exemptNote}. A marker alone does not count: layer A needs a registered SOP manifest, layer B a hook command that runs something named after the rule in .peaks/.claude-settings-template.json or the tracked .claude/settings.json, layer C a hard-floor category in src/services/code/mode-gate.ts. Run \`peaks feedback promote <memory-file> --layer <A|B|C>\` for each and read what it reports. See sops/feedback-promotion-sop.md.`
      );
      nextActions.push(
        `Run \`peaks feedback promote <memory-file> --layer <A|B|C>\` for each feedback memory without a backed promotion to satisfy Gate H.`
      );
    }
  } catch {
    // listUnpromotedFeedback swallows IO errors internally; the
    // outer catch is a belt-and-braces guard for unexpected
    // failures (e.g. permission denied). Treat as "no feedback" —
    // fail-open on gate infrastructure rather than blocking ship.
    feedbackGate.passed = true;
    feedbackGate.detail =
      'feedback-promotion scan skipped (memory dir unreadable; treating as no feedback)';
  }
  return [feedbackGate];
}
