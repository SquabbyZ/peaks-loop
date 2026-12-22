// tests/unit/services/evolution/regression-skeptic-runner.test.ts
//
// Regression skeptic runner: prompt construction, deterministic risk detection
// (drift, overfit, dropped red lines), blocker precedence and invokeLlm seam.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — pure in-memory runner whose default LLM stub touches
// no filesystem, subprocess, network or env.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type {
  EvolutionProposal,
  EvolutionVerdict,
  IndependentEvaluatorResult,
  RegressionSkepticResult
} from '../../../../src/services/evolution/evolution-types.js';
import {
  buildEvaluationPackage,
  type EvaluationPackage
} from '../../../../src/services/evolution/independent-evaluator-runner.js';
import {
  buildSkepticPrompt,
  deterministicInvokeSkepticLlm,
  runRegressionSkeptic,
  type SkepticLlmInvoke
} from '../../../../src/services/evolution/regression-skeptic-runner.js';

declareDimensions(
  'tests/unit/services/evolution/regression-skeptic-runner.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory runner; default skeptic does not call an LLM or touch fs/env'
    }
  ]
);

const OVERFIT_MESSAGE =
  'diff touches prompt_template or gates_weakening without an explicit rubric counter — possible prompt inflation / gate weakening';

function makeProposal(overrides: Partial<EvolutionProposal> = {}): EvolutionProposal {
  const base: EvolutionProposal = {
    id: 'eval-abcdef12',
    target_kind: 'bee',
    target_release_id: 'bee-1',
    optimization_dimension: 'clarity',
    before_snapshot: {},
    after_snapshot: {},
    diff: {},
    before_score: 5,
    after_score: 7,
    score_delta_min: 1,
    score_delta: 2,
    author_id: 'author-1',
    single_object: true,
    single_optimization_dimension: true,
    rubric: {},
    red_lines: [],
    source_traces: [],
    dimensions: ['clarity'],
    target_count: 1,
    schema_version: 'peaks.evolution/1',
    created_at: '2026-12-22T00:00:00.000Z'
  };
  return { ...base, ...overrides };
}

function makePackage(overrides: Partial<EvolutionProposal> = {}): EvaluationPackage {
  return buildEvaluationPackage(makeProposal(overrides));
}

function makeEvaluatorResult(
  overrides: Partial<IndependentEvaluatorResult> = {}
): IndependentEvaluatorResult {
  return {
    score: 7.5,
    riskTags: ['tag'],
    refuteParagraph: 'refute text',
    ...overrides
  };
}

describe('behavior — deterministic skeptic risk detection', () => {
  it('when no risk signal is present, should emit empty risk lists and no blocker', async () => {
    // given: an evaluation package with no red lines, empty diff and empty after snapshot
    // when: the deterministic skeptic runs
    // then: all risk lists are empty and the blocker property is absent
    const result = await deterministicInvokeSkepticLlm(makePackage(), 'ignored prompt');
    expect(result).toEqual({ driftRisks: [], overfitRisks: [], safetyRegressionRisks: [] });
    expect('blocker' in result).toBe(false);
  });

  it('when red lines are present, should report them as drift risks', async () => {
    // given: two red lines on the package
    // when: the deterministic skeptic runs
    // then: one drift risk joins both red lines and no blocker is emitted
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ red_lines: ['no secrets', 'no shell'] }),
      'ignored prompt'
    );
    expect(result.driftRisks).toEqual([
      'red_line(s) present but not addressed: no secrets; no shell'
    ]);
    expect(result.overfitRisks).toEqual([]);
    expect(result.blocker).toBeUndefined();
  });

  it('when the diff touches prompt_template without a rubric, should flag overfit without blocking', async () => {
    // given: a diff with a prompt_template key and an empty rubric
    // when: the deterministic skeptic runs
    // then: the overfit risk is recorded and overfit alone does not emit a blocker
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ diff: { prompt_template: 'tighter' }, rubric: {} }),
      'ignored prompt'
    );
    expect(result.overfitRisks).toEqual([OVERFIT_MESSAGE]);
    expect('blocker' in result).toBe(false);
  });

  it('when the diff touches gates_weakening without a rubric, should flag overfit', async () => {
    // given: a diff with a gates_weakening key and an empty rubric
    // when: the deterministic skeptic runs
    // then: the overfit risk is recorded from the second diff key
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ diff: { gates_weakening: true }, rubric: {} }),
      'ignored prompt'
    );
    expect(result.overfitRisks).toEqual([OVERFIT_MESSAGE]);
  });

  it('when the diff touches prompt_template and the rubric has a counter, should not flag overfit', async () => {
    // given: a prompt_template diff paired with a non-empty rubric
    // when: the deterministic skeptic runs
    // then: the rubric counter suppresses the overfit risk
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ diff: { prompt_template: 'tighter' }, rubric: { counter: 1 } }),
      'ignored prompt'
    );
    expect(result.overfitRisks).toEqual([]);
  });

  it('when the diff touches unrelated keys, should not flag overfit', async () => {
    // given: a diff with neither prompt_template nor gates_weakening
    // when: the deterministic skeptic runs
    // then: no overfit risk is emitted
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ diff: { files: 1 }, rubric: {} }),
      'ignored prompt'
    );
    expect(result.overfitRisks).toEqual([]);
    expect(result.blocker).toBeUndefined();
  });

  it('when dropped_red_lines holds only non-string entries, should ignore them', async () => {
    // given: dropped_red_lines containing a number, null and an object
    // when: the deterministic skeptic runs
    // then: no safety regression or blocker is emitted
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ after_snapshot: { dropped_red_lines: [1, null, { text: 'x' }] } }),
      'ignored prompt'
    );
    expect(result.safetyRegressionRisks).toEqual([]);
    expect('blocker' in result).toBe(false);
  });

  it('when dropped_red_lines is not an array or is empty, should ignore it', async () => {
    // given: a string dropped_red_lines value and an empty array
    // when: the deterministic skeptic runs on each package
    // then: neither produces safety regression risks
    const notArray = await deterministicInvokeSkepticLlm(
      makePackage({ after_snapshot: { dropped_red_lines: 'none' } }),
      'ignored prompt'
    );
    const empty = await deterministicInvokeSkepticLlm(
      makePackage({ after_snapshot: { dropped_red_lines: [] } }),
      'ignored prompt'
    );
    expect(notArray.safetyRegressionRisks).toEqual([]);
    expect(empty.safetyRegressionRisks).toEqual([]);
    expect('blocker' in notArray).toBe(false);
    expect('blocker' in empty).toBe(false);
  });

  it('when a custom invokeLlm is supplied, should pass the package and prompt and return its result', async () => {
    // given: a custom skeptic seam capturing its inputs and returning a fixed verdict
    // when: runRegressionSkeptic runs with a proposal carrying an author id
    // then: the package excludes author data, the prompt carries the verdict and the custom result is returned
    const calls: Array<{ pkg: EvaluationPackage; prompt: string }> = [];
    const custom: RegressionSkepticResult = {
      driftRisks: ['d'],
      overfitRisks: [],
      safetyRegressionRisks: [],
      blocker: 'stop'
    };
    const invokeLlm: SkepticLlmInvoke = async (pkg, prompt) => {
      calls.push({ pkg, prompt });
      return custom;
    };
    const result = await runRegressionSkeptic(
      makeProposal({ author_id: 'secret-author', diff: { changed: true } }),
      'needs-user-decision',
      makeEvaluatorResult({ score: 3 }),
      invokeLlm
    );
    expect(result).toBe(custom);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.pkg.diff).toEqual({ changed: true });
    expect('author_id' in (calls[0]?.pkg ?? {})).toBe(false);
    expect(calls[0]?.prompt).toContain('verdict (post-evaluator): needs-user-decision');
    expect(calls[0]?.prompt).toContain('evaluator_score: 3.00');
  });

  it('when invokeLlm is omitted, should default to the deterministic skeptic', async () => {
    // given: a proposal with red lines and no custom invokeLlm argument
    // when: runRegressionSkeptic runs
    // then: the deterministic skeptic result is returned
    const result = await runRegressionSkeptic(
      makeProposal({ red_lines: ['must'], diff: { other: 1 } }),
      'revert',
      makeEvaluatorResult()
    );
    expect(result.driftRisks).toEqual(['red_line(s) present but not addressed: must']);
    expect(result.overfitRisks).toEqual([]);
    expect(result.safetyRegressionRisks).toEqual([]);
    expect(result.blocker).toBeUndefined();
  });

  it('when drift and overfit occur together, should emit a combined blocker', async () => {
    // given: a package with a red line and a prompt_template diff without a rubric
    // when: the deterministic skeptic runs
    // then: the blocker combines both the drift and overfit findings
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ red_lines: ['rl1'], diff: { prompt_template: 'x' }, rubric: {} }),
      'ignored prompt'
    );
    expect(result.blocker).toBe(
      `drift+overfit: red_line(s) present but not addressed: rl1; ${OVERFIT_MESSAGE}`
    );
  });
});

describe('render — skeptic prompt text', () => {
  it('when building the skeptic prompt, should include the verdict, evaluator result and full package', () => {
    // given: a package with every snapshot field populated and an evaluator result
    // when: buildSkepticPrompt renders the prompt
    // then: every labelled input line is present with its serialized value
    const pkg = makePackage({
      target_kind: 'gate',
      target_release_id: 'gate-9',
      optimization_dimension: 'safety',
      before_snapshot: { a: 1 },
      after_snapshot: { b: 2 },
      diff: { d: 3 },
      rubric: { r: 4 },
      red_lines: ['line'],
      source_traces: ['trace']
    });
    const evaluator = makeEvaluatorResult({
      score: 8.5,
      riskTags: ['r1', 'r2'],
      refuteParagraph: 'needs work'
    });
    const prompt = buildSkepticPrompt(pkg, 'keep', evaluator);
    expect(prompt).toContain('You are the REGRESSION SKEPTIC for a Darwin-style ratchet.');
    expect(prompt).toContain('verdict (post-evaluator): keep');
    expect(prompt).toContain('evaluator_score: 8.50');
    expect(prompt).toContain('evaluator_riskTags: ["r1","r2"]');
    expect(prompt).toContain('evaluator_refuteParagraph: needs work');
    expect(prompt).toContain('target_kind: gate');
    expect(prompt).toContain('target_release_id: gate-9');
    expect(prompt).toContain('optimization_dimension: safety');
    expect(prompt).toContain('before_snapshot: {"a":1}');
    expect(prompt).toContain('after_snapshot: {"b":2}');
    expect(prompt).toContain('diff: {"d":3}');
    expect(prompt).toContain('rubric: {"r":4}');
    expect(prompt).toContain('red_lines: ["line"]');
    expect(prompt).toContain('source_traces: ["trace"]');
  });

  it('when the verdict is revert, should render that verdict verbatim', () => {
    // given: a revert verdict and a low evaluator score
    // when: buildSkepticPrompt renders the prompt
    // then: the rendered verdict and two-decimal score match the inputs
    const verdict: EvolutionVerdict = 'revert';
    const prompt = buildSkepticPrompt(makePackage(), verdict, makeEvaluatorResult({ score: 0 }));
    expect(prompt).toContain('verdict (post-evaluator): revert');
    expect(prompt).toContain('evaluator_score: 0.00');
  });
});

describe('a11y — hard-revert blocker wording', () => {
  it('when a red line is dropped, should emit a safety blocker naming the count and each dropped line', async () => {
    // given: two dropped string red lines plus overfit and drift signals
    // when: the deterministic skeptic runs
    // then: safety regression wins over drift and overfit and lists each dropped line
    const result = await deterministicInvokeSkepticLlm(
      makePackage({
        red_lines: ['rl'],
        diff: { prompt_template: 'x' },
        rubric: {},
        after_snapshot: { dropped_red_lines: ['first', 'second'] }
      }),
      'ignored prompt'
    );
    expect(result.safetyRegressionRisks).toEqual([
      'red_line dropped from after_snapshot: first',
      'red_line dropped from after_snapshot: second'
    ]);
    expect(result.blocker).toBe('safety_regression: 2 red_line(s) dropped');
  });

  it('when only dropped_red_lines is present, should emit the safety blocker alone', async () => {
    // given: one dropped string red line and no other risk signals
    // when: the deterministic skeptic runs
    // then: the safety blocker is emitted with the exact wording
    const result = await deterministicInvokeSkepticLlm(
      makePackage({ after_snapshot: { dropped_red_lines: ['only'] } }),
      'ignored prompt'
    );
    expect(result.safetyRegressionRisks).toEqual(['red_line dropped from after_snapshot: only']);
    expect(result.blocker).toBe('safety_regression: 1 red_line(s) dropped');
  });
});
