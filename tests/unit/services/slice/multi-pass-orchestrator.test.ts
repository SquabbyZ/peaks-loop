// tests/unit/services/slice/multi-pass-orchestrator.test.ts
//
// Multi-pass slice decomposition orchestrator: service-only, file-only, both
// (default), auto (subdivide filtering) and unknown runtime granularities,
// empty-work-unit fallback, pass stitching ids/parent links, codegraph
// selection, empty cross-pass merge and LLM arbitration trace mapping (live
// success tokens and error-path null tokens). Codegraph and import-edge
// boundaries are injected fakes; merge filesystem work stays under os.tmpdir().

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  decompose,
  type Granularity
} from '../../../../src/services/slice/multi-pass-orchestrator.js';
import type {
  CodegraphQueryHit,
  CodegraphRunner,
  ImportEdge,
  ImportEdgeRunner
} from '../../../../src/services/slice/slice-decompose-types.js';
import type { LlmRunner } from '../../../../src/services/audit/audit-goal-service.js';

declareDimensions(
  'tests/unit/services/slice/multi-pass-orchestrator.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'service returns structured decomposition data, no CLI surface' }]
);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-multipass-'));
  roots.push(root);
  return root;
}

interface WuSpec {
  readonly key: string;
  readonly loc: number;
}

function prdFor(keys: readonly string[]): string {
  return ['## Acceptance Criteria', ...keys.map((key) => `- ${key}`)].join('\n');
}

function fakeRunners(
  root: string,
  specs: readonly WuSpec[],
  edges: readonly ImportEdge[] = []
): { codegraphRunner: CodegraphRunner; importEdgeRunner: ImportEdgeRunner; queries: string[] } {
  const hits: CodegraphQueryHit[] = specs.map((spec) => ({
    id: `node:${spec.key}`,
    kind: 'file',
    name: spec.key,
    filePath: join(root, 'src', `${spec.key}.ts`),
    score: 1,
    loc: spec.loc
  }));
  const queries: string[] = [];
  const codegraphRunner: CodegraphRunner = {
    query: async (text: string) => {
      queries.push(text);
      return hits;
    },
    affected: async () => ({
      changedFiles: [],
      affectedTests: [],
      totalDependentsTraversed: 0
    }),
    status: async () => ({
      indexed: true,
      nodes: hits.length,
      edges: edges.length,
      dbMB: 0.1,
      freshness: 'test-sha'
    })
  };
  const importEdgeRunner: ImportEdgeRunner = {
    importsOf: async () => edges,
    unresolvedImports: () => []
  };
  return { codegraphRunner, importEdgeRunner, queries };
}

describe('behavior — granularity pass selection', () => {
  it('when granularity is service, should emit only pass 1 slices with service metadata', async () => {
    // given: two acceptance criteria with fake codegraph hits
    // when: decompose runs with granularity service
    // then: one service pass is emitted and no merge runs
    const root = tempRoot();
    const runners = fakeRunners(root, [
      { key: 'alpha', loc: 120 },
      { key: 'beta', loc: 80 }
    ]);
    const result = await decompose('rid-1', prdFor(['alpha', 'beta']), root, {
      granularity: 'service',
      codegraphRunner: runners.codegraphRunner,
      importEdgeRunner: runners.importEdgeRunner
    });
    expect(result.schemaVersion).toBe('v2');
    expect(result.rid).toBe('rid-1');
    expect(Number.isNaN(Date.parse(result.generatedAt))).toBe(false);
    expect(result.partial).toBe(false);
    expect(result.passes).toHaveLength(1);
    expect(result.passes[0]).toMatchObject({ passNumber: 1, granularity: 'service' });
    expect(result.passes[0]?.slices.map((slice) => slice.id)).toEqual(['W1', 'W2']);
    expect(result.passes[0]?.slices.every((slice) => slice.parentSliceId === null)).toBe(true);
    expect(result.passes[0]?.slices[0]?.semanticAnchor).toBe(
      `file:${join(root, 'src', 'alpha.ts')}`
    );
    expect(result.crossPassEdges).toEqual([]);
    expect(result.llmArbitrations).toEqual([]);
    expect(result.codegraph).toMatchObject({
      nodes: 2,
      edges: 0,
      freshness: 'test-sha',
      affectedCrossFile: false
    });
  });

  it('when granularity is file, should emit a single parentless pass 2 with its codegraph', async () => {
    // given: two criteria and a file-only granularity
    // when: decompose runs
    // then: pass 2 slices keep their work-unit ids and the result codegraph is kept
    const root = tempRoot();
    const runners = fakeRunners(root, [
      { key: 'alpha', loc: 120 },
      { key: 'beta', loc: 80 }
    ]);
    const result = await decompose('rid-file', prdFor(['alpha', 'beta']), root, {
      granularity: 'file',
      codegraphRunner: runners.codegraphRunner,
      importEdgeRunner: runners.importEdgeRunner
    });
    expect(result.passes).toHaveLength(1);
    expect(result.passes[0]).toMatchObject({ passNumber: 2, granularity: 'file' });
    expect(result.passes[0]?.slices.map((slice) => slice.id)).toEqual(['W1', 'W2']);
    expect(result.passes[0]?.slices.map((slice) => slice.parentSliceId)).toEqual([null, null]);
    expect(result.passes[0]?.slices.map((slice) => slice.granularity)).toEqual(['file', 'file']);
    expect(result.codegraph.note).toContain('codegraph.affected returned 0');
    expect(result.crossPassEdges).toEqual([]);
  });

  it('when granularity is omitted, should default to both and add one file pass per parent', async () => {
    // given: two criteria and options without an explicit granularity
    // when: decompose runs
    // then: pass 1 plus one parent-scoped pass 2 per work unit are stitched together
    const root = tempRoot();
    const runners = fakeRunners(root, [
      { key: 'alpha', loc: 120 },
      { key: 'beta', loc: 80 }
    ]);
    const result = await decompose('rid-both', prdFor(['alpha', 'beta']), root, {
      codegraphRunner: runners.codegraphRunner,
      importEdgeRunner: runners.importEdgeRunner
    });
    expect(result.passes).toHaveLength(3);
    expect(result.passes.map((pass) => pass.granularity)).toEqual(['service', 'file', 'file']);
    expect(result.passes[1]?.slices.map((slice) => slice.id)).toEqual(['W1.1']);
    expect(result.passes[1]?.slices[0]?.parentSliceId).toBe('W1');
    expect(result.passes[2]?.slices.map((slice) => slice.id)).toEqual(['W2.1']);
    expect(result.passes[2]?.slices[0]?.parentSliceId).toBe('W2');
    expect(result.codegraph.freshness).toBe('test-sha');
    expect(result.crossPassEdges).toEqual([]);
    expect(result.llmArbitrations).toEqual([]);
  });

  it('when granularity is auto, should subdivide only parents whose decider is not false', async () => {
    // given: parents above threshold, in the tie-break band and under threshold
    // when: decompose runs with granularity auto
    // then: pass 2 runs for the over-threshold and tie-break parents only
    const root = tempRoot();
    const runners = fakeRunners(root, [
      { key: 'alpha', loc: 500 },
      { key: 'beta', loc: 350 },
      { key: 'gamma', loc: 100 }
    ]);
    const result = await decompose('rid-auto', prdFor(['alpha', 'beta', 'gamma']), root, {
      granularity: 'auto',
      codegraphRunner: runners.codegraphRunner,
      importEdgeRunner: runners.importEdgeRunner
    });
    expect(result.passes).toHaveLength(3);
    expect(result.passes[0]?.granularity).toBe('service');
    expect(result.passes.slice(1).map((pass) => pass.slices[0]?.parentSliceId)).toEqual([
      'W1',
      'W2'
    ]);
    expect(result.passes.slice(1).map((pass) => pass.slices[0]?.id)).toEqual(['W1.1', 'W2.1']);
  });

  it('when granularity is auto and every parent is under threshold, should emit only pass 1', async () => {
    // given: one parent whose location is below every subdivide threshold
    // when: decompose runs with granularity auto
    // then: the qualifying parent list is empty and no pass 2 is added
    const root = tempRoot();
    const runners = fakeRunners(root, [{ key: 'alpha', loc: 100 }]);
    const result = await decompose('rid-auto-none', prdFor(['alpha']), root, {
      granularity: 'auto',
      codegraphRunner: runners.codegraphRunner,
      importEdgeRunner: runners.importEdgeRunner
    });
    expect(result.passes).toHaveLength(1);
    expect(result.passes[0]?.granularity).toBe('service');
    expect(result.crossPassEdges).toEqual([]);
  });

  it('when no work units resolve, should keep the service pass and skip file passes', async () => {
    // given: a PRD with no acceptance criteria and an indexed fake codegraph
    // when: decompose runs with both granularities enabled
    // then: only an empty service pass is returned with the service codegraph
    const root = tempRoot();
    const runners = fakeRunners(root, []);
    const result = await decompose('rid-empty', 'No criteria here', root, {
      granularity: 'both',
      codegraphRunner: runners.codegraphRunner,
      importEdgeRunner: runners.importEdgeRunner
    });
    expect(result.passes).toHaveLength(1);
    expect(result.passes[0]?.granularity).toBe('service');
    expect(result.passes[0]?.slices).toEqual([]);
    expect(result.codegraph.freshness).toBe('test-sha');
    expect(result.llmArbitrations).toEqual([]);
    expect(runners.queries).toEqual([]);
  });

  it('when granularity is unknown at runtime, should emit no passes and zero codegraph', async () => {
    // given: a runtime granularity outside the supported union
    // when: decompose runs
    // then: neither pass path runs and the zero codegraph envelope is returned
    const root = tempRoot();
    const result = await decompose('rid-unknown', '## Acceptance Criteria\n- alpha', root, {
      granularity: 'surprise' as Granularity
    });
    expect(result.passes).toEqual([]);
    expect(result.crossPassEdges).toEqual([]);
    expect(result.llmArbitrations).toEqual([]);
    expect(result.codegraph).toEqual({
      nodes: 0,
      edges: 0,
      dbMB: 0,
      freshness: 'unindexed',
      affectedCrossFile: false,
      note: 'no decomposition run'
    });
    expect(result.partial).toBe(false);
  });
});

describe('integration — merge and LLM arbitration mapping', () => {
  it('when an llmRunner is supplied, should map error and live arbitration tokens', async () => {
    // given: two missing lower files forcing two LLM calls, first throwing and second succeeding
    // when: decompose runs with a runner that fails once then answers depends false
    // then: the error call maps to zero tokens and the live call keeps reported tokens
    const root = tempRoot();
    const runners = fakeRunners(root, [
      { key: 'alpha', loc: 120 },
      { key: 'beta', loc: 80 }
    ]);
    let calls = 0;
    const llmRunner: LlmRunner = {
      call: async () => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return { output: '{"depends": false}', tokens: { input: 14, output: 6 } };
      }
    };
    const result = await decompose('rid-llm', prdFor(['alpha', 'beta']), root, {
      granularity: 'both',
      codegraphRunner: runners.codegraphRunner,
      importEdgeRunner: runners.importEdgeRunner,
      llmRunner
    });
    expect(calls).toBe(2);
    expect(result.llmArbitrations).toHaveLength(2);
    const failed = result.llmArbitrations.find((entry) => entry.callId === 'error');
    const live = result.llmArbitrations.find((entry) => entry.callId.startsWith('live:'));
    expect(failed).toMatchObject({
      output: '',
      confidence: 'low',
      tokens: { input: 0, output: 0 }
    });
    expect(live).toMatchObject({
      output: '{"depends": false}',
      confidence: 'medium',
      tokens: { input: 14, output: 6 }
    });
    expect(live?.promptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.crossPassEdges).toEqual([]);
  });
});
