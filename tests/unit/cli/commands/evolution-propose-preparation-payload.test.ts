// tests/unit/cli/commands/evolution-propose-preparation-payload.test.ts
//
// The payload half of `peaks evolution propose`: the EvolutionProposalInput
// projection in legacy and measured modes, the ok(...) envelope data with and
// without measurement evidence, and the guidance text on failures.
//
// Dimensions covered: render, behavior, a11y. Integration (file artifact
// loading) lives in the sibling `evolution-propose-preparation.test.ts`.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import type { MeasuredProposalEvidence } from '../../../../src/services/evolution/evolution-measured-proposal.js';
import type { EvolutionProposal } from '../../../../src/services/evolution/evolution-types.js';

declareDimensions(
  'tests/unit/cli/commands/evolution-propose-preparation-payload.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'measured loader file boundaries are covered by evolution-propose-preparation.test.ts'
    }
  ]
);

import {
  preparePropose,
  proposeEnvelopeData,
  proposeInput,
  type ProposeOptions,
  type ProposePreparation
} from '../../../../src/cli/commands/evolution-propose-preparation.js';

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-evolution-payload-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function baseOptions(): ProposeOptions {
  return {
    target: 'loop:loop-a',
    dimension: 'clarity',
    deltaMin: '1.0',
    author: 'author-1'
  };
}

function evidence(): MeasuredProposalEvidence {
  return {
    benchmarkId: 'bench-1',
    beforeScore: 4,
    afterScore: 7,
    beforeHash: 'a'.repeat(64),
    afterHash: 'b'.repeat(64),
    beforePath: '/abs/before.json',
    afterPath: '/abs/after.json',
    pointer: 'benchmark=bench-1;before=aaa;after=bbb',
    beforeSnapshot: { measurement: { marker: 'before' } },
    afterSnapshot: { after_score: 7, measurement: { marker: 'after' } }
  };
}

function proposalFixture(): EvolutionProposal {
  return {
    id: 'eval-1234567890abcdef',
    target_kind: 'loop',
    target_release_id: 'loop-a',
    optimization_dimension: 'clarity',
    before_snapshot: {},
    after_snapshot: {},
    diff: {},
    before_score: 2,
    after_score: 5,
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
    score_delta: 3
  };
}

function failureOf(prep: ProposePreparation): Record<string, unknown> {
  if (prep.ok) throw new Error('expected the preparation to fail');
  return prep.failure as unknown as Record<string, unknown>;
}

describe('(render) input and envelope projections', () => {
  it('when legacy preparation feeds proposeInput, should fill empty snapshots and after_score', () => {
    // given: a successful legacy preparation
    // when: proposeInput runs
    // then: snapshots default and the option fields land on the input
    const options: ProposeOptions = { ...baseOptions(), beforeScore: '2', afterScore: '5' };
    const prep = preparePropose(options, ws.path);
    if (!prep.ok) throw new Error('expected legacy preparation to succeed');
    expect(proposeInput(prep, options)).toEqual({
      target_kind: 'loop',
      target_release_id: 'loop-a',
      optimization_dimension: 'clarity',
      before_snapshot: {},
      after_snapshot: { after_score: 5 },
      diff: {},
      before_score: 2,
      after_score: 5,
      score_delta_min: 1,
      author_id: 'author-1',
      single_object: true,
      single_optimization_dimension: true,
      rubric: {},
      red_lines: [],
      source_traces: []
    });
  });

  it('when measured preparation feeds proposeInput, should carry the measurement snapshots', () => {
    // given: a successful measured preparation with custom snapshots
    // when: proposeInput runs
    // then: both snapshots come from the measurement evidence
    const fixture = evidence();
    const prep: Extract<ProposePreparation, { ok: true }> = {
      ok: true,
      target: { kind: 'loop', id: 'loop-a' },
      before: 4,
      after: 7,
      deltaMin: 1,
      measurement: fixture
    };
    const options: ProposeOptions = {
      ...baseOptions(),
      benchmark: 'bench-1',
      afterMeasurement: 'after.json'
    };
    const input = proposeInput(prep, options);
    expect(input.before_snapshot).toEqual(fixture.beforeSnapshot);
    expect(input.after_snapshot).toEqual(fixture.afterSnapshot);
    expect(input.before_score).toBe(4);
    expect(input.after_score).toBe(7);
  });

  it('when a legacy proposal has a brief pointer, should include it and omit measurement', () => {
    // given: a stored proposal and a legacy option with briefPointer
    // when: proposeEnvelopeData runs without measurement evidence
    // then: brief_pointer is present, measurement absent and nextActions names the proposal
    const options: ProposeOptions = { ...baseOptions(), briefPointer: 'briefs/one.md' };
    const data = proposeEnvelopeData(proposalFixture(), options, undefined) as {
      proposal: Record<string, unknown>;
      nextActions: string[];
    };
    expect(data.proposal).toMatchObject({
      id: 'eval-1234567890abcdef',
      target_kind: 'loop',
      target_release_id: 'loop-a',
      optimization_dimension: 'clarity',
      before_score: 2,
      after_score: 5,
      score_delta: 3,
      score_delta_min: 1,
      author_id: 'author-1',
      verdict: 'needs-user-decision',
      brief_pointer: 'briefs/one.md'
    });
    expect('measurement' in data.proposal).toBe(false);
    expect(data.nextActions[0]).toContain(
      'peaks evolution evaluate --proposal eval-1234567890abcdef'
    );
  });

  it('when a legacy proposal has no brief pointer, should omit both optional fields', () => {
    // given: a stored proposal and legacy options without briefPointer
    // when: proposeEnvelopeData runs without measurement evidence
    // then: neither brief_pointer nor measurement appears on the proposal
    const data = proposeEnvelopeData(proposalFixture(), baseOptions(), undefined) as {
      proposal: Record<string, unknown>;
    };
    expect('brief_pointer' in data.proposal).toBe(false);
    expect('measurement' in data.proposal).toBe(false);
  });

  it('when a measured proposal envelope is built, should include measurement hashes and drop brief_pointer', () => {
    // given: measurement evidence and options that also carry a brief pointer
    // when: proposeEnvelopeData runs
    // then: the measurement block is present and brief_pointer stays omitted
    const fixture = evidence();
    const options: ProposeOptions = { ...baseOptions(), briefPointer: 'ignored.md' };
    const data = proposeEnvelopeData(proposalFixture(), options, fixture) as {
      proposal: Record<string, unknown>;
    };
    expect(data.proposal['measurement']).toEqual({
      benchmarkId: 'bench-1',
      beforeHash: 'a'.repeat(64),
      afterHash: 'b'.repeat(64),
      beforePath: '/abs/before.json',
      afterPath: '/abs/after.json'
    });
    expect('brief_pointer' in data.proposal).toBe(false);
  });
});

describe('(a11y) failure codes and guidance text', () => {
  it('when a legacy score fails validation, should include a human-readable next action', () => {
    // given: an out-of-range after score
    // when: preparePropose runs
    // then: the failure message names the flag and the next action explains the range
    const failure = failureOf(
      preparePropose({ ...baseOptions(), beforeScore: '3', afterScore: '12' }, ws.path)
    );
    expect(String(failure['message'])).toContain('after_score must be a finite number in [0, 10]');
    expect(failure['nextActions']).toEqual(['Pass a numeric --after-score in [0, 10].']);
  });

  it('when integrity loading fails, should offer the evidence verification hint', () => {
    // given: a policy-shaped measured request rejected by the real loader
    // when: preparePropose runs with a policy target and a missing benchmark
    // then: the failure next action tells the caller to verify the artifacts
    const failure = failureOf(
      preparePropose(
        {
          ...baseOptions(),
          target: 'policy:rd-dispatch',
          benchmark: 'missing-benchmark',
          afterMeasurement: 'after.json'
        },
        ws.path
      )
    );
    expect(failure['code']).toBe('EVOLUTION_BENCHMARK_NOT_FOUND');
    expect(failure['nextActions']).toEqual([
      'Verify the benchmark artifact and the measurement records were produced by this project.'
    ]);
  });
});
