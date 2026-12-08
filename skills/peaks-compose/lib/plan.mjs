/**
 * The LanePlan, its nodes, its edges and the six candidate plans.
 *
 * Contract 2 of the request. The plan is written at `draft`; only a
 * confirmation moves it. Validation refuses a node with an empty field, a lane
 * id outside the table, a gate or confirmation the lane's row does not state, an
 * edge to an unknown node, a cycle, or a composed plan with fewer than two
 * nodes — with a plain message, and without writing the plan.
 *
 * The plan carries no lane gate state and no lane verdict. Those live in the
 * lane, behind the lane's own gate; a plan that carries one is refused, because
 * a route selection must never be readable as a gate approval.
 *
 * Dependency-free by design: this file imports one sibling method-card module
 * and performs no I/O.
 */

import { validateAnnotations } from './method-cards.mjs';

/** The six dimensions, in the fixed order every candidate set uses. */
export const DIMENSIONS = Object.freeze([
  'correctness',
  'completeness',
  'scope-minimal',
  'risk-minimal',
  'alternatives-first',
  'constraint-first'
]);

/** The plan statuses; `projected` is never a profile state and never a plan status. */
export const PLAN_STATUSES = Object.freeze([
  'draft',
  'confirmed',
  'executing',
  'complete',
  'cancelled',
  'stuck',
  'returned'
]);

/** A composed plan has at least two nodes; a single-lane request is handed over unchanged. */
export const MIN_COMPOSED_NODES = 2;

/** Every node field, all mandatory. */
export const NODE_FIELDS = Object.freeze([
  'id',
  'laneId',
  'plainLabel',
  'input',
  'output',
  'acceptanceGate',
  'humanConfirmation',
  'dependsOn',
  'methodologyCardIds'
]);

/** Fields a plan or node may never carry: they would be a lane verdict. */
export const FORBIDDEN_FIELDS = Object.freeze([
  'gateState',
  'laneVerdict',
  'verdict',
  'requestState',
  'approved'
]);

/** The one path the plan is written to, under the gitignored `sc/` directory. */
export function planPath(sessionId, rid) {
  return `.peaks/_runtime/${sessionId}/sc/plan-${rid}.json`;
}

/** The one path the candidate set is written to, under the gitignored `sc/` directory. */
export function candidateSetPath(sessionId, rid) {
  return `.peaks/_runtime/${sessionId}/sc/candidates-${rid}.json`;
}

/** Is a node value present and non-empty? An array must hold at least one item. */
function present(value) {
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length > 0;
  return false;
}

/** The first forbidden field on an object, or `null`. */
function forbiddenFieldOf(value) {
  if (value === null || typeof value !== 'object') return null;
  return FORBIDDEN_FIELDS.find((field) => Object.hasOwn(value, field)) ?? null;
}

/**
 * Validate one node against its lane's row.
 *
 * `acceptanceGate` and `humanConfirmation` must EQUAL that row's values —
 * copied, never invented — so a node cannot promise a check its lane does not
 * run. When `cardRows` is supplied, every id in `methodologyCardIds` must exist
 * in the method-card table and the set must cover all four card kinds.
 */
export function validatePlanNode(node, laneById, cardRows = null) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  const forbidden = forbiddenFieldOf(node);
  if (forbidden !== null) {
    fail('FORBIDDEN_FIELD', `node ${String(node?.id)} carries ${forbidden}; a plan holds no lane verdict`);
  }
  for (const field of NODE_FIELDS) {
    if (!present(node?.[field]) && field !== 'dependsOn') {
      fail('EMPTY_FIELD', `node ${String(node?.id)} has an empty ${field}`);
    }
  }
  if (!Array.isArray(node?.dependsOn)) fail('EMPTY_FIELD', `node ${String(node?.id)} has an empty dependsOn`);
  const lane = laneById.get(node?.laneId) ?? null;
  if (lane === null) {
    fail('UNKNOWN_LANE', `node ${String(node?.id)} names lane ${String(node?.laneId)}, which is not in the table`);
    return { ok: errors.length === 0, errors };
  }
  if (node.acceptanceGate !== lane.acceptanceGate) {
    fail(
      'GATE_MISMATCH',
      `node ${String(node?.id)} must copy lane ${lane.laneId}'s own acceptanceGate: ${lane.acceptanceGate}`
    );
  }
  if (node.humanConfirmation !== lane.humanConfirmation) {
    fail(
      'CONFIRMATION_MISMATCH',
      `node ${String(node?.id)} must copy lane ${lane.laneId}'s own humanConfirmation: ${lane.humanConfirmation}`
    );
  }
  if (cardRows !== null) {
    const annotations = validateAnnotations(node?.methodologyCardIds, cardRows);
    for (const error of annotations.errors) {
      fail(error.code, `node ${String(node?.id)}: ${error.message}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Validate the node set and its edges: unique ids, every edge to a real node,
 * every dependency to a real node, and no cycle.
 */
export function validateGraph(nodes, edges = []) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  const ids = new Set();
  for (const node of nodes) {
    if (typeof node?.id !== 'string' || node.id.length === 0) {
      fail('EMPTY_FIELD', 'every node needs an id');
      continue;
    }
    if (ids.has(node.id)) fail('DUPLICATE_NODE', `node id ${node.id} appears more than once`);
    ids.add(node.id);
  }
  if (nodes.length < MIN_COMPOSED_NODES) {
    fail('TOO_FEW_NODES', `a composed plan needs at least ${MIN_COMPOSED_NODES} nodes`);
  }
  for (const node of nodes) {
    for (const dependency of Array.isArray(node?.dependsOn) ? node.dependsOn : []) {
      if (!ids.has(dependency)) {
        fail('UNKNOWN_EDGE', `node ${String(node?.id)} depends on unknown node ${String(dependency)}`);
      }
    }
  }
  for (const edge of edges) {
    if (!ids.has(edge?.from) || !ids.has(edge?.to)) {
      fail('UNKNOWN_EDGE', `edge ${String(edge?.from)} -> ${String(edge?.to)} names an unknown node`);
    }
  }
  // Depth-first cycle hunt over the declared edges plus dependsOn.
  const adjacency = new Map(nodes.map((node) => [node.id, new Set()]));
  for (const edge of edges) {
    adjacency.get(edge?.from)?.add(edge?.to);
  }
  for (const node of nodes) {
    // `dependsOn` names a node that runs FIRST, so the arrow points from the
    // dependency to this node — the same direction an edge uses.
    for (const dependency of Array.isArray(node?.dependsOn) ? node.dependsOn : []) {
      adjacency.get(dependency)?.add(node.id);
    }
  }
  const visiting = new Set();
  const done = new Set();
  const hasCycle = (id) => {
    if (visiting.has(id)) return true;
    if (done.has(id)) return false;
    visiting.add(id);
    for (const next of adjacency.get(id) ?? []) {
      if (hasCycle(next)) return true;
    }
    visiting.delete(id);
    done.add(id);
    return false;
  };
  for (const id of ids) {
    if (hasCycle(id)) {
      fail('CYCLE', 'the plan contains a cycle');
      break;
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Validate a whole draft plan against the lane table and its node graph. */
export function validateLanePlan(plan, laneRows, cardRows = null) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  const forbidden = forbiddenFieldOf(plan);
  if (forbidden !== null) {
    fail('FORBIDDEN_FIELD', `the plan carries ${forbidden}; a plan holds no lane verdict`);
  }
  if (!PLAN_STATUSES.includes(plan?.status)) {
    fail('BAD_STATUS', `plan status ${String(plan?.status)} is not one of ${PLAN_STATUSES.join(', ')}`);
  }
  const laneById = new Map(laneRows.map((row) => [row.laneId, row]));
  const nodes = Array.isArray(plan?.nodes) ? plan.nodes : [];
  for (const node of nodes) {
    errors.push(...validatePlanNode(node, laneById, cardRows).errors);
  }
  errors.push(...validateGraph(nodes, Array.isArray(plan?.edges) ? plan.edges : []).errors);
  return { ok: errors.length === 0, errors };
}

/**
 * Confirmation-time re-validation.
 *
 * A plan built from an older table cannot be confirmed: the table changed, so
 * the plan is stale and must be re-projected. The check is the digest, and it
 * runs before anything else. The method-card table gets the same rule when its
 * digest is supplied.
 */
export function confirmPlan(
  plan,
  currentLanePoolDigest,
  laneRows,
  currentMethodCardsDigest = undefined,
  cardRows = null
) {
  if (
    currentMethodCardsDigest !== undefined &&
    plan?.methodCardsDigest !== currentMethodCardsDigest
  ) {
    return {
      ok: false,
      errors: [
        {
          code: 'METHOD_DIGEST_MISMATCH',
          message:
            'the method-card table changed after this plan was written; it cannot be confirmed until it is rebuilt'
        }
      ]
    };
  }
  if (plan?.lanePoolDigest !== currentLanePoolDigest) {
    return {
      ok: false,
      errors: [
        {
          code: 'DIGEST_MISMATCH',
          message: 'the lane table changed after this plan was written; it cannot be confirmed until it is rebuilt'
        }
      ]
    };
  }
  return validateLanePlan(plan, laneRows, cardRows);
}

/** May a lane run from this plan? Never from `draft`, `cancelled` or a stopped plan. */
export function mayRunLane(plan) {
  return plan?.status === 'confirmed' || plan?.status === 'executing';
}

/** Validate one candidate plan. */
export function validateCandidate(candidate, laneRows) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  if (!DIMENSIONS.includes(candidate?.dimension)) {
    fail('BAD_DIMENSION', `candidate dimension ${String(candidate?.dimension)} is not one of ${DIMENSIONS.join(', ')}`);
  }
  const forbidden = forbiddenFieldOf(candidate);
  if (forbidden !== null) {
    fail('FORBIDDEN_FIELD', `candidate ${String(candidate?.dimension)} carries ${forbidden}; a candidate holds no lane verdict`);
  }
  for (const field of ['plainLabel', 'plainSummary', 'costLine', 'riskLine', 'tradeOff', 'dieOn', 'auditAnnotation']) {
    if (!present(candidate?.[field])) fail('EMPTY_FIELD', `candidate ${String(candidate?.dimension)} has an empty ${field}`);
  }
  errors.push(...validateLanePlan({ status: 'draft', nodes: candidate?.nodes ?? [], edges: candidate?.edges ?? [] }, laneRows).errors);
  return { ok: errors.length === 0, errors };
}

/** Validate a candidate set: one candidate per dimension, in the fixed order. */
export function validateCandidateSet(set, laneRows) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  if (!present(set?.profileVersion)) fail('EMPTY_FIELD', 'the candidate set needs profileVersion');
  if (!present(set?.lanePoolDigest)) fail('EMPTY_FIELD', 'the candidate set needs lanePoolDigest');
  const candidates = Array.isArray(set?.candidates) ? set.candidates : [];
  if (candidates.length !== DIMENSIONS.length) {
    fail('CANDIDATE_COUNT', `a candidate set has ${DIMENSIONS.length} candidates`);
  }
  candidates.forEach((candidate, index) => {
    if (candidate?.dimension !== DIMENSIONS[index]) {
      fail('CANDIDATE_ORDER', `candidate ${index} must be ${DIMENSIONS[index]}`);
    }
    errors.push(...validateCandidate(candidate, laneRows).errors);
  });
  return { ok: errors.length === 0, errors };
}
