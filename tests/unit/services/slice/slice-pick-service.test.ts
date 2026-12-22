// tests/unit/services/slice/slice-pick-service.test.ts
//
// Behavior and render coverage for the slice pick wrapper: flattening
// SliceCandidates across parallel batches, formatting fzf rows, parsing fzf
// output lines back to candidates, passing optional overrides through to the
// shared fzf-pick-service, and producing the picked artifact descriptor.
// The fzf boundary is mocked so no binary or filesystem write is involved.
//
// Dimensions covered: behavior, render.
// Omitted:
//   - integration: fzf spawning and artifact writing belong to
//     fzf-pick-service and are mocked at that boundary
//   - a11y: returns a structured PickedResult, no human-facing CLI text

import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pickFromListMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../src/services/fuzzy-matching/fzf-pick-service.js', () => ({
  pickFromList: pickFromListMock
}));

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  pickFromList,
  pickSlicesInteractive
} from '../../../../src/services/slice/slice-pick-service.js';
import type {
  DecompositionResult,
  ParallelBatch,
  SliceCandidate
} from '../../../../src/services/slice/slice-decompose-types.js';

declareDimensions(
  'tests/unit/services/slice/slice-pick-service.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'fzf spawn and artifact write are owned by fzf-pick-service; mocked at the boundary'
    },
    { dim: 'a11y', reason: 'returns a structured PickedResult, no human-facing CLI text' }
  ]
);

type CandidateItem = { readonly batch: number; readonly slice: SliceCandidate };

interface CapturedOptions {
  readonly items: ReadonlyArray<CandidateItem>;
  readonly formatLine: (item: CandidateItem) => string;
  readonly parseLine: (line: string) => CandidateItem | null;
  readonly outputPath: string;
  readonly meta: Record<string, unknown>;
  readonly preview?: boolean;
  readonly fzfBin?: string;
  readonly overrideStdin?: string;
  readonly projectRoot: string;
  readonly multi?: boolean;
  readonly prompt?: string;
}

let captured: CapturedOptions | undefined;
let pickedForMock: ReadonlyArray<CandidateItem> = [];

beforeEach(() => {
  captured = undefined;
  pickedForMock = [];
  pickFromListMock.mockReset();
  pickFromListMock.mockImplementation(async (options: CapturedOptions) => {
    captured = options;
    return {
      picked: pickedForMock,
      outputPath: options.outputPath,
      fzfVersion: '0.44.0'
    };
  });
});

function slice(rid: string, files: readonly string[], minutesP50 = 10): SliceCandidate {
  return {
    rid,
    label: `label for ${rid}`,
    files,
    estimate: {
      complexitySum: 1,
      testCount: 1,
      locSum: 10,
      minutesP50,
      minutesP90: minutesP50 * 2,
      confidence: 'medium',
      rationale: 'test fixture'
    },
    semanticAnchor: `file:${files[0] ?? 'none'}`
  };
}

function batch(batchNo: number, slices: readonly SliceCandidate[]): ParallelBatch {
  return {
    batch: batchNo,
    dependsOn: [],
    slices,
    parallelizableWithinBatch: true
  };
}

function decomposition(rid: string, batches: readonly ParallelBatch[]): DecompositionResult {
  return {
    rid,
    generatedAt: '2026-12-22T00:00:00.000Z',
    codegraph: {
      nodes: 1,
      edges: 1,
      dbMB: 0,
      freshness: 'unindexed',
      affectedCrossFile: false,
      note: 'fixture'
    },
    workUnits: [],
    dependencyDAG: { edges: [] },
    sccAnalysis: {
      sccCount: 0,
      trivialSCCs: [],
      nonTrivialSCCs: [],
      condensationEdges: 0
    },
    criticalPath: {
      nodes: [],
      edges: [],
      totalLoc: 0,
      totalDeltaLoc: 0,
      rationale: 'fixture'
    },
    minCutResult: { algorithm: 'fixture', cutEdges: [], partitions: [] },
    parallelBatches: batches
  };
}

describe('behavior — candidate flattening, formatting and parsing', () => {
  it('when slices span multiple batches, should flatten them in order and round-trip formatted lines', async () => {
    // given: a decomposition with slices across two batches and a project root
    // when: pickSlicesInteractive runs with every optional override supplied
    // then: candidates flatten in order, each formatted line parses back, and malformed lines are dropped
    const s1 = slice('rid-1', ['src/a.ts', 'src/b.ts'], 12);
    const s2 = slice('rid-2', [], 5);
    const s3 = slice('rid-3', ['src/c.ts']);
    const dec = decomposition('parent-1', [batch(2, [s1]), batch(1, [s2, s3])]);
    const projectRoot = '/virtual/project';
    pickedForMock = [
      { batch: 2, slice: s1 },
      { batch: 1, slice: s3 }
    ];

    const result = await pickSlicesInteractive('rid-1', dec, projectRoot, {
      preview: true,
      fzfBin: '/opt/fzf',
      overrideStdin: 'rid-1\nrid-3'
    });

    expect(captured).toBeDefined();
    const options = captured as CapturedOptions;
    expect(options.items.map((item) => item.slice.rid)).toEqual(['rid-1', 'rid-2', 'rid-3']);
    expect(options.items.map((item) => item.batch)).toEqual([2, 1, 1]);
    expect(options.items.map(options.formatLine)).toEqual([
      'B2 | rid-1 | label for rid-1 | 12m | src/a.ts,src/b.ts',
      'B1 | rid-2 | label for rid-2 | 5m | ',
      'B1 | rid-3 | label for rid-3 | 10m | src/c.ts'
    ]);

    expect(options.parseLine('B2 | rid-1 | label | 12m | a.ts')).toEqual({
      batch: 2,
      slice: s1
    });
    expect(options.parseLine('B1 |  rid-3  | extra | 10m | c.ts')).toEqual({
      batch: 1,
      slice: s3
    });
    expect(options.parseLine('no pipes at all')).toBeNull();
    expect(options.parseLine('B1 |   | empty rid')).toBeNull();
    expect(options.parseLine('B1 | rid-unknown | label')).toBeNull();

    expect(result).toEqual({
      picked: [s1, s3],
      outputPath: join(projectRoot, '.peaks', 'sc', 'slice-decomposition', 'rid-1-picked.json'),
      fzfVersion: '0.44.0'
    });
  });

  it('when options are omitted, should not forward any optional override keys', async () => {
    // given: a single-batch decomposition and no options argument
    // when: pickSlicesInteractive runs
    // then: the fzf adapter receives no preview/fzfBin/overrideStdin properties and slice defaults
    const s1 = slice('rid-1', ['src/a.ts']);
    const dec = decomposition('parent-1', [batch(1, [s1])]);

    await pickSlicesInteractive('rid-1', dec, '/virtual/project');

    const options = captured as CapturedOptions;
    expect(options).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(options, 'preview')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(options, 'fzfBin')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(options, 'overrideStdin')).toBe(false);
    expect(options.meta).toEqual({ rid: 'rid-1', parentRid: 'parent-1' });
    expect(options.multi).toBe(true);
    expect(options.prompt).toBe('slice> ');
    expect(options.projectRoot).toBe('/virtual/project');
    expect(options.outputPath).toBe(
      join('/virtual/project', '.peaks', 'sc', 'slice-decomposition', 'rid-1-picked.json')
    );
  });

  it('when preview is explicitly disabled with an empty decomposition, should forward preview false and return an empty pick', async () => {
    // given: a decomposition with no batches and options with preview false
    // when: pickSlicesInteractive runs
    // then: preview false is forwarded, zero items are passed, and the picked list is empty
    const dec = decomposition('parent-empty', []);

    const result = await pickSlicesInteractive('rid-empty', dec, '/virtual/project', {
      preview: false
    });

    const options = captured as CapturedOptions;
    expect(options.preview).toBe(false);
    expect(options.items).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(options, 'fzfBin')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(options, 'overrideStdin')).toBe(false);
    expect(result.picked).toEqual([]);
    expect(result.outputPath).toBe(
      join('/virtual/project', '.peaks', 'sc', 'slice-decomposition', 'rid-empty-picked.json')
    );
    expect(result.fzfVersion).toBe('0.44.0');
  });
});

describe('render — composed fzf options and re-exported primitive', () => {
  it('when the picker is configured, should pass the full fzf option envelope and re-export pickFromList', async () => {
    // given: a one-slice decomposition with meta and prompt expectations
    // when: pickSlicesInteractive runs and the module re-export is inspected
    // then: the envelope has multi, prompt, meta, outputPath and the same pickFromList binding
    const s1 = slice('rid-z', ['src/z.ts']);
    const dec = decomposition('parent-z', [batch(3, [s1])]);

    await pickSlicesInteractive('rid-z', dec, '/virtual/project', { overrideStdin: 'x' });

    const options = captured as CapturedOptions;
    expect(options).toMatchObject({
      outputPath: join(
        '/virtual/project',
        '.peaks',
        'sc',
        'slice-decomposition',
        'rid-z-picked.json'
      ),
      meta: { rid: 'rid-z', parentRid: 'parent-z' },
      projectRoot: '/virtual/project',
      multi: true,
      prompt: 'slice> ',
      overrideStdin: 'x'
    });
    expect(pickFromList).toBe(pickFromListMock);
  });
});
