// tests/unit/services/dispatch/slice-dag.test.ts
//
// Branch coverage for the pure slice DAG model: validation of malformed
// nodes/edges/optional fields, foundation dependency rules, topological
// ordering priorities, cycle detection, ready-set computation and
// deterministic serialization/hashing.
//
// Dimensions covered:
//   - behavior: validation errors, ordering, ready-set, cycle detection
//   - render:   deterministic JSON serialization shape
//   - a11y:     structured error classes and messages
// Omitted:
//   - integration: pure module, no I/O or subprocess boundaries.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  hashDag,
  InvalidSliceDagError,
  serializeDag,
  SliceDagCycleError,
  sliceReadyToRun,
  topologicalLevels,
  validateDag,
  type SliceDag
} from '../../../../src/services/dispatch/slice-dag.js';

declareDimensions(
  'tests/unit/services/dispatch/slice-dag.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'slice-dag is pure in-memory logic with no filesystem, subprocess or network IO'
    }
  ]
);

function invalid(dag: unknown, pattern: RegExp): void {
  expect(() => validateDag(dag as SliceDag)).toThrow(InvalidSliceDagError);
  expect(() => validateDag(dag as SliceDag)).toThrow(pattern);
}

describe('validateDag', () => {
  it('when the dag shape is malformed or empty, should reject it', () => {
    // given: null, non-array fields and an empty node list
    // when:  validateDag inspects each candidate
    // then:  every shape is refused with the matching message
    invalid(null, /must have nodes and edges arrays/);
    invalid({ nodes: {}, edges: [] }, /must have nodes and edges arrays/);
    invalid({ nodes: [], edges: null }, /must have nodes and edges arrays/);
    invalid({ nodes: [], edges: [] }, /at least one node/);
  });

  it('when node basics are malformed or duplicated, should reject them', () => {
    // given: nodes missing id/role or repeating an id
    // when:  validateDag validates node basics
    // then:  the first violation is named
    invalid({ nodes: [null], edges: [] }, /non-empty id/);
    invalid({ nodes: [{ id: '', role: 'dev' }], edges: [] }, /non-empty id/);
    invalid({ nodes: [{ id: 7, role: 'dev' }], edges: [] }, /non-empty id/);
    invalid({ nodes: [{ id: 'a', role: '' }], edges: [] }, /non-empty role/);
    invalid({ nodes: [{ id: 'a', role: 5 }], edges: [] }, /non-empty role/);
    invalid(
      {
        nodes: [
          { id: 'a', role: 'dev' },
          { id: 'a', role: 'dev' }
        ],
        edges: []
      },
      /duplicate node id: a/
    );
  });

  it('when an edge is malformed or references a missing node, should reject it', () => {
    // given: null/non-string edges, unknown endpoints and a self-loop
    // when:  validateDag checks every edge
    // then:  each violations throws its named error
    const nodes = [
      { id: 'a', role: 'dev' },
      { id: 'b', role: 'dev' }
    ];
    invalid({ nodes, edges: [null] }, /string from\/to/);
    invalid({ nodes, edges: [{ from: 1, to: 'b' }] }, /string from\/to/);
    invalid({ nodes, edges: [{ from: 'a', to: 2 }] }, /string from\/to/);
    invalid({ nodes, edges: [{ from: 'x', to: 'b' }] }, /unknown node: x/);
    invalid({ nodes, edges: [{ from: 'a', to: 'y' }] }, /unknown node: y/);
    invalid({ nodes, edges: [{ from: 'a', to: 'a' }] }, /self-loop not allowed: a/);
  });

  it('when optional node fields have wrong types, should reject only those that are present', () => {
    // given: nodes with invalid foundation/upstreamSync/complexity/files values
    // when:  validateDag checks optional fields
    // then:  present-but-invalid fields are refused while absent fields remain valid
    const base = { id: 'a', role: 'dev' };
    invalid({ nodes: [{ ...base, foundation: 'yes' }], edges: [] }, /foundation must be boolean/);
    invalid({ nodes: [{ ...base, upstreamSync: 1 }], edges: [] }, /upstreamSync must be boolean/);
    invalid({ nodes: [{ ...base, complexity: 'huge' }], edges: [] }, /complexity must be one of/);
    invalid({ nodes: [{ ...base, files: 'src/a.ts' }], edges: [] }, /files must be an array/);
    invalid({ nodes: [{ ...base, files: [1] }], edges: [] }, /files must be an array/);
    invalid({ nodes: [{ ...base, files: [''] }], edges: [] }, /files must be an array/);
    invalid(
      { nodes: [{ ...base, requestId: '' }], edges: [] },
      /requestId must be a non-empty string/
    );
    invalid(
      { nodes: [{ ...base, requestId: 7 }], edges: [] },
      /requestId must be a non-empty string/
    );
    expect(() =>
      validateDag({
        nodes: [
          {
            ...base,
            foundation: false,
            upstreamSync: true,
            complexity: 'trivial',
            files: ['src/a.ts'],
            requestId: 'rid-a'
          }
        ],
        edges: []
      })
    ).not.toThrow();
  });

  it('when a foundation slice depends on a non-foundation slice, should reject the edge', () => {
    // given: a foundation node whose incoming edge comes from a business node
    // when:  validateDag checks foundation dependencies
    // then:  the dependency direction is refused
    invalid(
      {
        nodes: [
          { id: 'foundation', role: 'dev', foundation: true },
          { id: 'business', role: 'dev' }
        ],
        edges: [{ from: 'business', to: 'foundation' }]
      },
      /foundation slice foundation cannot depend on non-foundation slice business/
    );
    expect(() =>
      validateDag({
        nodes: [
          { id: 'f1', role: 'dev', foundation: true },
          { id: 'f2', role: 'dev', foundation: true },
          { id: 'b', role: 'dev' }
        ],
        edges: [
          { from: 'f1', to: 'f2' },
          { from: 'f1', to: 'b' }
        ]
      })
    ).not.toThrow();
  });
});

describe('topologicalLevels', () => {
  it('when several roots are ready, should order foundation then upstreamSync then id', () => {
    // given: a flat DAG with plain, upstreamSync, foundation and both-marked roots
    // when:  topological levels are computed
    // then:  the single level is sorted by the priority chain and id ascending
    const dag: SliceDag = {
      nodes: [
        { id: 'plain', role: 'dev' },
        { id: 'zeta', role: 'dev' },
        { id: 'alpha', role: 'dev' },
        { id: 'upstream', role: 'dev', upstreamSync: true },
        { id: 'foundation', role: 'dev', foundation: true },
        { id: 'both', role: 'dev', foundation: true, upstreamSync: true }
      ],
      edges: []
    };
    expect(topologicalLevels(dag)).toEqual([
      ['both', 'foundation', 'upstream', 'alpha', 'plain', 'zeta']
    ]);
  });

  it('when dependencies chain and fan out, should split them across levels', () => {
    // given: f -> a, a -> b, a -> c and f -> c
    // when:  topological levels are computed
    // then:  each wave follows indegree zero and sorts siblings
    const dag: SliceDag = {
      nodes: [
        { id: 'f', role: 'dev' },
        { id: 'a', role: 'dev' },
        { id: 'b', role: 'dev' },
        { id: 'c', role: 'dev' }
      ],
      edges: [
        { from: 'f', to: 'a' },
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
        { from: 'f', to: 'c' }
      ]
    };
    expect(topologicalLevels(dag)).toEqual([['f'], ['a'], ['b', 'c']]);
  });

  it('when the graph has a cycle, should throw SliceDagCycleError with remaining nodes', () => {
    // given: two nodes that depend on each other
    // when:  topological levels are computed
    // then:  the cycle error names both unconsumed nodes
    const dag: SliceDag = {
      nodes: [
        { id: 'a', role: 'dev' },
        { id: 'b', role: 'dev' }
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' }
      ]
    };
    let caught: unknown;
    try {
      topologicalLevels(dag);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SliceDagCycleError);
    expect((caught as SliceDagCycleError).cyclePath).toEqual(['a', 'b']);
    expect((caught as Error).message).toContain('a -> b');
  });

  it('when the DAG is invalid, should reject before computing levels', () => {
    // given: a self-looping DAG
    // when:  topological levels are computed
    // then:  validation fails first
    expect(() =>
      topologicalLevels({
        nodes: [{ id: 'a', role: 'dev' }],
        edges: [{ from: 'a', to: 'a' }]
      })
    ).toThrow(InvalidSliceDagError);
  });
});

describe('sliceReadyToRun', () => {
  it('when predecessors are incomplete, should return only nodes whose predecessors are all done', () => {
    // given: a -> b -> c, plus a direct a -> c edge
    // when:  readiness is evaluated for progressively completed sets
    // then:  the ready set follows predecessor completion
    const dag: SliceDag = {
      nodes: [
        { id: 'a', role: 'dev' },
        { id: 'b', role: 'dev' },
        { id: 'c', role: 'dev' }
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'c' }
      ]
    };
    expect(sliceReadyToRun(dag, new Set())).toEqual(['a']);
    expect(sliceReadyToRun(dag, new Set(['a']))).toEqual(['b']);
    expect(sliceReadyToRun(dag, new Set(['a', 'b']))).toEqual(['c']);
    expect(sliceReadyToRun(dag, new Set(['a', 'b', 'c']))).toEqual([]);
  });

  it('when multiple roots are ready, should return them sorted', () => {
    // given: two independent nodes declared out of order
    // when:  readiness runs with nothing completed
    // then:  the result is sorted ascending
    const dag: SliceDag = {
      nodes: [
        { id: 'z', role: 'dev' },
        { id: 'a', role: 'dev' }
      ],
      edges: []
    };
    expect(sliceReadyToRun(dag, new Set())).toEqual(['a', 'z']);
  });

  it('when the DAG is invalid, should reject before returning readiness', () => {
    // given: an empty node list
    // when:  readiness is computed
    // then:  validation throws
    expect(() => sliceReadyToRun({ nodes: [], edges: [] }, new Set())).toThrow(
      InvalidSliceDagError
    );
  });
});

describe('serializeDag and hashDag', () => {
  it('when nodes and edges are unordered, should sort them and keep only present optional fields', () => {
    // given: unordered nodes with a fully populated node and edges with duplicate/same sources
    // when:  the DAG is serialized
    // then:  JSON is deterministic and absent optional keys are omitted
    const dag: SliceDag = {
      nodes: [
        {
          id: 'b',
          role: 'rb',
          label: 'B',
          prompt: 'pb',
          foundation: true,
          upstreamSync: true,
          complexity: 'complex',
          files: ['f2', 'f1'],
          requestId: 'rid-b'
        },
        { id: 'a', role: 'ra' },
        { id: 'c', role: 'rc' }
      ],
      edges: [
        { from: 'b', to: 'a' },
        { from: 'a', to: 'c' },
        { from: 'b', to: 'c' },
        { from: 'b', to: 'c' }
      ]
    };
    const parsed = JSON.parse(serializeDag(dag)) as {
      nodes: Array<Record<string, unknown>>;
      edges: Array<{ from: string; to: string }>;
    };
    expect(parsed.nodes.map((n) => n['id'])).toEqual(['a', 'b', 'c']);
    expect(parsed.nodes[0]).toEqual({ id: 'a', role: 'ra' });
    expect(parsed.nodes[1]).toEqual({
      id: 'b',
      role: 'rb',
      label: 'B',
      prompt: 'pb',
      foundation: true,
      upstreamSync: true,
      complexity: 'complex',
      files: ['f2', 'f1'],
      requestId: 'rid-b'
    });
    expect(parsed.edges).toEqual([
      { from: 'a', to: 'c' },
      { from: 'b', to: 'a' },
      { from: 'b', to: 'c' },
      { from: 'b', to: 'c' }
    ]);
  });

  it('when the same logical DAG is declared in a different order, should produce the same hash', () => {
    // given: two declarations with reordered nodes and edges
    // when:  serializeDag and hashDag are computed
    // then:  the hash is stable and equals sha256 of the serialized string
    const first: SliceDag = {
      nodes: [
        { id: 'a', role: 'dev' },
        { id: 'b', role: 'dev' }
      ],
      edges: [{ from: 'a', to: 'b' }]
    };
    const second: SliceDag = {
      nodes: [
        { id: 'b', role: 'dev' },
        { id: 'a', role: 'dev' }
      ],
      edges: [{ from: 'a', to: 'b' }]
    };
    expect(serializeDag(first)).toBe(serializeDag(second));
    const expected = createHash('sha256').update(serializeDag(first)).digest('hex');
    expect(hashDag(first)).toBe(expected);
    expect(hashDag(first)).toHaveLength(64);
    const changed: SliceDag = {
      nodes: [
        { id: 'a', role: 'dev', label: 'changed' },
        { id: 'b', role: 'dev' }
      ],
      edges: [{ from: 'a', to: 'b' }]
    };
    expect(hashDag(changed)).not.toBe(hashDag(first));
  });
});
