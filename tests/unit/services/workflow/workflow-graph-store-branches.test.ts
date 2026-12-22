// tests/unit/services/workflow/workflow-graph-store-branches.test.ts
//
// Branch coverage for the graph store: absolute vs tuple path resolution,
// missing/unreadable/malformed files, workflowId matching (matching, foreign,
// absent, non-object payload), atomic writes with both lock outcomes, stale
// lock recovery, holder default/custom, and validateGraphRef.
//
// Dimensions covered:
//   - behavior:    path resolution, validation, lock and holder decisions
//   - integration: real graph files and locks under a temp project root
//   - a11y:        stable PEAKS_* error codes and messages
// Omitted:
//   - render: the store returns records/paths and never formats output

import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  graphPathFor,
  PEAKS_GRAPH_CORRUPTED,
  PEAKS_GRAPH_NOT_FOUND,
  PEAKS_GRAPH_REF_BROKEN,
  readGraph,
  validateGraphRef,
  writeGraph
} from '../../../../src/services/workflow/workflow-graph-store.js';
import type { WorkflowGraph } from '../../../../src/services/workflow/workflow-graph-types.js';

const PEAKS_GRAPH_LOCK_HELD = 'PEAKS_GRAPH_LOCK_HELD';

declareDimensions(
  'tests/unit/services/workflow/workflow-graph-store-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the store returns typed records and paths, never formatted output' }]
);

const SESSION_ID = 'sid-graph-branches';
const WORKFLOW_ID = 'wf-graph-branches';
const GRAPH_REF = `graphs/${WORKFLOW_ID}.json`;

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-graph-store-branches-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function graph(overrides: Partial<WorkflowGraph> = {}): WorkflowGraph {
  return {
    workflowId: WORKFLOW_ID,
    rootSkill: 'peaks-code',
    nodes: [
      {
        id: 'terminal',
        kind: 'terminal',
        label: 'workflow complete',
        status: 'prepared',
        dependsOn: [],
        ackStatus: 'not-required'
      }
    ],
    edges: [],
    schemaVersion: 1,
    ...overrides
  };
}

function codeOf(fn: () => unknown): {
  code: string | undefined;
  message: string;
  legacyFallback: boolean | undefined;
} {
  try {
    fn();
  } catch (error) {
    const err = error as Error & { code?: string; legacyFallback?: boolean };
    return { code: err.code, message: err.message, legacyFallback: err.legacyFallback };
  }
  throw new Error('expected the call to throw');
}

function writeCustomGraphFile(object: unknown, name = 'custom.json'): string {
  const path = join(root, 'graphs', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof object === 'string' ? object : JSON.stringify(object), 'utf8');
  return path;
}

describe('Scenario: behavior — reading and workflowId matching', () => {
  it('when the graph file is absent, should report PEAKS_GRAPH_NOT_FOUND', () => {
    // given: a graph path that no file occupies
    // when: the graph is read
    // then: the not-found code is surfaced
    const missing = join(root, 'graphs', 'missing.json');
    const error = codeOf(() => readGraph({ graphPath: missing }));
    expect(error.code).toBe(PEAKS_GRAPH_NOT_FOUND);
    expect(error.message).toContain(`graph not found: ${missing}`);
  });

  it('when the graph path is a directory, should report the read failure as corrupted', () => {
    // given: a directory where the graph file is expected
    // when: the graph is read
    // then: the read error is wrapped as PEAKS_GRAPH_CORRUPTED
    const path = join(root, 'graphs', 'dir.json');
    mkdirSync(path, { recursive: true });
    const error = codeOf(() => readGraph({ graphPath: path }));
    expect(error.code).toBe(PEAKS_GRAPH_CORRUPTED);
    expect(error.message).toMatch(/graph read failed: /);
  });

  it('when the graph JSON is malformed, should report corrupted with legacyFallback false', () => {
    // given: a file holding malformed JSON
    // when: the graph is read
    // then: the malformed body escapes as a canonical corruption
    const path = writeCustomGraphFile('{broken-json');
    const error = codeOf(() => readGraph({ graphPath: path }));
    expect(error.code).toBe(PEAKS_GRAPH_CORRUPTED);
    expect(error.message).toMatch(/graph JSON malformed: /);
    expect(error.legacyFallback).toBe(false);
  });

  it('when the workflowId matches, is empty, or is absent, should accept the graph', () => {
    // given: a valid graph file read under each workflowId option
    // when: read with matching, empty, and omitted workflow ids
    // then: all three return the parsed graph
    const path = writeCustomGraphFile(graph());
    const matching = readGraph({ graphPath: path, workflowId: WORKFLOW_ID });
    const empty = readGraph({ graphPath: path, workflowId: '' });
    const omitted = readGraph({ graphPath: path });
    expect(matching).toEqual(graph());
    expect(empty).toEqual(graph());
    expect(omitted).toEqual(graph());
  });

  it('when the workflowId belongs to another workflow, should report ref broken', () => {
    // given: a graph file for WORKFLOW_ID read as if under another workflow
    // when: the graph is read with a foreign workflowId
    // then: the mismatch is refused without claiming legacy fallback
    const path = writeCustomGraphFile(graph());
    const error = codeOf(() => readGraph({ graphPath: path, workflowId: 'other-wf' }));
    expect(error.code).toBe(PEAKS_GRAPH_REF_BROKEN);
    expect(error.message).toContain(`foreign workflow: ${WORKFLOW_ID} vs other-wf`);
    expect(error.legacyFallback).toBe(false);
  });

  it('when the parsed JSON is not an object with a string workflowId, should skip matching and fail shape', () => {
    // given: primitive, null, and object-without-workflowId JSON files
    // when: each is read with a requested workflowId
    // then: matching is skipped and validation reports the shape failure
    const cases: ReadonlyArray<readonly [unknown, RegExp]> = [
      ['"text"', /graph is not an object/],
      ['null', /graph is not an object/],
      ['{}', /workflowId missing or invalid/],
      [{ workflowId: 7 }, /workflowId missing or invalid/]
    ];
    for (const [payload, message] of cases) {
      const path = writeCustomGraphFile(payload);
      const error = codeOf(() => readGraph({ graphPath: path, workflowId: WORKFLOW_ID }));
      expect(error.code).toBe(PEAKS_GRAPH_CORRUPTED);
      expect(error.message).toMatch(message);
    }
  });

  it('when the input is a tuple rather than a graphPath, should resolve and read the file', () => {
    // given: a graph written through the tuple input
    // when: read through the tuple and through an empty graphPath fallback
    // then: both resolve the same on-disk graph
    const written = writeGraph({
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID,
      graph: graph()
    });
    const tupleRead = readGraph({
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID
    });
    const emptyPathRead = readGraph({
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID,
      graphPath: ''
    });
    expect(written.path).toBe(
      graphPathFor({
        projectRoot: root,
        sessionId: SESSION_ID,
        graphRef: GRAPH_REF,
        workflowId: WORKFLOW_ID
      })
    );
    expect(tupleRead).toEqual(graph());
    expect(emptyPathRead).toEqual(graph());
  });

  it('when all tuple fields are omitted, should fall back to empty strings and refuse the ref', () => {
    // given: no path and no tuple fields
    // when: readGraph resolves the default tuple
    // then: the empty graphRef is rejected as unsafe
    const error = codeOf(() => readGraph({}));
    expect(error.code).toBe(PEAKS_GRAPH_REF_BROKEN);
    expect(error.message).toContain('graphRef is not safe');
  });
});

describe('Scenario: behavior — writing, locks, and ref validation', () => {
  it('when writing twice with default then custom holders, should persist atomically', () => {
    // given: one graph write with the default holder and a second with a custom holder
    // when: the written file and lock are inspected
    // then: both writes target the same path, the file parses, and the lock is released
    const base = {
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID
    };
    const first = writeGraph({ ...base, graph: graph() });
    const second = writeGraph({ ...base, graph: graph(), holder: 'tester' });
    expect(first.path).toBe(second.path);
    expect(existsSync(`${first.path}.lock`)).toBe(false);
    expect(readGraph({ graphPath: first.path })).toEqual(graph());
  });

  it('when a fresh lock is held, should refuse the write with PEAKS_GRAPH_LOCK_HELD', () => {
    // given: a lock file created now for the graph target
    // when: the store tries to write
    // then: the held lock is reported and the graph file is not written
    const base = {
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID
    };
    const path = graphPathFor(base);
    mkdirSync(dirname(path), { recursive: true });
    const lockPath = `${path}.lock`;
    writeFileSync(lockPath, 'other-holder', 'utf8');
    const error = codeOf(() => writeGraph({ ...base, graph: graph() }));
    expect(error.code).toBe(PEAKS_GRAPH_LOCK_HELD);
    expect(error.message).toBe(`graph lock held: ${lockPath}`);
    expect(existsSync(path)).toBe(false);
  });

  it('when a stale lock is present, should remove it and complete the write', () => {
    // given: a lock file whose mtime is older than the 30s TTL
    // when: the store writes the graph
    // then: the stale lock is replaced, the write succeeds, and the lock is released
    const base = {
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID
    };
    const path = graphPathFor(base);
    mkdirSync(dirname(path), { recursive: true });
    const lockPath = `${path}.lock`;
    writeFileSync(lockPath, 'stale-holder', 'utf8');
    const past = new Date(Date.now() - 60_000);
    utimesSync(lockPath, past, past);
    const written = writeGraph({ ...base, graph: graph() });
    expect(written.path).toBe(path);
    expect(existsSync(lockPath)).toBe(false);
    expect(readGraph({ graphPath: path })).toEqual(graph());
  });

  it('when a stale lock path is a directory, should fail rather than silently replace it', () => {
    // given: a directory occupying the stale lock path
    // when: the write tries to remove and replace the lock
    // then: the unlink failure is swallowed but the write cannot proceed and throws
    const base = {
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID
    };
    const path = graphPathFor(base);
    mkdirSync(dirname(path), { recursive: true });
    const lockPath = `${path}.lock`;
    mkdirSync(lockPath);
    const past = new Date(Date.now() - 60_000);
    utimesSync(lockPath, past, past);
    expect(() => writeGraph({ ...base, graph: graph() })).toThrow();
  });

  it('when the graph shape is invalid, should refuse before creating a lock or file', () => {
    // given: a graph whose workflowId is invalid
    // when: writeGraph validates the graph
    // then: the shape failure is reported and no file or lock exists
    const base = {
      projectRoot: root,
      sessionId: SESSION_ID,
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID
    };
    const path = graphPathFor(base);
    const error = codeOf(() => writeGraph({ ...base, graph: graph({ workflowId: 'bad id!' }) }));
    expect(error.code).toBe(PEAKS_GRAPH_CORRUPTED);
    expect(existsSync(path)).toBe(false);
    expect(existsSync(`${path}.lock`)).toBe(false);
  });

  it('when validateGraphRef receives a valid ref, should return only the resolved path', () => {
    // given: a valid graphRef and identifiers
    // when: validateGraphRef runs without touching the filesystem
    // then: the computed path matches graphPathFor
    const result = validateGraphRef({
      graphRef: GRAPH_REF,
      workflowId: WORKFLOW_ID,
      projectRoot: root,
      sessionId: SESSION_ID
    });
    expect(result).toEqual({
      path: graphPathFor({
        projectRoot: root,
        sessionId: SESSION_ID,
        graphRef: GRAPH_REF,
        workflowId: WORKFLOW_ID
      })
    });
  });

  it('when validateGraphRef receives a bad workflowId or sessionId, should refuse it', () => {
    // given: an invalid workflow id and an invalid session id
    // when: both invalid inputs are validated
    // then: each is reported as a broken graph reference
    const badWorkflow = codeOf(() =>
      validateGraphRef({
        graphRef: 'graphs/bad id!.json',
        workflowId: 'bad id!',
        projectRoot: root,
        sessionId: SESSION_ID
      })
    );
    const badSession = codeOf(() =>
      validateGraphRef({
        graphRef: GRAPH_REF,
        workflowId: WORKFLOW_ID,
        projectRoot: root,
        sessionId: '../escape'
      })
    );
    expect(badWorkflow.code).toBe(PEAKS_GRAPH_REF_BROKEN);
    expect(badWorkflow.message).toContain('workflowId is not safe');
    expect(badSession.code).toBe(PEAKS_GRAPH_REF_BROKEN);
    expect(badSession.message).toContain('invalid sessionId');
  });
});
