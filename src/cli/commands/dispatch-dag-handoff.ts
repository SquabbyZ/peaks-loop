/**
 * v0.4 — handoff-backed DAG dispatch prompts.
 *
 * When `--from-handoff` is set on `--from-dag`, every `rd` / `qa` node reads
 * its own single handoff (rid = `node.requestId ?? node.id`), verifies the
 * role's required sections and gets a prompt built by `buildRolePrompt`.
 * Any failing node refuses the whole run BEFORE `runLayeredDag` executes.
 * Non-contract roles (anything but rd/qa) are skipped and keep the legacy
 * node prompt.
 */
import {
  buildRolePrompt,
  getRoleContract,
  handoffPath,
  readHandoff,
  verifyHandoff,
  type HandoffVerifyError,
  type RoleId
} from 'peaks-loop-mut';

import type { SliceDag, SliceNode } from '../../services/dispatch/slice-dag.js';
import { emitDagFailure } from './dispatch-dag-failure.js';
import type { DagIds, DagScope } from './dispatch-dag-preflight.js';
import type { HandoffPromptInfo } from './dispatch-handoff-mode.js';

/** One handoff-backed node: its built prompt, effective rid and metadata. */
export type DagHandoffPrompt = {
  readonly rid: string;
  readonly prompt: string;
  readonly info: HandoffPromptInfo;
};

/** Resolved handoff prompts plus the envelope metadata for one DAG run. */
export type DagHandoffResolution = {
  readonly prompts: ReadonlyMap<string, DagHandoffPrompt>;
  readonly handoffs: Record<string, HandoffPromptInfo>;
};

type NodeFailure = {
  readonly sliceId: string;
  readonly rid: string;
  readonly code: 'HANDOFF_NOT_FOUND' | 'HANDOFF_VERIFY_FAILED';
  readonly errors?: readonly HandoffVerifyError[];
  readonly nextAction: string;
};

type NodeResolution =
  | { readonly ok: true; readonly entry: DagHandoffPrompt }
  | { readonly ok: false; readonly failure: NodeFailure };

/** Only rd and qa carry a role contract this slice defines. */
function contractRole(role: string): RoleId | null {
  return role === 'rd' || role === 'qa' ? role : null;
}

function formatError(entry: HandoffVerifyError): string {
  const section = entry.section !== undefined ? ` [${entry.section}]` : '';
  return `${entry.code}${section}: ${entry.message}`;
}

function verifyFailure(
  node: SliceNode,
  rid: string,
  path: string,
  errors: readonly HandoffVerifyError[]
): NodeResolution {
  return {
    ok: false,
    failure: {
      sliceId: node.id,
      rid,
      code: 'HANDOFF_VERIFY_FAILED',
      errors,
      nextAction: `Node ${node.id}: fix handoff ${path} (${errors.map(formatError).join('; ')}) and mark every required section verified.`
    }
  };
}

function notFoundFailure(node: SliceNode, rid: string): NodeResolution {
  return {
    ok: false,
    failure: {
      sliceId: node.id,
      rid,
      code: 'HANDOFF_NOT_FOUND',
      nextAction: `Node ${node.id}: run \`peaks handoff init --rid ${rid}\` and write its required handoff sections before dispatching.`
    }
  };
}

function resolveNode(node: SliceNode, role: RoleId, ids: DagIds): NodeResolution {
  const rid = node.requestId ?? node.id;
  const path = handoffPath(ids.projectRoot, ids.sid, rid);
  const doc = readHandoff({ projectRoot: ids.projectRoot, sessionId: ids.sid, rid });
  if (doc === null) return notFoundFailure(node, rid);
  const contract = getRoleContract(role);
  const verified = verifyHandoff(doc, { requiredSections: contract.requires, expectedRid: rid });
  if (!verified.ok) return verifyFailure(node, rid, path, verified.errors);
  const built = buildRolePrompt({
    role,
    handoff: doc,
    ...(node.prompt !== undefined ? { extraContext: node.prompt } : {})
  });
  return {
    ok: true,
    entry: {
      rid,
      prompt: built.prompt,
      info: { path, bytes: built.bytes, sections: built.sections }
    }
  };
}

function emitHandoffRefusal(failures: readonly NodeFailure[], scope: DagScope): null {
  const nodes = failures.map(({ sliceId, rid, code, errors }) => ({
    sliceId,
    rid,
    code,
    ...(errors !== undefined ? { errors } : {})
  }));
  return emitDagFailure(scope.io, scope.asJson, {
    role: scope.role,
    code: failures[0]?.code ?? 'HANDOFF_VERIFY_FAILED',
    message: `handoff verification failed for ${failures.length} DAG node(s): ${failures
      .map((failure) => failure.sliceId)
      .join(', ')}`,
    extra: { nodes },
    nextActions: failures.map((failure) => failure.nextAction)
  });
}

/**
 * Resolve every rd/qa node's prompt from its handoff. Emits a structured
 * refusal and returns `null` when any node is missing its handoff or fails
 * verification; otherwise returns the per-slice prompts + envelope metadata.
 */
export function resolveDagHandoffs(
  dag: SliceDag,
  ids: DagIds,
  scope: DagScope
): DagHandoffResolution | null {
  const prompts = new Map<string, DagHandoffPrompt>();
  const handoffs: Record<string, HandoffPromptInfo> = {};
  const failures: NodeFailure[] = [];
  for (const node of dag.nodes) {
    const role = contractRole(node.role);
    if (role === null) continue;
    const resolved = resolveNode(node, role, ids);
    if (!resolved.ok) {
      failures.push(resolved.failure);
      continue;
    }
    prompts.set(node.id, resolved.entry);
    handoffs[node.id] = resolved.entry.info;
  }
  if (failures.length > 0) return emitHandoffRefusal(failures, scope);
  return { prompts, handoffs };
}
