// tests/unit/services/slice/slice-decompose-critical-path.test.ts
//
// Behavior and rendering coverage for the critical-path finder: linear chains,
// competing branches, multiple roots, empty input, unknown edge endpoints,
// delta-LoC fallbacks and cyclic graphs (the backtrack must terminate).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { findCriticalPath } from '../../../../src/services/slice/slice-decompose-critical-path.js';
import type {
  DependencyEdge,
  WorkUnit
} from '../../../../src/services/slice/slice-decompose-types.js';

declareDimensions(
  'tests/unit/services/slice/slice-decompose-critical-path.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory graph algorithm with no filesystem, network or env boundary'
    },
    {
      dim: 'a11y',
      reason: 'returns structured CriticalPathResult data with no user-facing message surface'
    }
  ]
);

function wu(id: string, loc: number, deltaLoc?: number): WorkUnit {
  return {
    id,
    label: id,
    files: [`${id}.ts`],
    loc,
    testsAdded: 0,
    ...(deltaLoc !== undefined ? { deltaLoc } : {}),
    filePath: `${id}.ts`,
    candidates: []
  };
}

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

describe('(behavior) critical path over acyclic graphs', () => {
  it('when a linear chain is given, should sum LoC and delta-LoC along the full chain', () => {
    // given: a -> b -> c where only a and c declare a delta-LoC and b falls back to LoC
    // when: the critical path is found
    // then: every node and edge is on the path with the summed metrics
    const result = findCriticalPath(
      [wu('a', 10, 2), wu('b', 20), wu('c', 30, 5)],
      [edge('a', 'b'), edge('b', 'c')]
    );

    expect(result.nodes).toEqual(['a', 'b', 'c']);
    expect(result.edges).toEqual(['a -> b', 'b -> c']);
    expect(result.totalLoc).toBe(60);
    expect(result.totalDeltaLoc).toBe(27);
    expect(result.rationale).toContain('3 work units, 60 LoC summed');
  });

  it('when two branches compete, should pick the longer path and ignore the shorter relaxation', () => {
    // given: a -> b -> d (heavy b) and a -> c -> d (light c)
    // when: the critical path is found
    // then: the path through b wins and d is summed once
    const result = findCriticalPath(
      [wu('a', 1), wu('b', 10), wu('c', 2), wu('d', 1)],
      [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')]
    );

    expect(result.nodes).toEqual(['a', 'b', 'd']);
    expect(result.edges).toEqual(['a -> b', 'b -> d']);
    expect(result.totalLoc).toBe(12);
    expect(result.totalDeltaLoc).toBe(12);
  });

  it('when there are several roots, should choose the heaviest component', () => {
    // given: two isolated roots with different LoC
    // when: the critical path is found
    // then: the heavier single work unit is selected
    const result = findCriticalPath([wu('a', 1), wu('b', 9)], []);

    expect(result.nodes).toEqual(['b']);
    expect(result.edges).toEqual([]);
    expect(result.totalLoc).toBe(9);
  });

  it('when a work unit declares deltaLoc 0, should keep zero instead of falling back to loc', () => {
    // given: a with deltaLoc 0 and b without deltaLoc
    // when: the critical path is found
    // then: a contributes zero delta-LoC and b contributes its full LoC
    const result = findCriticalPath([wu('a', 10, 0), wu('b', 20)], [edge('a', 'b')]);

    expect(result.nodes).toEqual(['a', 'b']);
    expect(result.totalLoc).toBe(30);
    expect(result.totalDeltaLoc).toBe(20);
  });
});

describe('(render) empty, unknown-endpoint and cyclic inputs', () => {
  it('when the graph is empty, should return an empty path summary', () => {
    // given: no work units and no edges
    // when: the critical path is found
    // then: every metric is zero and no edges are reported
    const result = findCriticalPath([], []);

    expect(result.edges).toEqual([]);
    expect(result.totalLoc).toBe(0);
    expect(result.totalDeltaLoc).toBe(0);
    expect(result.rationale).toContain('0 LoC summed');
  });

  it('when an edge starts at an unknown work unit, should ignore that edge', () => {
    // given: a real node a and an edge from a node that is not in the work-unit list
    // when: the critical path is found
    // then: only a is considered and its LoC is kept
    const result = findCriticalPath([wu('a', 5)], [edge('ghost', 'a')]);

    expect(result.nodes).toEqual(['a']);
    expect(result.totalLoc).toBe(5);
    expect(result.edges).toEqual([]);
  });

  it('when an edge targets an unknown work unit, should not select the unknown node as the path end', () => {
    // given: a real node a pointing at an id absent from the work-unit list
    // when: the critical path is found
    // then: the unknown target is traversed without error and a remains the end
    const result = findCriticalPath([wu('a', 5)], [edge('a', 'ghost')]);

    expect(result.nodes).toEqual(['a']);
    expect(result.totalLoc).toBe(5);
    expect(result.edges).toEqual([]);
    expect(result.rationale).toContain('1 work units');
  });

  it('when the graph contains a cycle, should terminate and include each path node once', () => {
    // given: two work units with positive LoC forming a cycle a -> b -> a
    // when: the critical path is found
    // then: the backtrack stops at the repeat instead of looping forever
    const result = findCriticalPath([wu('a', 1), wu('b', 2)], [edge('a', 'b'), edge('b', 'a')]);

    expect(result.nodes).toHaveLength(2);
    expect([...result.nodes].sort()).toEqual(['a', 'b']);
    expect(result.edges).toHaveLength(1);
    expect(result.totalLoc).toBe(3);
    expect(result.rationale).toContain('2 work units');
  });
});
