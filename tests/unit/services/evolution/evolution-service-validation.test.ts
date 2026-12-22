// tests/unit/services/evolution/evolution-service-validation.test.ts
//
// Branch coverage for the evolution ratchet's service-boundary guards:
// single-object / single-dimension schema translation, the defense-in-depth
// guards behind a mocked schema, agent separation and keep eligibility.
//
// Dimensions covered: behavior, a11y.
// Dimensions omitted:
//   - render: the guards return values or throw structured errors, no rendered output
//   - integration: the module is pure; no filesystem or process boundary is involved

import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { EvolutionIntegrityError } from '../../../../src/services/evolution/evolution-errors.js';
import {
  EvolutionProposalInputSchema,
  type EvolutionProposal,
  type EvolutionProposalInput
} from '../../../../src/services/evolution/evolution-types.js';
import {
  assertDistinctAgents,
  assertKeepAllowed,
  parseProposalInput
} from '../../../../src/services/evolution/evolution-service-validation.js';

declareDimensions(
  'tests/unit/services/evolution/evolution-service-validation.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the guards return values or throw errors, no rendered output' },
    { dim: 'integration', reason: 'the validation module is pure with no external boundary' }
  ]
);

function validInput(overrides: Partial<EvolutionProposalInput> = {}): EvolutionProposalInput {
  return {
    target_kind: 'loop',
    target_release_id: 'loop-1',
    optimization_dimension: 'clarity',
    before_score: 6,
    after_score: 8,
    author_id: 'author-1',
    single_object: true,
    single_optimization_dimension: true,
    ...overrides
  };
}

function makeProposal(overrides: Partial<EvolutionProposal> = {}): EvolutionProposal {
  return {
    id: 'eval-12345678',
    target_kind: 'loop',
    target_release_id: 'loop-1',
    optimization_dimension: 'clarity',
    before_snapshot: {},
    after_snapshot: {},
    diff: {},
    before_score: 6,
    after_score: 8,
    score_delta_min: 1,
    author_id: 'author-1',
    single_object: true,
    single_optimization_dimension: true,
    rubric: {},
    red_lines: [],
    source_traces: [],
    dimensions: ['clarity'],
    target_count: 1,
    schema_version: 'peaks.evolution/1',
    created_at: '2026-12-22T00:00:00.000Z',
    score_delta: 2,
    ...overrides
  };
}

function codeOf(action: () => void): { code: string | undefined; message: string } {
  try {
    action();
  } catch (error: unknown) {
    const typed = error as Error & { code?: string };
    return { code: typed.code, message: typed.message };
  }
  throw new Error('expected the guard to throw');
}

describe('(behavior) proposal input parsing', () => {
  it('when the proposal declares a single object and dimension, should return parsed input', () => {
    // given: a valid proposal input carrying every required field
    // when: when the proposal declares a single object and dimension
    // then: the result should return parsed input
    const input = validInput({ before_snapshot: { a: 1 } });

    const parsed = parseProposalInput(input);

    expect(parsed).toMatchObject({
      target_kind: 'loop',
      single_object: true,
      single_optimization_dimension: true,
      before_snapshot: { a: 1 },
      score_delta_min: 1
    });
  });

  it('when single_object is false, should throw EVOLUTION_MULTI_OBJECT with the schema issue', () => {
    // given: a proposal whose schema literal fails on single_object
    // when: when single_object is false
    // then: the result should throw EVOLUTION_MULTI_OBJECT with the schema issue
    const result = codeOf(() => parseProposalInput(validInput({ single_object: false as never })));

    expect(result.code).toBe('EVOLUTION_MULTI_OBJECT');
    expect(result.message).toContain('proposal must target exactly one object');
  });

  it('when single_optimization_dimension is false, should throw EVOLUTION_MULTI_DIMENSION', () => {
    // given: a proposal whose schema literal fails on single_optimization_dimension
    // when: when single_optimization_dimension is false
    // then: the result should throw EVOLUTION_MULTI_DIMENSION
    const result = codeOf(() =>
      parseProposalInput(validInput({ single_optimization_dimension: false as never }))
    );

    expect(result.code).toBe('EVOLUTION_MULTI_DIMENSION');
    expect(result.message).toContain('proposal must declare exactly one optimization dimension');
  });

  it('when the schema fails on another field, should rethrow the original ZodError', () => {
    // given: a proposal with an invalid target_kind
    // when: when the schema fails on another field
    // then: the result should rethrow the original ZodError
    const action = (): EvolutionProposalInput =>
      parseProposalInput(validInput({ target_kind: 'unknown' as never }));

    expect(action).toThrow(ZodError);
  });

  it('when the input getter throws outside Zod, should rethrow that error unchanged', () => {
    // given: an input whose property access throws a non-Zod error
    // when: when the input getter throws outside Zod
    // then: the result should rethrow that error unchanged
    const throwing = {
      get target_kind(): string {
        throw new Error('getter exploded');
      }
    } as unknown as EvolutionProposalInput;

    expect(() => parseProposalInput(throwing)).toThrow('getter exploded');
  });

  it('when the schema parse is bypassed with single_object false, should still refuse at the flag guard', () => {
    // given: a schema stub returning parsed input with single_object false
    // when: when the schema parse is bypassed with single_object false
    // then: the result should still refuse at the flag guard
    const parsed = EvolutionProposalInputSchema.parse(validInput());
    const target = EvolutionProposalInputSchema as unknown as {
      parse: (input: unknown) => EvolutionProposalInput;
    };
    const original = target.parse;
    target.parse = () => ({ ...parsed, single_object: false as never });
    try {
      const result = codeOf(() => parseProposalInput(validInput()));
      expect(result.code).toBe('EVOLUTION_MULTI_OBJECT');
    } finally {
      target.parse = original;
    }
  });

  it('when the schema parse is bypassed with a multi-dimension flag, should refuse at the flag guard', () => {
    // given: a schema stub returning parsed input with single_optimization_dimension false
    // when: when the schema parse is bypassed with a multi-dimension flag
    // then: the result should refuse at the flag guard
    const parsed = EvolutionProposalInputSchema.parse(validInput());
    const target = EvolutionProposalInputSchema as unknown as {
      parse: (input: unknown) => EvolutionProposalInput;
    };
    const original = target.parse;
    target.parse = () => ({
      ...parsed,
      single_optimization_dimension: false as never
    });
    try {
      const result = codeOf(() => parseProposalInput(validInput()));
      expect(result.code).toBe('EVOLUTION_MULTI_DIMENSION');
    } finally {
      target.parse = original;
    }
  });
});

describe('(behavior) agent separation', () => {
  it('when the evaluator is the author, should refuse self-scoring', () => {
    // given: an evaluator id equal to the proposal author id
    // when: when the evaluator is the author
    // then: the result should refuse self-scoring
    const result = codeOf(() =>
      assertDistinctAgents(makeProposal({ author_id: 'same-agent' }), {
        evaluator_id: 'same-agent',
        skeptic_id: 'skeptic-1'
      })
    );

    expect(result.code).toBe('EVOLUTION_SELF_SCORE');
    expect(result.message).toContain('evaluator_id');
  });

  it('when the skeptic is the author, should refuse a non-separate skeptic', () => {
    // given: a skeptic id equal to the proposal author id
    // when: when the skeptic is the author
    // then: the result should refuse a non-separate skeptic
    const result = codeOf(() =>
      assertDistinctAgents(makeProposal({ author_id: 'same-agent' }), {
        evaluator_id: 'evaluator-1',
        skeptic_id: 'same-agent'
      })
    );

    expect(result.code).toBe('EVOLUTION_SELF_SCORE');
    expect(result.message).toContain('skeptic_id');
  });

  it('when the skeptic is the evaluator, should refuse the shared agent pair', () => {
    // given: distinct author but the skeptic and evaluator share an id
    // when: when the skeptic is the evaluator
    // then: the result should refuse the shared agent pair
    const result = codeOf(() =>
      assertDistinctAgents(makeProposal({ author_id: 'author-1' }), {
        evaluator_id: 'shared-agent',
        skeptic_id: 'shared-agent'
      })
    );

    expect(result.code).toBe('EVOLUTION_SELF_SCORE');
    expect(result.message).toContain('equals evaluator_id');
  });

  it('when all three agents differ, should allow the evaluation', () => {
    // given: three distinct agent ids
    // when: when all three agents differ
    // then: the result should allow the evaluation
    expect(() =>
      assertDistinctAgents(makeProposal({ author_id: 'author-1' }), {
        evaluator_id: 'evaluator-1',
        skeptic_id: 'skeptic-1'
      })
    ).not.toThrow();
  });
});

describe('(behavior) keep eligibility', () => {
  it('when the score delta is below the minimum, should refuse keep', () => {
    // given: a proposal whose score_delta is lower than score_delta_min
    // when: when the score delta is below the minimum
    // then: the result should refuse keep
    const result = codeOf(() =>
      assertKeepAllowed(
        makeProposal({ score_delta: 0.5, score_delta_min: 1 }),
        'evidence/confirm.md'
      )
    );

    expect(result.code).toBe('EVOLUTION_DELTA_BELOW_THRESHOLD');
    expect(result.message).toContain('0.5');
  });

  it('when the delta meets the minimum and a pointer is present, should allow keep', () => {
    // given: a proposal at the threshold with a non-blank confirmation pointer
    // when: when the delta meets the minimum and a pointer is present
    // then: the result should allow keep
    expect(() =>
      assertKeepAllowed(makeProposal({ score_delta: 1, score_delta_min: 1 }), 'evidence/confirm.md')
    ).not.toThrow();
  });

  it('when the confirmation pointer is absent, should refuse keep', () => {
    // given: a passing delta with no confirmation pointer
    // when: when the confirmation pointer is absent
    // then: the result should refuse keep
    const result = codeOf(() => assertKeepAllowed(makeProposal({ score_delta: 2 }), undefined));

    expect(result.code).toBe('EVOLUTION_MISSING_USER_CONFIRMATION');
    expect(result.message).toContain('user_confirmation_pointer');
  });

  it('when the confirmation pointer is blank, should refuse keep', () => {
    // given: a passing delta with a whitespace-only confirmation pointer
    // when: when the confirmation pointer is blank
    // then: the result should refuse keep
    const result = codeOf(() => assertKeepAllowed(makeProposal({ score_delta: 2 }), '   '));

    expect(result.code).toBe('EVOLUTION_MISSING_USER_CONFIRMATION');
  });
});

describe('(a11y) integrity error surface', () => {
  it('when an integrity guard throws, should expose its code name and findings path', () => {
    // given: a proposal that violates agent separation
    // when: when an integrity guard throws
    // then: the result should expose its code name and findings path
    let caught: unknown;
    try {
      assertDistinctAgents(makeProposal({ author_id: 'a' }), {
        evaluator_id: 'a',
        skeptic_id: 'b'
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EvolutionIntegrityError);
    const integrity = caught as EvolutionIntegrityError;
    expect(integrity.name).toBe('EvolutionIntegrityError');
    expect(integrity.findings).toEqual([
      { path: 'evaluator_id', message: 'must differ from author_id' }
    ]);
  });
});
