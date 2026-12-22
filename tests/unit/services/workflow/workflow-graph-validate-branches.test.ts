// tests/unit/services/workflow/workflow-graph-validate-branches.test.ts
//
// Graph-shape validation: header fields, node/edge/dependency references,
// terminal-node cardinality, dispatch-only fields and cycle detection. Every
// violation must surface as PEAKS_GRAPH_CORRUPTED.
//
// Dimensions covered: behavior, a11y.
// Omitted:
//   - render: validator returns the graph object, never formatted output
//   - integration: pure in-memory validation over plain objects, no IO

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { validateGraph } from '../../../../src/services/workflow/workflow-graph-validate.js';
import { PEAKS_GRAPH_CORRUPTED } from '../../../../src/services/workflow/workflow-graph-store-helpers.js';
import type { WorkflowGraph as GraphShape } from '../../../../src/services/workflow/workflow-graph-types.js';

declareDimensions(
  'tests/unit/services/workflow/workflow-graph-validate-branches.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'validateGraph returns the input graph, not formatted output' },
    { dim: 'integration', reason: 'pure in-memory validation with no filesystem or process IO' }
  ]
);

type NodeLike = Record<string, unknown>;
type GraphLike = Record<string, unknown>;

function node(overrides: NodeLike = {}): NodeLike {
  return {
    id: 'start',
    kind: 'step',
    label: 'Start step',
    status: 'prepared',
    dependsOn: [],
    ...overrides
  };
}

function baseGraph(overrides: GraphLike = {}): GraphLike {
  return {
    workflowId: 'wf-1',
    rootSkill: 'peaks-code',
    nodes: [node({ id: 'start' }), node({ id: 'terminal', kind: 'terminal', label: 'done' })],
    edges: [{ from: 'start', to: 'terminal' }],
    schemaVersion: 1,
    ...overrides
  };
}

function graphWithout(key: string): GraphLike {
  const graph = baseGraph();
  delete graph[key];
  return graph;
}

function errorOf(fn: () => unknown): { code: string | undefined; message: string } {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  const error = caught as Error & { code?: string };
  return { code: error.code, message: error.message };
}

function expectCorrupted(fn: () => unknown, message: string): void {
  const error = errorOf(fn);
  expect(error.code).toBe(PEAKS_GRAPH_CORRUPTED);
  expect(error.message).toBe(message);
}

describe('Scenario: behavior — header validation', () => {
  it('when the graph is not a non-null object, should refuse the shape', () => {
    // given: null, undefined, a string and a number as the graph input
    // when: validateGraph runs on each
    // then: each raises PEAKS_GRAPH_CORRUPTED with the not-an-object message
    expectCorrupted(() => validateGraph(null), 'graph is not an object');
    expectCorrupted(() => validateGraph(undefined), 'graph is not an object');
    expectCorrupted(() => validateGraph('graph'), 'graph is not an object');
    expectCorrupted(() => validateGraph(42), 'graph is not an object');
  });

  it('when workflowId is missing, non-string or malformed, should refuse it', () => {
    // given: graphs whose workflowId is absent, numeric or contains a space
    // when: validateGraph runs on each
    // then: each reports workflowId missing or invalid
    expectCorrupted(
      () => validateGraph(graphWithout('workflowId')),
      'workflowId missing or invalid'
    );
    expectCorrupted(
      () => validateGraph(baseGraph({ workflowId: 12 })),
      'workflowId missing or invalid'
    );
    expectCorrupted(
      () => validateGraph(baseGraph({ workflowId: 'bad id!' })),
      'workflowId missing or invalid'
    );
  });

  it('when rootSkill is missing, empty or non-string, should refuse it', () => {
    // given: graphs whose rootSkill is undefined, empty or a number
    // when: validateGraph runs on each
    // then: each reports rootSkill missing
    expectCorrupted(() => validateGraph(graphWithout('rootSkill')), 'rootSkill missing');
    expectCorrupted(() => validateGraph(baseGraph({ rootSkill: '' })), 'rootSkill missing');
    expectCorrupted(() => validateGraph(baseGraph({ rootSkill: 7 })), 'rootSkill missing');
  });

  it('when parentWorkflowId is present, should accept a string and refuse another type', () => {
    // given: a valid graph with a string parent id and one with a numeric parent id
    // when: validateGraph runs on each
    // then: the string parent passes and the non-string parent is refused
    const parented = baseGraph({ parentWorkflowId: 'parent-wf' });
    expect(validateGraph(parented)).toBe(parented);
    expectCorrupted(
      () => validateGraph(baseGraph({ parentWorkflowId: 99 })),
      'parentWorkflowId must be a string when present'
    );
  });

  it('when nodes or edges are missing or not arrays, should refuse them', () => {
    // given: graphs missing nodes/edges and graphs with non-array values
    // when: validateGraph runs on each
    // then: nodes are checked before edges and each reports its own message
    expectCorrupted(() => validateGraph(graphWithout('nodes')), 'nodes missing');
    expectCorrupted(() => validateGraph(baseGraph({ nodes: {} })), 'nodes missing');
    expectCorrupted(() => validateGraph(graphWithout('edges')), 'edges missing');
    expectCorrupted(() => validateGraph(baseGraph({ edges: 'nope' })), 'edges missing');
  });

  it('when schemaVersion is not exactly 1, should refuse it', () => {
    // given: graphs with schemaVersion 0, 2 and the string "1"
    // when: validateGraph runs on each
    // then: each reports the schemaVersion requirement
    for (const schemaVersion of [0, 2, '1']) {
      expectCorrupted(() => validateGraph(baseGraph({ schemaVersion })), 'schemaVersion must be 1');
    }
  });
});

describe('Scenario: behavior — node validation', () => {
  it('when a node id is malformed or duplicated, should refuse it', () => {
    // given: a node with a numeric id, a spaced id and a duplicate id
    // when: validateGraph runs on each
    // then: each failure names the id problem
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({ nodes: [node({ id: 123 }), node({ id: 'terminal', kind: 'terminal' })] })
        ),
      'invalid node id: 123'
    );
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({ nodes: [node({ id: 'bad id' }), node({ id: 'terminal', kind: 'terminal' })] })
        ),
      'invalid node id: bad id'
    );
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start' }),
              node({ id: 'start' }),
              node({ id: 'terminal', kind: 'terminal' })
            ]
          })
        ),
      'duplicate node id: start'
    );
  });

  it('when a node kind, label or dependsOn shape is invalid, should refuse it', () => {
    // given: nodes with an unknown kind, empty/numeric labels and non-array dependsOn
    // when: validateGraph runs on each
    // then: each field failure reports its specific message
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start', kind: 'bogus' }),
              node({ id: 'terminal', kind: 'terminal' })
            ]
          })
        ),
      'invalid node kind: bogus'
    );
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [node({ id: 'start', label: '' }), node({ id: 'terminal', kind: 'terminal' })]
          })
        ),
      'label missing'
    );
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [node({ id: 'start', label: 5 }), node({ id: 'terminal', kind: 'terminal' })]
          })
        ),
      'label missing'
    );
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start', dependsOn: 'start' }),
              node({ id: 'terminal', kind: 'terminal' })
            ]
          })
        ),
      'dependsOn must be an array'
    );
  });

  it('when a non-dispatch node carries dispatch fields, should refuse it', () => {
    // given: step nodes carrying dispatchRef or lastHeartbeat
    // when: validateGraph runs on each
    // then: dispatch-only fields on a step are refused
    const message = 'dispatchRef/lastHeartbeat only valid on dispatch nodes';
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start', dispatchRef: 'dispatch/a.json' }),
              node({ id: 'terminal', kind: 'terminal' })
            ]
          })
        ),
      message
    );
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start', lastHeartbeat: '2026-01-01T00:00:00Z' }),
              node({ id: 'terminal', kind: 'terminal' })
            ]
          })
        ),
      message
    );
  });

  it('when a dispatch node carries dispatch fields, should accept it', () => {
    // given: a dispatch node with dispatchRef and lastHeartbeat, plus a terminal
    // when: validateGraph runs
    // then: the graph is accepted and returned unchanged
    const graph = baseGraph({
      nodes: [
        node({
          id: 'dispatch-1',
          kind: 'dispatch',
          dispatchRef: 'dispatch/a.json',
          lastHeartbeat: '2026-01-01T00:00:00Z'
        }),
        node({ id: 'terminal', kind: 'terminal', label: 'done' })
      ],
      edges: [{ from: 'dispatch-1', to: 'terminal' }]
    });
    expect(validateGraph(graph)).toBe(graph);
  });

  it('when a graph has zero or two terminal nodes, should refuse the cardinality', () => {
    // given: one graph with no terminal node and one with two terminal nodes
    // when: validateGraph runs on each
    // then: both report the exact terminal count
    expectCorrupted(
      () => validateGraph(baseGraph({ nodes: [node({ id: 'start' })], edges: [] })),
      'exactly one terminal node required (got 0)'
    );
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start' }),
              node({ id: 'terminal-a', kind: 'terminal', label: 'a' }),
              node({ id: 'terminal-b', kind: 'terminal', label: 'b' })
            ],
            edges: []
          })
        ),
      'exactly one terminal node required (got 2)'
    );
  });
});

describe('Scenario: behavior — edges, dependencies and cycles', () => {
  it('when an edge endpoint is unknown or not a string, should refuse it', () => {
    // given: edges with a numeric from, unknown from, numeric to and unknown to
    // when: validateGraph runs on each
    // then: each reports the offending endpoint
    expectCorrupted(
      () => validateGraph(baseGraph({ edges: [{ from: 123, to: 'terminal' }] })),
      'edge from unknown node: 123'
    );
    expectCorrupted(
      () => validateGraph(baseGraph({ edges: [{ from: 'ghost', to: 'terminal' }] })),
      'edge from unknown node: ghost'
    );
    expectCorrupted(
      () => validateGraph(baseGraph({ edges: [{ from: 'start', to: 123 }] })),
      'edge to unknown node: 123'
    );
    expectCorrupted(
      () => validateGraph(baseGraph({ edges: [{ from: 'start', to: 'ghost' }] })),
      'edge to unknown node: ghost'
    );
  });

  it('when a dependency references an unknown node, should refuse it', () => {
    // given: a step whose dependsOn names a missing node
    // when: validateGraph runs
    // then: the dependency failure names the missing node
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start', dependsOn: ['ghost'] }),
              node({ id: 'terminal', kind: 'terminal' })
            ],
            edges: []
          })
        ),
      'dependsOn references unknown node: ghost'
    );
  });

  it('when a graph has a dependency cycle, should refuse it', () => {
    // given: a two-node cycle between start and terminal
    // when: validateGraph runs
    // then: the cycle detector rejects the graph
    expectCorrupted(
      () =>
        validateGraph(
          baseGraph({
            nodes: [
              node({ id: 'start', dependsOn: ['terminal'] }),
              node({ id: 'terminal', kind: 'terminal', dependsOn: ['start'] })
            ],
            edges: []
          })
        ),
      'graph contains a cycle'
    );
  });

  it('when a valid acyclic graph is supplied, should return it as a WorkflowGraph', () => {
    // given: two steps where one depends on the other and ends at the terminal
    // when: validateGraph runs
    // then: the same object is returned with its typed shape intact
    const graph = baseGraph({
      nodes: [
        node({ id: 'start' }),
        node({ id: 'verify', dependsOn: ['start'], label: 'Verify' }),
        node({ id: 'terminal', kind: 'terminal', dependsOn: ['verify'], label: 'done' })
      ],
      edges: [
        { from: 'start', to: 'verify' },
        { from: 'verify', to: 'terminal' }
      ]
    });
    const result: GraphShape = validateGraph(graph);
    expect(result).toBe(graph as unknown as GraphShape);
    expect(result.nodes).toHaveLength(3);
  });
});

describe('Scenario: a11y — refusal errors have a stable code and message', () => {
  it('when a header refusal occurs, should expose the machine code and exact message', () => {
    // given: a graph with an unsupported schemaVersion
    // when: validateGraph throws
    // then: the error code is PEAKS_GRAPH_CORRUPTED and the message is actionable
    const error = errorOf(() => validateGraph(baseGraph({ schemaVersion: 9 })));
    expect(error.code).toBe(PEAKS_GRAPH_CORRUPTED);
    expect(error.message).toBe('schemaVersion must be 1');
  });
});
