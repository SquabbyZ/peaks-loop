/**
 * Stop-assertion evaluation: reuse the existing request-artifact gates instead
 * of inventing an assertion language. A declared gate is `<role>:<state>` from
 * the existing request transition vocabulary; if no request artifacts exist
 * for the record's request the assertion is not applicable (ad-hoc dispatch).
 */
import { checkPrerequisites, type RequestType } from '../artifacts/artifact-prerequisites.js';
import {
  listRequestArtifacts,
  showRequestArtifact,
  REQUEST_ID_PATTERN,
  type RequestArtifactRole,
  type RequestArtifactState,
  type RequestArtifactSummary
} from '../artifacts/request-artifact-service.js';
import { allowedStatesForRole } from '../artifacts/request-artifact-state-helpers.js';
import { buildBorderViolation } from './borders-evaluator.js';
import { recordBorderViolation } from './borders-enforcement.js';
import type { BorderViolation, StopAssertionEvaluation } from './borders-types.js';
import { readRecord } from './dispatch-record-read.js';
import type { DispatchRecord } from './dispatch-record-types.js';

const GATE_ROLES: ReadonlySet<string> = new Set<RequestArtifactRole>([
  'prd',
  'ui',
  'rd',
  'qa',
  'sc',
  'design'
]);

interface EvaluationFields {
  readonly gate: string;
  readonly requestId: string;
  readonly applicable: boolean;
  readonly satisfied: boolean;
  readonly missing?: readonly string[];
  readonly reason: string;
}

function resultWith(record: DispatchRecord, fields: EvaluationFields): StopAssertionEvaluation {
  return {
    applicable: fields.applicable,
    satisfied: fields.satisfied,
    gate: fields.gate,
    role: record.role,
    requestId: fields.requestId,
    missing: fields.missing ?? [],
    reason: fields.reason
  };
}

function invalidGate(
  gate: string,
  record: DispatchRecord,
  requestId: string
): StopAssertionEvaluation {
  return resultWith(record, {
    gate,
    requestId,
    applicable: true,
    satisfied: false,
    reason: `invalid stop assert gate ${gate}`
  });
}

type ParsedGate =
  | { readonly ok: true; readonly role: RequestArtifactRole; readonly state: RequestArtifactState }
  | { readonly ok: false; readonly evaluation: StopAssertionEvaluation };

function parseGate(gate: string, record: DispatchRecord, requestId: string): ParsedGate {
  const parts = gate.split(':');
  const rolePart = parts[0];
  const statePart = parts[1];
  if (
    parts.length !== 2 ||
    rolePart === undefined ||
    statePart === undefined ||
    rolePart.length === 0 ||
    statePart.length === 0
  ) {
    return { ok: false, evaluation: invalidGate(gate, record, requestId) };
  }
  if (!GATE_ROLES.has(rolePart)) {
    return { ok: false, evaluation: invalidGate(gate, record, requestId) };
  }
  const role = rolePart as RequestArtifactRole;
  const allowed = allowedStatesForRole(role) as readonly string[];
  if (!allowed.includes(statePart)) {
    return { ok: false, evaluation: invalidGate(gate, record, requestId) };
  }
  return { ok: true, role, state: statePart as RequestArtifactState };
}

function requestIdFromRef(ref: string, fallback: string): string {
  if (!ref.startsWith('request:')) return fallback;
  const rid = ref.slice('request:'.length);
  return rid.length > 0 ? rid : fallback;
}

async function readShowArtifact(
  projectRoot: string,
  role: RequestArtifactRole,
  requestId: string,
  sessionId: string
): Promise<Awaited<ReturnType<typeof showRequestArtifact>>> {
  if (!REQUEST_ID_PATTERN.test(requestId)) return null;
  try {
    return await showRequestArtifact({ projectRoot, role, requestId, sessionId });
  } catch (error) {
    void error;
    return null;
  }
}

type SummaryRead =
  | { readonly ok: true; readonly summaries: readonly RequestArtifactSummary[] }
  | { readonly ok: false; readonly reason: string };

async function readRequestSummaries(projectRoot: string, sessionId: string): Promise<SummaryRead> {
  try {
    return { ok: true, summaries: await listRequestArtifacts({ projectRoot, sessionId }) };
  } catch (error) {
    return {
      ok: false,
      reason: `failed to read request artifacts: ${(error as Error).message}`
    };
  }
}

function collectMissing(
  artifact: Awaited<ReturnType<typeof showRequestArtifact>>,
  role: RequestArtifactRole,
  requestId: string,
  prerequisitePaths: readonly string[]
): string[] {
  const missing: string[] = [];
  if (artifact === null) missing.push(`${role}/requests/${requestId}.md`);
  for (const path of prerequisitePaths) {
    if (!missing.includes(path)) missing.push(path);
  }
  return missing;
}

async function evaluateGateWithArtifacts(input: {
  readonly record: DispatchRecord;
  readonly projectRoot: string;
  readonly gate: string;
  readonly requestId: string;
  readonly role: RequestArtifactRole;
  readonly state: RequestArtifactState;
  readonly fallbackRequestType: RequestType;
}): Promise<StopAssertionEvaluation> {
  const { record, projectRoot, gate, requestId, role, state } = input;
  const artifact = await readShowArtifact(projectRoot, role, requestId, record.sessionId);
  const requestType = artifact?.requestType ?? input.fallbackRequestType;
  let result: Awaited<ReturnType<typeof checkPrerequisites>>;
  try {
    result = await checkPrerequisites({
      projectRoot,
      sessionId: record.sessionId,
      role,
      newState: state,
      requestId,
      requestType,
      emitEvents: false
    });
  } catch (error) {
    return resultWith(record, {
      gate,
      requestId,
      applicable: true,
      satisfied: false,
      reason: `stop-assertion unmet: gate ${gate} rejected: ${(error as Error).message}`
    });
  }
  const missing = collectMissing(
    artifact,
    role,
    requestId,
    result.missing.map((entry) => entry.path)
  );
  const satisfied = artifact !== null && result.ok;
  return resultWith(record, {
    gate,
    requestId,
    applicable: true,
    satisfied,
    missing,
    reason: satisfied
      ? `stop-assertion met: gate ${gate}`
      : `stop-assertion unmet: gate ${gate} rejected: missing ${missing.join(', ')}`
  });
}

/** Evaluate a record's declared stop assertion against the existing gates. */
export async function evaluateStopAssertionGate(
  record: DispatchRecord,
  projectRoot: string
): Promise<StopAssertionEvaluation> {
  const assertion = record.borders?.stopAssertion;
  if (assertion === undefined) {
    return resultWith(record, {
      gate: '',
      requestId: record.requestId,
      applicable: false,
      satisfied: true,
      reason: 'no stop assertion declared'
    });
  }
  const gate = assertion.gate;
  const requestId = requestIdFromRef(assertion.ref, record.requestId);
  const parsed = parseGate(gate, record, requestId);
  if (!parsed.ok) return parsed.evaluation;
  const summaryRead = await readRequestSummaries(projectRoot, record.sessionId);
  if (!summaryRead.ok) {
    return resultWith(record, {
      gate,
      requestId,
      applicable: true,
      satisfied: false,
      reason: `stop-assertion unmet: gate ${gate} rejected: ${summaryRead.reason}`
    });
  }
  const matched = summaryRead.summaries.filter((summary) => summary.requestId === requestId);
  if (matched.length === 0) {
    return resultWith(record, {
      gate,
      requestId,
      applicable: false,
      satisfied: true,
      reason: `no request artifacts for ${requestId}; stop assertion not applicable`
    });
  }
  return evaluateGateWithArtifacts({
    record,
    projectRoot,
    gate,
    requestId,
    role: parsed.role,
    state: parsed.state,
    fallbackRequestType: matched[0]?.requestType ?? 'feature'
  });
}

export interface StopAssertionPrecheck {
  readonly blocked: boolean;
  readonly reason: string;
}

/**
 * Shared completion precheck: an existing violation or an unmet stop assertion
 * stops a success transition and records the stop-assertion trace. Used by
 * heartbeat done, finalize, and ledger cleanup so the three paths agree.
 */
export async function precheckStopAssertionForCompletion(input: {
  readonly recordPath: string;
  readonly projectRoot: string;
}): Promise<StopAssertionPrecheck> {
  const record = readRecord(input.recordPath);
  if ((record.borderViolations ?? []).length > 0) {
    return { blocked: true, reason: 'record is already stopped by a border violation' };
  }
  if (record.borders === undefined) return { blocked: false, reason: 'no border declaration' };
  const evaluation = await evaluateStopAssertionGate(record, input.projectRoot);
  if (!evaluation.applicable || evaluation.satisfied) {
    return { blocked: false, reason: evaluation.reason };
  }
  const violation = buildStopAssertionViolation(record, evaluation);
  recordBorderViolation({
    recordPath: input.recordPath,
    violation,
    projectRoot: input.projectRoot
  });
  return { blocked: true, reason: evaluation.reason };
}

/** Deterministic stop-assertion violation skeleton for the shared recorder. */
export function buildStopAssertionViolation(
  record: DispatchRecord,
  evaluation: StopAssertionEvaluation
): BorderViolation {
  const observed = evaluation.missing.join(', ') || 'unmet';
  return {
    ...buildBorderViolation(
      'stop-assertion',
      record.role,
      evaluation.gate,
      observed,
      evaluation.reason
    ),
    evidence: `stop-assertion:${evaluation.gate}`
  };
}
