// tests/unit/services/slice/slice-decompose-tarjan.test.ts
//
// Behaviour and rendering coverage for the Tarjan SCC analysis used by the
// slice-decompose pipeline: acyclic graphs, cycles and self-loops, unknown and
// duplicate nodes/edges, cross-SCC condensation edges and empty graphs.
//
// Dimensions covered: behavior, render.
// Dimensions omitted:
//   - integration: a pure in-memory graph algorithm with no filesystem,
//     subprocess, network or env boundary.
//   - a11y: the function returns a structured SccAnalysis with no
//     user-facing message or exit-code surface.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { findSCCs } from '../../../../src/services/slice/slice-decompose-tarjan.js';
import type { DependencyEdge } from '../../../../src/services/slice/slice-decompose-types.js';

declareDimensions(
  'tests/unit/services/slice/slice-decompose-tarjan.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory graph algorithm with no filesystem, network or env boundary'
    },
    {
      dim: 'a11y',
      reason: 'returns structured SccAnalysis data with no user-facing message surface'
    }
  ]
);

function edge(from: string, to: string): DependencyEdge {
  return {
    from,
    to,
    kind: 'imports',
    weight: 10,
    evidence: `${from} -> ${to}`,
    isSemantic: false,
    confidence: 'structural'
  };
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

describe('(behavior) acyclic and empty graphs', () => {
  it('when the graph is acyclic, should report every node as a trivial SCC and count each edge', () => {
    // given: a chain a -> b -> c
    // when: findSCCs analyses it
    // then: all three nodes are trivial SCCs and both edges cross SCCs
    const result = findSCCs(['a', 'b', 'c'], [edge('a', 'b'), edge('b', 'c')]);

    expect(result.sccCount).toBe(3);
    expect(sorted(result.trivialSCCs)).toEqual(['a', 'b', 'c']);
    expect(result.nonTrivialSCCs).toEqual([]);
    expect(result.condensationEdges).toBe(2);
  });

  it('when there are no nodes or edges, should report an empty analysis', () => {
    // given: an empty graph
    // when: findSCCs analyses it
    // then: every count is zero and both SCC lists are empty
    expect(findSCCs([], [])).toEqual({
      sccCount: 0,
      trivialSCCs: [],
      nonTrivialSCCs: [],
      condensationEdges: 0
    });
  });
});

describe('(behavior) cycles and condensation edges', () => {
  it('when two cycles are linked by one edge, should group cyclic nodes and count only the boundary edge', () => {
    // given: cycle {a,b}, cycle {c,d}, a self-loop on a and one bridging edge b -> c
    // when: findSCCs analyses the graph
    // then: two SCCs result with all cyclic nodes non-trivial and one condensation edge
    const nodes = ['a', 'b', 'c', 'd'];
    const result = findSCCs(nodes, [
      edge('a', 'b'),
      edge('b', 'a'),
      edge('a', 'a'),
      edge('b', 'c'),
      edge('c', 'd'),
      edge('d', 'c')
    ]);

    expect(result.sccCount).toBe(2);
    expect(result.trivialSCCs).toEqual([]);
    expect(sorted(result.nonTrivialSCCs)).toEqual(['a', 'b', 'c', 'd']);
    expect(result.condensationEdges).toBe(1);
  });

  it('when a node only has a self-loop, should remain a trivial SCC with no condensation edge', () => {
    // given: two isolated nodes each with a self-loop
    // when: findSCCs analyses the graph
    // then: both are trivial SCCs and no edge crosses SCC boundaries
    const result = findSCCs(['x', 'y'], [edge('x', 'x'), edge('y', 'y')]);

    expect(result.sccCount).toBe(2);
    expect(sorted(result.trivialSCCs)).toEqual(['x', 'y']);
    expect(result.nonTrivialSCCs).toEqual([]);
    expect(result.condensationEdges).toBe(0);
  });

  it('when an edge points to an already-finalised node, should keep separate SCCs and count the edge', () => {
    // given: edges a -> b and c -> a with no back path
    // when: findSCCs analyses the graph
    // then: all nodes remain trivial and both edges count as condensation edges
    const result = findSCCs(['a', 'b', 'c'], [edge('a', 'b'), edge('c', 'a')]);

    expect(result.sccCount).toBe(3);
    expect(sorted(result.trivialSCCs)).toEqual(['a', 'b', 'c']);
    expect(result.nonTrivialSCCs).toEqual([]);
    expect(result.condensationEdges).toBe(2);
  });
});

describe('(behavior) malformed graph inputs', () => {
  it('when nodes repeat and edges reference unknown nodes or duplicate targets, should ignore duplicates', () => {
    // given: duplicate node id, a duplicate edge, an edge to an unknown target and an unknown source
    // when: findSCCs analyses the graph
    // then: only the two real nodes form trivial SCCs and all raw edges count as condensation edges
    const result = findSCCs(
      ['a', 'a'],
      [edge('a', 'ghost'), edge('a', 'ghost'), edge('unknown', 'a')]
    );

    expect(result.sccCount).toBe(2);
    expect(sorted(result.trivialSCCs)).toEqual(['a', 'ghost']);
    expect(result.nonTrivialSCCs).toEqual([]);
    expect(result.condensationEdges).toBe(3);
  });
});
