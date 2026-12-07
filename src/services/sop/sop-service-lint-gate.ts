import type { SopLintFinding } from './sop-service-types.js';
import {
  SOP_GATE_CHECK_TYPES,
  SOP_ID_PATTERN,
  type SopGate,
  type SopGateCheck
} from './sop-types.js';

/** Append one blocking lint finding, optionally bound to a gate id. */
export function pushError(
  findings: SopLintFinding[],
  code: string,
  message: string,
  gateId?: string
): void {
  findings.push(
    gateId === undefined
      ? { code, message, severity: 'error' }
      : { code, message, gateId, severity: 'error' }
  );
}

/** The `##`-heading label a gate is reported under. */
function gateLabel(gate: SopGate, index: number): string {
  return typeof gate?.id === 'string' && gate.id.length > 0 ? gate.id : `#${index}`;
}

/**
 * Validate the gate's own id and uniqueness, registering it as seen. Returns
 * the id, or `null` when the gate cannot be linted further.
 */
function acceptGateId(
  gate: SopGate,
  index: number,
  seenGateIds: Set<string>,
  findings: SopLintFinding[]
): string | null {
  const label = gateLabel(gate, index);
  if (typeof gate?.id !== 'string' || !SOP_ID_PATTERN.test(gate.id)) {
    pushError(
      findings,
      'INVALID_GATE_ID',
      `Gate ${label} has an invalid id (expected lowercase kebab)`,
      label
    );
    return null;
  }
  if (seenGateIds.has(gate.id)) {
    pushError(findings, 'DUPLICATE_GATE_ID', `Duplicate gate id "${gate.id}"`, gate.id);
    return null;
  }
  seenGateIds.add(gate.id);
  return gate.id;
}

/** `GATE_PHASE_UNKNOWN` when the gate binds to a phase the manifest does not declare. */
function lintGatePhase(
  gate: SopGate,
  gateId: string,
  phases: Set<string>,
  findings: SopLintFinding[]
): void {
  if (typeof gate.phase !== 'string' || !phases.has(gate.phase)) {
    pushError(
      findings,
      'GATE_PHASE_UNKNOWN',
      `Gate "${gateId}" binds to unknown phase "${String(gate.phase)}"`,
      gateId
    );
  }
}

/** The gate's check, or `null` (with `INVALID_CHECK_TYPE`) when its shape is unusable. */
function acceptGateCheck(
  gate: SopGate,
  gateId: string,
  findings: SopLintFinding[]
): SopGateCheck | null {
  const check = gate.check;
  if (
    check === null ||
    typeof check !== 'object' ||
    !(SOP_GATE_CHECK_TYPES as ReadonlyArray<string>).includes(
      (check as { type?: string }).type ?? ''
    )
  ) {
    pushError(
      findings,
      'INVALID_CHECK_TYPE',
      `Gate "${gateId}" has an invalid or missing check type (expected ${SOP_GATE_CHECK_TYPES.join(' | ')})`,
      gateId
    );
    return null;
  }
  return check;
}

function lintFileExistsCheck(
  check: Extract<SopGateCheck, { type: 'file-exists' }>,
  gateId: string,
  findings: SopLintFinding[]
): void {
  if (typeof check.path !== 'string' || check.path.length === 0) {
    pushError(
      findings,
      'CHECK_MISSING_FIELD',
      `Gate "${gateId}" file-exists check requires a non-empty "path"`,
      gateId
    );
  }
}

function lintGrepCheck(
  check: Extract<SopGateCheck, { type: 'grep' }>,
  gateId: string,
  findings: SopLintFinding[]
): void {
  if (
    typeof check.file !== 'string' ||
    check.file.length === 0 ||
    typeof check.pattern !== 'string' ||
    check.pattern.length === 0
  ) {
    pushError(
      findings,
      'CHECK_MISSING_FIELD',
      `Gate "${gateId}" grep check requires non-empty "file" and "pattern"`,
      gateId
    );
  }
}

function lintCommandCheck(
  check: Extract<SopGateCheck, { type: 'command' }>,
  gateId: string,
  allowCommands: boolean,
  findings: SopLintFinding[]
): void {
  if (
    !Array.isArray(check.run) ||
    check.run.length === 0 ||
    !check.run.every((part) => typeof part === 'string')
  ) {
    pushError(
      findings,
      'CHECK_MISSING_FIELD',
      `Gate "${gateId}" command check requires a non-empty string array "run"`,
      gateId
    );
  }
  if (!allowCommands) {
    pushError(
      findings,
      'COMMAND_NOT_ALLOWED',
      `Gate "${gateId}" uses a command check; re-run with --allow-commands to permit command-type gates`,
      gateId
    );
  }
}

function lintGateCheck(
  check: SopGateCheck,
  gateId: string,
  allowCommands: boolean,
  findings: SopLintFinding[]
): void {
  switch (check.type) {
    case 'file-exists':
      lintFileExistsCheck(check, gateId, findings);
      return;
    case 'grep':
      lintGrepCheck(check, gateId, findings);
      return;
    case 'command':
      lintCommandCheck(check, gateId, allowCommands, findings);
      return;
    default:
      return;
  }
}

export type GateLintContext = {
  readonly phases: Set<string>;
  readonly seenGateIds: Set<string>;
  readonly allowCommands: boolean;
  readonly findings: SopLintFinding[];
};

export function lintGate(gate: SopGate, index: number, context: GateLintContext): void {
  const gateId = acceptGateId(gate, index, context.seenGateIds, context.findings);
  if (gateId === null) {
    return;
  }
  lintGatePhase(gate, gateId, context.phases, context.findings);
  const check = acceptGateCheck(gate, gateId, context.findings);
  if (check === null) {
    return;
  }
  lintGateCheck(check, gateId, context.allowCommands, context.findings);
}
