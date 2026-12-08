// tests/unit/skills/peaks-compose-plan.test.ts
//
// Contract 2, proved from fixtures: a node missing a field, an unknown lane, a
// gate the lane's row does not state, an unknown edge, a cycle and a one-node
// plan are each refused with a plain message and no plan is written. A valid
// two-lane plan passes, and a plan built from an older table cannot be
// confirmed.
//
// Dimensions:
//   - behavior:    validation refusals, confirmation, the run gate
//   - integration: the real lane rows and the sc/ artifact paths
//   - render:      the plan and candidate-set shapes
//   - a11y:        the refusal a reader acts on

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  candidateSetPath,
  confirmPlan,
  mayRunLane,
  planPath,
  validateCandidateSet,
  validateLanePlan
} from '../../../skills/peaks-compose/lib/plan.mjs';
import {
  candidateOf,
  draftPlan,
  laneDigest,
  laneRows,
  methodCardRows,
  planNode
} from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-plan.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ROWS = laneRows();

/** The error codes of a verdict. */
function codes(result: { errors: Array<{ code: string }> }): string[] {
  return result.errors.map((error) => error.code);
}

describe('(behavior) node and graph validation', () => {
  it('when a valid two-lane plan is checked, should pass', () => {
    // given: a two-node plan over two real lanes
    // when: the plan is validated
    // then: it passes
    expect(validateLanePlan(draftPlan(ROWS), ROWS).ok).toBe(true);
  });

  it('when a node field is empty, should refuse it', () => {
    // given: a plan whose second node has an empty output
    // when: the plan is validated
    // then: the empty field is named
    const plan = draftPlan(ROWS, {
      nodes: [
        planNode(ROWS, 'n1', 'peaks-design', []),
        planNode(ROWS, 'n2', 'peaks-content', ['n1'], { output: [] })
      ]
    });
    const result = validateLanePlan(plan, ROWS);
    expect(codes(result)).toContain('EMPTY_FIELD');
  });

  it('when a node names a lane outside the table, should refuse it', () => {
    // given: a plan whose second node names an invented lane
    // when: the plan is validated
    // then: the unknown lane is named
    const plan = draftPlan(ROWS, {
      nodes: [
        planNode(ROWS, 'n1', 'peaks-design', []),
        planNode(ROWS, 'n2', 'peaks-content', ['n1'], { laneId: 'peaks-page' })
      ]
    });
    expect(codes(validateLanePlan(plan, ROWS))).toContain('UNKNOWN_LANE');
  });

  it('when a node invents its acceptance gate, should refuse it', () => {
    // given: a node whose acceptance gate is not the lane's own
    // when: the plan is validated
    // then: the mismatch is named
    const plan = draftPlan(ROWS, {
      nodes: [
        planNode(ROWS, 'n1', 'peaks-design', [], { acceptanceGate: 'whatever I like' }),
        planNode(ROWS, 'n2', 'peaks-content', ['n1'])
      ]
    });
    expect(codes(validateLanePlan(plan, ROWS))).toContain('GATE_MISMATCH');
  });

  it('when an edge points at an unknown node, should refuse it', () => {
    // given: an edge to a node that does not exist
    // when: the plan is validated
    // then: the unknown edge is named
    const plan = draftPlan(ROWS, { edges: [{ from: 'n1', to: 'ghost' }] });
    expect(codes(validateLanePlan(plan, ROWS))).toContain('UNKNOWN_EDGE');
  });

  it('when the graph contains a cycle, should refuse it', () => {
    // given: two nodes that depend on each other
    // when: the plan is validated
    // then: the cycle is named
    const plan = draftPlan(ROWS, {
      nodes: [
        planNode(ROWS, 'n1', 'peaks-design', ['n2']),
        planNode(ROWS, 'n2', 'peaks-content', ['n1'])
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n1' }
      ]
    });
    expect(codes(validateLanePlan(plan, ROWS))).toContain('CYCLE');
  });

  it('when the plan has one node, should refuse it as not composed', () => {
    // given: a single-node plan
    // when: the plan is validated
    // then: it is refused as too small to be a composition
    const plan = draftPlan(ROWS, { nodes: [planNode(ROWS, 'n1', 'peaks-design', [])], edges: [] });
    expect(codes(validateLanePlan(plan, ROWS))).toContain('TOO_FEW_NODES');
  });

  it('when a plan carries a lane verdict, should refuse it', () => {
    // given: a plan that carries a gateState field
    // when: the plan is validated
    // then: the forbidden verdict field is named
    const plan = draftPlan(ROWS, { gateState: 'passed' });
    expect(codes(validateLanePlan(plan, ROWS))).toContain('FORBIDDEN_FIELD');
  });

  it('when a node names an unknown method card, should refuse it', () => {
    // given: a valid plan whose node annotates an id the table does not hold
    // when: the plan is validated against the method-card table
    // then: the unknown card id is named and no plan passes
    const plan = draftPlan(ROWS, {
      nodes: [
        planNode(ROWS, 'n1', 'peaks-design', [], {
          methodologyCardIds: [
            'role-method:peaks-design',
            'control-loop',
            'eval',
            'evolution',
            'made-up-card'
          ]
        }),
        planNode(ROWS, 'n2', 'peaks-content', ['n1'])
      ]
    });
    const result = validateLanePlan(plan, ROWS, methodCardRows());
    expect(codes(result)).toContain('UNKNOWN_CARD_ID');
  });
});

describe('(behavior) confirmation and the run gate', () => {
  it('when the lane table changed after the plan was written, should refuse confirmation', () => {
    // given: a plan whose digest no longer matches the table
    // when: confirmation runs
    // then: it is refused as a digest mismatch
    const plan = draftPlan(ROWS);
    const result = confirmPlan(plan, 'sha256:changed', ROWS);
    expect(result.ok).toBe(false);
    expect(codes(result)).toContain('DIGEST_MISMATCH');
  });

  it('when the digest still matches, should confirm the plan', () => {
    // given: a plan and the current digest
    // when: confirmation runs
    // then: it passes
    const plan = draftPlan(ROWS);
    expect(confirmPlan(plan, laneDigest(ROWS), ROWS).ok).toBe(true);
  });

  it('when a plan is not confirmed, should not run a lane', () => {
    // given: plans in draft, cancelled and confirmed states
    // when: the run gate is asked
    // then: only the confirmed plan may run
    expect(mayRunLane({ status: 'draft' })).toBe(false);
    expect(mayRunLane({ status: 'cancelled' })).toBe(false);
    expect(mayRunLane({ status: 'confirmed' })).toBe(true);
  });
});

describe('(integration) the real lane rows and the artifact paths', () => {
  it('when the nodes copy the real lane rows, should pass against those rows', () => {
    // given: nodes built from the real table
    // when: validated against the same rows
    // then: it passes — the copy is the table's own values
    expect(validateLanePlan(draftPlan(laneRows()), laneRows()).ok).toBe(true);
  });

  it('when the plan and candidate-set paths are rendered, should land under sc/', () => {
    // given: a session id and a request id
    // when: each path is rendered
    // then: both are under .peaks/_runtime/<sessionId>/sc/
    expect(planPath('session-1', 'rid-1')).toBe('.peaks/_runtime/session-1/sc/plan-rid-1.json');
    expect(candidateSetPath('session-1', 'rid-1')).toBe(
      '.peaks/_runtime/session-1/sc/candidates-rid-1.json'
    );
  });
});

describe('(render) the candidate set', () => {
  const DIMENSIONS = [
    'correctness',
    'completeness',
    'scope-minimal',
    'risk-minimal',
    'alternatives-first',
    'constraint-first'
  ];

  it('when six candidates follow the fixed order, should pass', () => {
    // given: one candidate per dimension, in order
    // when: the set is validated
    // then: it passes
    const set = {
      profileVersion: 1,
      lanePoolDigest: laneDigest(ROWS),
      generatedAt: 't1',
      candidates: DIMENSIONS.map((dimension) => candidateOf(ROWS, dimension))
    };
    expect(validateCandidateSet(set, ROWS).ok).toBe(true);
  });

  it('when a candidate is out of order, should refuse the set', () => {
    // given: the first two candidates swapped
    // when: the set is validated
    // then: the order defect is named
    const candidates = DIMENSIONS.map((dimension) => candidateOf(ROWS, dimension));
    [candidates[0], candidates[1]] = [candidates[1]!, candidates[0]!];
    const set = {
      profileVersion: 1,
      lanePoolDigest: laneDigest(ROWS),
      generatedAt: 't1',
      candidates
    };
    expect(codes(validateCandidateSet(set, ROWS))).toContain('CANDIDATE_ORDER');
  });

  it('when a candidate carries a lane verdict, should refuse it', () => {
    // given: a candidate with a verdict field added
    // when: the set is validated
    // then: the forbidden field is named on the candidate
    const candidates = DIMENSIONS.map((dimension) => candidateOf(ROWS, dimension));
    candidates[0] = candidateOf(ROWS, DIMENSIONS[0]!, { gateState: 'passed' });
    const set = {
      profileVersion: 1,
      lanePoolDigest: laneDigest(ROWS),
      generatedAt: 't1',
      candidates
    };
    expect(codes(validateCandidateSet(set, ROWS))).toContain('FORBIDDEN_FIELD');
  });
});

describe('(a11y) the refusal a reader acts on', () => {
  it('when a gate is invented, should name the lane whose gate must be copied', () => {
    // given: a node with an invented gate
    // when: the refusal renders
    // then: it names the lane and its own gate
    const plan = draftPlan(ROWS, {
      nodes: [
        planNode(ROWS, 'n1', 'peaks-design', [], { acceptanceGate: 'invented' }),
        planNode(ROWS, 'n2', 'peaks-content', ['n1'])
      ]
    });
    const message = validateLanePlan(plan, ROWS)
      .errors.map((error: { message: string }) => error.message)
      .join(' ');
    expect(message).toContain('peaks-design');
    expect(message).toContain('acceptanceGate');
  });
});
