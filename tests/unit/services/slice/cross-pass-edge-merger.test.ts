// tests/unit/services/slice/cross-pass-edge-merger.test.ts
//
// Branch coverage for the cross-pass edge merger: type-shares, re-export and
// fixture-shares static detectors, unresolved and missing-file skips, the
// LLM fallback (live success, fenced-free invalid and false replies, rejection,
// timeout, budget exhaustion, cache hit, unknown upper slice), maxLlmCalls
// short-circuiting, explicit cacheDir, and fewer-than-two pass inputs.
// All filesystem work happens under os.tmpdir().
//
// Dimensions covered: behavior, integration.
// Omitted: render (the merger returns structured edges and traces) and a11y
// (no CLI or terminal surface).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { merge } from '../../../../src/services/slice/cross-pass-edge-merger.js';
import { arbitrate, resetArbitratorBudget } from '../../../../src/services/slice/llm-arbitrator.js';
import type { PassResult, SliceV2 } from '../../../../src/services/slice/slice-topology-types.js';
import type { LlmRunner } from '../../../../src/services/audit/audit-goal-service.js';

declareDimensions(
  'tests/unit/services/slice/cross-pass-edge-merger.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the merger returns structured edges and traces' },
    { dim: 'a11y', reason: 'no CLI or terminal surface' }
  ]
);

const roots: string[] = [];
beforeEach(() => {
  resetArbitratorBudget();
});
afterEach(() => {
  resetArbitratorBudget();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-cross-pass-'));
  roots.push(root);
  return root;
}

function writeAt(root: string, relativePath: string, content: string): string {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

function makeSlice(id: string, files: string[]): SliceV2 {
  return {
    id,
    label: id,
    granularity: 'file',
    files,
    loc: 1,
    parentSliceId: null,
    semanticAnchor: `file:${files[0] ?? id}`
  };
}

function makePass(passNumber: 1 | 2 | 3, slices: SliceV2[]): PassResult {
  return { passNumber, granularity: 'file', slices, internalEdges: [] };
}

type RunnerReply = { output: string; tokens: { input: number; output: number } };

function makeRunner(handler: (prompt: string) => Promise<RunnerReply>): LlmRunner & {
  prompts: string[];
} {
  const prompts: string[] = [];
  return {
    prompts,
    call: async (_systemPrompt: string, userPrompt: string): Promise<RunnerReply> => {
      prompts.push(userPrompt);
      return handler(userPrompt);
    }
  };
}

const jsonReply = (output: string) => async (): Promise<RunnerReply> => ({
  output,
  tokens: { input: 12, output: 8 }
});

describe('(behavior) static structural detectors', () => {
  it('when lower files type-import and re-export upper files, should emit structural edges', async () => {
    // given: upper files owned by two slices and lower files importing them by type and re-export
    // when: the passes are merged without an LLM runner
    // then: each import becomes a structural edge mapped to the owning upper slice
    const root = tempRoot();
    const foo = writeAt(root, 'src/upper/foo.ts', 'export type Foo = {};');
    const bar = writeAt(root, 'src/upper/bar.ts', 'export const bar = 1;');
    const a = writeAt(
      root,
      'src/lower/a.ts',
      ["import type { Foo } from '../upper/foo';", "export { bar } from '../upper/bar';"].join('\n')
    );
    const b = writeAt(root, 'src/lower/b.ts', "import type { Foo } from '../upper/foo.ts';");
    const upper = makePass(1, [makeSlice('U1', [foo]), makeSlice('U2', [bar])]);
    const lower = makePass(2, [makeSlice('L1', [a, b])]);
    const result = await merge([upper, lower], { projectRoot: root });
    expect(result.llmCalls).toEqual([]);
    const typeEdges = result.edges.filter((edge) => edge.kind === 'type-shares');
    expect(typeEdges).toHaveLength(2);
    for (const edge of typeEdges) {
      expect(edge).toMatchObject({
        fromPass: 1,
        toPass: 2,
        fromSliceId: 'U1',
        toSliceId: 'L1',
        confidence: 'structural',
        arbitratedBy: null
      });
    }
    expect(typeEdges.map((edge) => edge.evidence)).toContain(
      "import type { Foo } from '../upper/foo'"
    );
    expect(typeEdges.map((edge) => edge.evidence)).toContain(
      "import type { Foo } from '../upper/foo.ts'"
    );
    expect(result.edges.find((edge) => edge.kind === 'import-re-export')).toMatchObject({
      fromSliceId: 'U2',
      toSliceId: 'L1',
      evidence: "export { bar } from '../upper/bar'"
    });
    expect(existsSync(join(root, '.peaks', 'cache', 'arbitrator'))).toBe(true);
  });

  it('when a test file imports an upper module, should emit a fixture-shares edge', async () => {
    // given: an upper module and a lower test file importing it
    // when: the passes are merged
    // then: one fixture-shares edge is emitted
    const root = tempRoot();
    const util = writeAt(root, 'src/upper/util.ts', 'export const x = 1;');
    const testFile = writeAt(
      root,
      'src/__tests__/util.test.ts',
      "import { x } from '../upper/util';"
    );
    const result = await merge(
      [makePass(1, [makeSlice('U1', [util])]), makePass(2, [makeSlice('L1', [testFile])])],
      { projectRoot: root }
    );
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]).toMatchObject({
      fromSliceId: 'U1',
      toSliceId: 'L1',
      kind: 'fixture-shares',
      confidence: 'structural',
      evidence: "from '../upper/util'",
      arbitratedBy: null
    });
  });

  it('when imports resolve outside the upper map or files are missing, should emit no edges', async () => {
    // given: a plain non-test import, an unresolved type import and a missing file
    // when: the passes are merged without an LLM runner
    // then: nothing is emitted and the missing file is skipped
    const root = tempRoot();
    const foo = writeAt(root, 'src/upper/foo.ts', 'export type Foo = {};');
    const plain = writeAt(root, 'src/lower/plain.ts', "import { Foo } from '../upper/foo';");
    const missTest = writeAt(
      root,
      'src/lower/miss.test.ts',
      "import type { Gone } from '../missing/gone';"
    );
    const unresolved = writeAt(
      root,
      'src/lower/unresolved.ts',
      "import type { Gone } from '../missing/gone';"
    );
    const ghost = join(root, 'src/lower/ghost.ts');
    const result = await merge(
      [
        makePass(1, [makeSlice('U1', [foo])]),
        makePass(2, [makeSlice('L1', [plain, missTest, unresolved, ghost])])
      ],
      { projectRoot: root }
    );
    expect(result.edges).toEqual([]);
    expect(result.llmCalls).toEqual([]);
  });

  it('when a lower slice emitted a static edge, should skip the LLM fallback', async () => {
    // given: a static type import and an LLM runner that would reply depends true
    // when: the passes are merged
    // then: only the static edge exists and the runner is never called
    const root = tempRoot();
    const foo = writeAt(root, 'src/upper/foo.ts', 'export type Foo = {};');
    const lowerFile = writeAt(root, 'src/lower/a.ts', "import type { Foo } from '../upper/foo';");
    const fake = makeRunner(jsonReply('{"depends": true, "reason": "unused"}'));
    const result = await merge(
      [makePass(1, [makeSlice('U1', [foo])]), makePass(2, [makeSlice('L1', [lowerFile])])],
      { projectRoot: root, llmRunner: fake }
    );
    expect(fake.prompts).toEqual([]);
    expect(result.llmCalls).toEqual([]);
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]?.kind).toBe('type-shares');
  });
});

describe('(integration) LLM fallback arbitration', () => {
  it('when the runner replies depends true, should emit an llm-arbitrated edge and trace', async () => {
    // given: a lower file with no static imports and a live runner replying depends true
    // when: the passes are merged with the default cache directory and budget
    // then: one llm edge and one medium-confidence live trace are recorded and cached
    const root = tempRoot();
    const lowerFile = writeAt(root, 'src/lower/a.ts', 'export {};');
    const fake = makeRunner(jsonReply('{"depends": true, "reason": "shares types"}'));
    const result = await merge(
      [
        makePass(1, [makeSlice('U1', [join(root, 'src/upper/a.ts')])]),
        makePass(2, [makeSlice('L1', [lowerFile])])
      ],
      { projectRoot: root, llmRunner: fake }
    );
    expect(fake.prompts).toHaveLength(1);
    expect(result.llmCalls).toHaveLength(1);
    const call = result.llmCalls[0];
    expect(call?.callId.startsWith('live:')).toBe(true);
    expect(call?.promptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(call?.confidence).toBe('medium');
    expect(call?.tokens).toEqual({ input: 12, output: 8 });
    expect(call?.output).toBe('{"depends": true, "reason": "shares types"}');
    expect(call?.input).toContain('Does upper slice "U1" depend on lower slice "L1"?');
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]).toMatchObject({
      fromPass: 1,
      toPass: 2,
      fromSliceId: 'U1',
      toSliceId: 'L1',
      kind: 'llm-arbitrated',
      confidence: 'llm',
      evidence: `llm:${call?.callId}: shares types`,
      arbitratedBy: call?.callId
    });
    const cacheFile = join(root, '.peaks', 'cache', 'arbitrator', `${call?.promptHash}.json`);
    expect(existsSync(cacheFile)).toBe(true);
    expect(JSON.parse(readFileSync(cacheFile, 'utf8'))).toMatchObject({
      output: '{"depends": true, "reason": "shares types"}'
    });
  });

  it('when replies are invalid JSON or depends false, should record traces without edges', async () => {
    // given: one reply that is not JSON and one reply with depends false
    // when: each merge runs in its own temp project
    // then: a medium-confidence trace is kept and no edge is emitted
    for (const output of ['not json', '{"depends": false, "reason": "unrelated"}']) {
      const root = tempRoot();
      const lowerFile = writeAt(root, 'src/lower/a.ts', 'export {};');
      const fake = makeRunner(jsonReply(output));
      const result = await merge(
        [
          makePass(1, [makeSlice('U1', [join(root, 'src/upper/a.ts')])]),
          makePass(2, [makeSlice('L1', [lowerFile])])
        ],
        { projectRoot: root, llmRunner: fake }
      );
      expect(result.edges).toEqual([]);
      expect(result.llmCalls).toHaveLength(1);
      expect(result.llmCalls[0]?.confidence).toBe('medium');
      expect(result.llmCalls[0]?.output).toBe(output);
    }
  });

  it('when the runner rejects, should record a low-confidence error trace with empty output', async () => {
    // given: a runner whose call rejects with a provider error
    // when: the passes are merged
    // then: the trace is budget-independent error with empty output and null tokens
    const root = tempRoot();
    const lowerFile = writeAt(root, 'src/lower/a.ts', 'export {};');
    const fake = makeRunner(async () => {
      throw new Error('provider down');
    });
    const result = await merge(
      [
        makePass(1, [makeSlice('U1', [join(root, 'src/upper/a.ts')])]),
        makePass(2, [makeSlice('L1', [lowerFile])])
      ],
      { projectRoot: root, llmRunner: fake }
    );
    expect(result.edges).toEqual([]);
    expect(result.llmCalls).toHaveLength(1);
    expect(result.llmCalls[0]).toMatchObject({
      callId: 'error',
      confidence: 'low',
      output: '',
      tokens: null
    });
  });

  it('when the runner times out, should record a low-confidence timeout trace', async () => {
    // given: a runner call that never resolves and fake timers
    // when: the passes are merged and the per-call timeout elapses
    // then: the trace is timeout with low confidence and no edge
    vi.useFakeTimers();
    try {
      const root = tempRoot();
      const lowerFile = writeAt(root, 'src/lower/a.ts', 'export {};');
      const fake = makeRunner(() => new Promise<RunnerReply>(() => undefined));
      const pending = merge(
        [
          makePass(1, [makeSlice('U1', [join(root, 'src/upper/a.ts')])]),
          makePass(2, [makeSlice('L1', [lowerFile])])
        ],
        { projectRoot: root, llmRunner: fake }
      );
      await vi.advanceTimersByTimeAsync(5000);
      const result = await pending;
      expect(result.edges).toEqual([]);
      expect(result.llmCalls[0]).toMatchObject({ callId: 'timeout', confidence: 'low' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('when the invocation budget is exhausted, should record budget-exhausted without calling the runner', async () => {
    // given: a module counter already at its cap and a merge budget of three
    // when: a lower slice with no static edges triggers the fallback
    // then: the trace is budget-exhausted with low confidence and the runner is untouched
    const root = tempRoot();
    const primeCache = join(root, 'prime-cache');
    const primeRunner = makeRunner(jsonReply('{}'));
    for (const prompt of ['prime one', 'prime two', 'prime three']) {
      await arbitrate(prompt, {
        cacheDir: primeCache,
        maxCallsPerInvocation: 3,
        perCallTimeoutMs: 5000,
        llmRunner: primeRunner
      });
    }
    const lowerFile = writeAt(root, 'src/lower/a.ts', 'export {};');
    const mergeRunner = makeRunner(jsonReply('{"depends": true}'));
    const result = await merge(
      [
        makePass(1, [makeSlice('U1', [join(root, 'src/upper/a.ts')])]),
        makePass(2, [makeSlice('L1', [lowerFile])])
      ],
      { projectRoot: root, llmRunner: mergeRunner, maxLlmCalls: 3 }
    );
    expect(mergeRunner.prompts).toEqual([]);
    expect(result.edges).toEqual([]);
    expect(result.llmCalls).toHaveLength(1);
    expect(result.llmCalls[0]).toMatchObject({
      callId: 'budget-exhausted',
      confidence: 'low',
      output: '',
      tokens: null
    });
  });

  it('when a cached reply exists, should reuse it without a live call and null tokens', async () => {
    // given: a first merge that populates the cache and a second identical merge
    // when: the second merge runs with the same runner
    // then: the cached call id is used, tokens are null and the edge is still emitted
    const root = tempRoot();
    const lowerFile = writeAt(root, 'src/lower/a.ts', 'export {};');
    const fake = makeRunner(jsonReply('{"depends":true,"reason":"cached"}'));
    const passes = [
      makePass(1, [makeSlice('U1', [join(root, 'src/upper/a.ts')])]),
      makePass(2, [makeSlice('L1', [lowerFile])])
    ];
    const first = await merge(passes, { projectRoot: root, llmRunner: fake });
    expect(first.llmCalls[0]?.callId.startsWith('live:')).toBe(true);
    const second = await merge(passes, { projectRoot: root, llmRunner: fake });
    expect(fake.prompts).toHaveLength(1);
    expect(second.llmCalls).toHaveLength(1);
    const call = second.llmCalls[0];
    expect(call?.callId.startsWith('cache:')).toBe(true);
    expect(call?.confidence).toBe('medium');
    expect(call?.tokens).toBeNull();
    expect(second.edges).toHaveLength(1);
    expect(second.edges[0]?.evidence).toBe(`llm:${call?.callId}: cached`);
  });

  it('when maxLlmCalls is one across slices, should stop after the first fallback and use cacheDir', async () => {
    // given: two lower slices without static edges, a cap of one and a custom cache directory
    // when: the passes are merged
    // then: only the first slice is arbitrated and the custom cache directory is created
    const root = tempRoot();
    const lower1 = writeAt(root, 'src/lower/one.ts', 'export {};');
    const lower2 = writeAt(root, 'src/lower/two.ts', 'export {};');
    const customCache = join(root, 'custom-cache');
    const fake = makeRunner(jsonReply('{"depends": true, "reason": "dep"}'));
    const result = await merge(
      [
        makePass(1, [makeSlice('U1', [join(root, 'src/upper/a.ts')])]),
        makePass(2, [makeSlice('L1', [lower1]), makeSlice('L2', [lower2])])
      ],
      { projectRoot: root, llmRunner: fake, maxLlmCalls: 1, cacheDir: customCache }
    );
    expect(fake.prompts).toHaveLength(1);
    expect(result.llmCalls).toHaveLength(1);
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]?.toSliceId).toBe('L1');
    expect(existsSync(customCache)).toBe(true);
    expect(existsSync(join(root, '.peaks', 'cache', 'arbitrator'))).toBe(false);
  });

  it('when the upper pass has no slices, should name the unknown-upper placeholder in the prompt', async () => {
    // given: an upper pass with no slices and a lower slice with no static edges
    // when: the fallback runs
    // then: the trace input contains the unknown-upper placeholder
    const root = tempRoot();
    const lowerFile = writeAt(root, 'src/lower/a.ts', 'export {};');
    const fake = makeRunner(jsonReply('{"depends": false}'));
    const result = await merge([makePass(1, []), makePass(2, [makeSlice('L1', [lowerFile])])], {
      projectRoot: root,
      llmRunner: fake
    });
    expect(result.llmCalls[0]?.input).toContain(
      'Does upper slice "<unknown-upper>" depend on lower slice "L1"?'
    );
    expect(result.edges).toEqual([]);
  });

  it('when fewer than two passes are supplied, should return empty results and create the cache', async () => {
    // given: zero passes and a single pass
    // when: both are merged
    // then: no edges or calls are produced
    const root = tempRoot();
    const none = await merge([], { projectRoot: root });
    expect(none).toEqual({ edges: [], llmCalls: [] });
    const single = await merge([makePass(1, [])], { projectRoot: root });
    expect(single).toEqual({ edges: [], llmCalls: [] });
    expect(existsSync(join(root, '.peaks', 'cache', 'arbitrator'))).toBe(true);
  });
});
