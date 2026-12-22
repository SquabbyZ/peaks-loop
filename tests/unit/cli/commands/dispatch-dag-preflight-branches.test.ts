// tests/unit/cli/commands/dispatch-dag-preflight-branches.test.ts
//
// Branch coverage for the `--from-dag` preflight helpers: id resolution
// precedence, the lazy runtime loader, DAG read/validate failures, graph-node
// mapping candidates, topological-level failure, file overlap detection and the
// fast-lane file guards.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({ sessionId: null as string | null }));

vi.mock('../../../../src/services/skills/skill-presence-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-presence-service.js')
    >();
  return {
    ...actual,
    getCurrentSessionId: (): string | null => control.sessionId
  };
});

import {
  assertFastLaneFiles,
  assertGraphNodesMapped,
  findFileOverlaps,
  loadDagRuntime,
  readDagOrFail,
  resolveDagIds,
  topologicalLevelsOrFail,
  type DagRuntime,
  type DagScope
} from '../../../../src/cli/commands/dispatch-dag-preflight.js';
import type { SliceDag } from '../../../../src/services/dispatch/slice-dag.js';

declareDimensions('tests/unit/cli/commands/dispatch-dag-preflight-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

let root: string;
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.sessionId = null;
  root = mkdtempSync(join(tmpdir(), 'peaks-dag-preflight-'));
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.sessionId = null;
  rmSync(root, { recursive: true, force: true });
});

function scopeOf(asJson = true): { scope: DagScope; captured: CapturedIo } {
  const { io, captured } = makeCapturedIo();
  return { scope: { role: 'rd', asJson, io }, captured };
}

function dagOf(nodes: readonly unknown[], edges: readonly unknown[] = []): SliceDag {
  return { nodes, edges } as unknown as SliceDag;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) resolveDagIds precedence', () => {
  it('when no ids are supplied, should fall back to cwd, sentinels and a fresh UUID', () => {
    // given: no options, no PEAKS_SESSION_ID and no bound session
    // when: resolveDagIds runs
    // then: cwd fills the project root, sentinels fill the ids and batchId is a UUID
    withEnv('PEAKS_SESSION_ID', undefined);
    control.sessionId = null;
    const ids = resolveDagIds({});
    expect(ids.projectRoot).toBe(process.cwd());
    expect(ids.sid).toBe('unknown-sid');
    expect(ids.rid).toBe('unknown-rid');
    expect(ids.batchId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('when options, env and a bound session are supplied, should honor their precedence', () => {
    // given: explicit options, then PEAKS_SESSION_ID, then a bound session id
    // when: resolveDagIds runs for each source
    // then: explicit wins, env outranks the binding and the binding outranks the sentinel
    const explicit = resolveDagIds({
      project: '/project-root',
      sessionId: 's-opt',
      requestId: 'r-opt',
      batchId: 'b-opt'
    });
    expect(explicit).toEqual({
      projectRoot: '/project-root',
      sid: 's-opt',
      rid: 'r-opt',
      batchId: 'b-opt'
    });
    withEnv('PEAKS_SESSION_ID', 'env-sid');
    control.sessionId = 'bound-sid';
    expect(resolveDagIds({ project: '/q' }).sid).toBe('env-sid');
    withEnv('PEAKS_SESSION_ID', undefined);
    expect(resolveDagIds({ project: '/q' }).sid).toBe('bound-sid');
  });
});

describe('(integration) lazy runtime and DAG reading', () => {
  it('when the runtime loads and the DAG is valid, should return the parsed DAG silently', async () => {
    // given: a valid DAG file and the lazily loaded runtime
    // when: loadDagRuntime and readDagOrFail run
    // then: every runtime function is a function and the parsed DAG comes back
    const runtime = await loadDagRuntime();
    for (const value of [
      runtime.readFileSync,
      runtime.validateDag,
      runtime.topologicalLevels,
      runtime.isSliceComplexity,
      runtime.runLayeredDag,
      runtime.listContracts,
      runtime.hashContract
    ]) {
      expect(typeof value).toBe('function');
    }
    const file = join(root, 'valid.json');
    writeFileSync(
      file,
      JSON.stringify({ nodes: [{ id: 'a', role: 'rd', files: ['src/a.ts'] }], edges: [] }),
      'utf8'
    );
    const { scope, captured } = scopeOf();
    const dag = readDagOrFail(runtime, file, scope);
    expect(dag?.nodes[0]?.id).toBe('a');
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when the DAG file is missing, malformed or invalid, should emit INVALID_DAG in JSON and text', async () => {
    // given: a missing path, malformed JSON and an empty DAG
    // when: readDagOrFail reads each with the real runtime
    // then: each refusal names INVALID_DAG and exits 1, and text mode prints to stderr
    const runtime = await loadDagRuntime();
    const malformed = join(root, 'malformed.json');
    writeFileSync(malformed, '{ not json', 'utf8');
    const invalid = join(root, 'invalid.json');
    writeFileSync(invalid, JSON.stringify({ nodes: [], edges: [] }), 'utf8');
    const cases = [join(root, 'absent.json'), malformed, invalid];
    for (const file of cases) {
      process.exitCode = 0;
      const { scope, captured } = scopeOf();
      expect(readDagOrFail(runtime, file, scope)).toBeNull();
      const envelope = envelopeOf(captured);
      expect(envelope.code).toBe('INVALID_DAG');
      expect(String(envelope.message)).toContain('failed to read or validate DAG from');
      expect(envelope.nextActions).toHaveLength(1);
      expect(process.exitCode).toBe(1);
    }
    process.exitCode = 0;
    const { scope: textScope, captured: textCaptured } = scopeOf(false);
    expect(readDagOrFail(runtime, cases[0] as string, textScope)).toBeNull();
    expect(textCaptured.stdout).toEqual([]);
    expect(textCaptured.stderrText()).toContain('INVALID_DAG:');
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) graph-node mapping and topological levels', () => {
  it('when graphNode annotations vary, should accept valid fallbacks and refuse empty candidates', () => {
    // given: nodes with a graphNode string, fallback id, non-string or empty graphNode, and bad ids
    // when: assertGraphNodesMapped runs for each
    // then: valid candidates pass and invalid ones emit PEAKS_GRAPH_NODE_REQUIRED
    const { scope, captured } = scopeOf();
    for (const node of [
      { id: 'a', role: 'rd', graphNode: 'gn-1' },
      { id: 'b', role: 'rd' },
      { id: 'c', role: 'rd', graphNode: 42 },
      { id: 'd', role: 'rd', graphNode: '' }
    ]) {
      expect(assertGraphNodesMapped(dagOf([node]), scope)).toBe(true);
    }
    expect(captured.text()).toBe('');
    const empty = scopeOf();
    expect(assertGraphNodesMapped(dagOf([{ id: '', role: 'rd' }]), empty.scope)).toBeNull();
    const emptyEnvelope = envelopeOf(empty.captured);
    expect(emptyEnvelope.code).toBe('PEAKS_GRAPH_NODE_REQUIRED');
    expect(String(emptyEnvelope.message)).toContain('DAG node  has no graph-node mapping');
    expect(emptyEnvelope.data).toMatchObject({ dagNodeId: '', role: 'rd' });
    expect(emptyEnvelope.nextActions).toHaveLength(1);
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const numeric = scopeOf();
    expect(assertGraphNodesMapped(dagOf([{ id: 123, role: 'rd' }]), numeric.scope)).toBeNull();
    expect(String(envelopeOf(numeric.captured).message)).toContain('DAG node 123');
    expect(process.exitCode).toBe(1);
  });

  it('when topologicalLevels succeeds or throws, should return levels or emit INVALID_DAG', async () => {
    // given: a valid DAG, then a runtime whose topologicalLevels throws
    // when: topologicalLevelsOrFail runs for each
    // then: the first returns levels and the second emits INVALID_DAG with two actions
    const runtime = await loadDagRuntime();
    const dag = dagOf(
      [
        { id: 'a', role: 'rd' },
        { id: 'b', role: 'qa' }
      ],
      [{ from: 'a', to: 'b' }]
    );
    const { scope, captured } = scopeOf();
    expect(topologicalLevelsOrFail(runtime, dag, 'dag.json', scope)).toEqual([['a'], ['b']]);
    expect(captured.text()).toBe('');
    const failing: DagRuntime = {
      ...runtime,
      topologicalLevels: (): never => {
        throw new Error('cycle boom');
      }
    };
    const failScope = scopeOf();
    expect(topologicalLevelsOrFail(failing, dag, 'dag.json', failScope.scope)).toBeNull();
    const envelope = envelopeOf(failScope.captured);
    expect(envelope.code).toBe('INVALID_DAG');
    expect(envelope.message).toBe('topologicalLevels failed for dag.json: cycle boom');
    expect(envelope.nextActions).toHaveLength(2);
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) file overlap and fast-lane guards', () => {
  it('when nodes share, duplicate or omit files, should report only cross-node overlaps sorted', () => {
    // given: a node repeating files and containing empty/non-string entries, plus shared files
    // when: findFileOverlaps runs
    // then: only cross-node overlaps are returned, sorted by file with owning node ids
    const dag = dagOf([
      { id: 'A', role: 'rd', files: ['z.ts', 'a.ts', 'm.ts', 'a.ts', '', 42, 'unique.ts'] },
      { id: 'B', role: 'rd', files: ['m.ts', 'a.ts'] },
      { id: 'C', role: 'rd' },
      { id: 'D', role: 'rd', files: ['z.ts'] }
    ]);
    expect(findFileOverlaps(dag)).toEqual([
      { file: 'a.ts', nodeIds: ['A', 'B'] },
      { file: 'm.ts', nodeIds: ['A', 'B'] },
      { file: 'z.ts', nodeIds: ['A', 'D'] }
    ]);
    expect(
      findFileOverlaps(
        dagOf([
          { id: 'X', role: 'rd' },
          { id: 'Y', role: 'rd', files: ['only.ts'] }
        ])
      )
    ).toEqual([]);
  });

  it('when a fast-lane node lacks a non-empty files array, should refuse naming every node', () => {
    // given: nodes with an empty files array, no files property and a non-array files value
    // when: assertFastLaneFiles runs
    // then: FAST_LANE_FILES_REQUIRED names all three nodes and exits 1
    const { scope, captured } = scopeOf();
    const result = assertFastLaneFiles(
      dagOf([
        { id: 'A', role: 'rd', files: [] },
        { id: 'B', role: 'rd' },
        { id: 'C', role: 'rd', files: 'src/c.ts' }
      ]),
      scope
    );
    expect(result).toBeNull();
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('FAST_LANE_FILES_REQUIRED');
    expect(String(envelope.message)).toContain('missing: A, B, C');
    expect(envelope.data).toMatchObject({ nodes: ['A', 'B', 'C'] });
    expect(process.exitCode).toBe(1);
  });

  it('when two fast-lane nodes share files, should refuse with the sorted overlap detail', () => {
    // given: three nodes sharing two files across pairs
    // when: assertFastLaneFiles runs
    // then: FAST_LANE_FILES_OVERLAP lists each shared file with its owning nodes
    const { scope, captured } = scopeOf();
    const result = assertFastLaneFiles(
      dagOf([
        { id: 'A', role: 'rd', files: ['b.ts', 'a.ts'] },
        { id: 'B', role: 'rd', files: ['a.ts', 'c.ts'] },
        { id: 'C', role: 'rd', files: ['b.ts'] }
      ]),
      scope
    );
    expect(result).toBeNull();
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('FAST_LANE_FILES_OVERLAP');
    expect(String(envelope.message)).toContain('a.ts (A, B); b.ts (A, C)');
    expect(envelope.nextActions).toHaveLength(1);
    expect(process.exitCode).toBe(1);
  });

  it('when every fast-lane node has disjoint files, should return true silently', () => {
    // given: two nodes with disjoint one-file arrays
    // when: assertFastLaneFiles runs
    // then: the DAG is allowed and nothing is printed
    const { scope, captured } = scopeOf();
    const result = assertFastLaneFiles(
      dagOf([
        { id: 'A', role: 'rd', files: ['src/a.ts'] },
        { id: 'B', role: 'rd', files: ['src/b.ts'] }
      ]),
      scope
    );
    expect(result).toBe(true);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });
});
