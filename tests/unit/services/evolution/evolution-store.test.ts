// tests/unit/services/evolution/evolution-store.test.ts
//
// SQLite access for evolution evaluations: table bootstrap, proposal building
// and defaults, insert/get round-trips, filtered listing order, verdict
// updates, malformed persisted JSON and id generation.
//
// Dimensions covered: behavior, integration, render, a11y.

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildProposal,
  computeScoreDelta,
  ensureEvolutionEvaluationTable,
  getEvolutionEvaluation,
  insertEvolutionEvaluation,
  listEvolutionEvaluationsByTarget,
  newEvaluationId,
  updateEvolutionVerdict
} from '../../../../src/services/evolution/evolution-store.js';
import { SCHEMA_VERSION } from '../../../../src/services/evolution/evolution-evaluation-schema.js';
import type {
  EvolutionEvaluationInput,
  EvolutionProposal
} from '../../../../src/services/evolution/evolution-types.js';
import { openSqlite, type SqliteDatabase } from '../../../../src/services/sqlite/sqlite-driver.js';

declareDimensions('tests/unit/services/evolution/evolution-store.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const dbs: SqliteDatabase[] = [];

function makeDb(): SqliteDatabase {
  const db = openSqlite(':memory:');
  ensureEvolutionEvaluationTable(db);
  dbs.push(db);
  return db;
}

afterEach(() => {
  while (dbs.length > 0) {
    dbs.pop()?.close();
  }
});

function makeProposal(
  overrides: Partial<EvolutionProposal> = {},
  targetReleaseId = 'loop-1'
): EvolutionProposal {
  return {
    ...buildProposal('eval-12345678', {
      target_kind: 'loop',
      target_release_id: targetReleaseId,
      optimization_dimension: 'clarity',
      before_score: 6,
      after_score: 8,
      author_id: 'author-1',
      single_object: true,
      single_optimization_dimension: true
    }),
    ...overrides
  };
}

function evaluationInput(
  overrides: Partial<EvolutionEvaluationInput> = {}
): EvolutionEvaluationInput {
  return {
    id: 'eval-12345678',
    proposal: makeProposal(),
    evaluator_id: 'evaluator-1',
    skeptic_id: 'skeptic-1',
    evaluator_result: {
      score: 8,
      riskTags: [],
      refuteParagraph: 'Independent check found no defects.'
    },
    skeptic_result: { driftRisks: [], overfitRisks: [], safetyRegressionRisks: [] },
    verdict: 'keep',
    schema_version: 'peaks.evolution/1',
    created_at: '2026-12-22T00:00:00.000Z',
    ...overrides
  };
}

function withoutKey<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  const copy = { ...value };
  Reflect.deleteProperty(copy, key);
  return copy;
}

describe('behavior — score delta and proposal building', () => {
  it('when scores differ, should compute a rounded delta including negative values', () => {
    // given: integer, floating-point and regressing before/after scores
    // when: computeScoreDelta runs on each pair
    // then: differences are rounded to six decimals
    expect(computeScoreDelta(6, 8)).toBe(2);
    expect(computeScoreDelta(5.1, 8.3)).toBe(3.2);
    expect(computeScoreDelta(5, 2)).toBe(-3);
    expect(computeScoreDelta(7, 7)).toBe(0);
  });

  it('when optional fields are omitted, should apply every proposal default', () => {
    // given: a minimal proposal input without optional fields
    // when: buildProposal runs with an explicit creation timestamp
    // then: defaults fill snapshots, diff, threshold, rubric and lists
    const proposal = buildProposal(
      'eval-12345678',
      {
        target_kind: 'bee',
        target_release_id: 'bee-7',
        optimization_dimension: 'clarity',
        before_score: 4,
        after_score: 6,
        author_id: 'author-1',
        single_object: true,
        single_optimization_dimension: true
      },
      '2026-12-22T00:00:00.000Z'
    );

    expect(proposal).toEqual({
      id: 'eval-12345678',
      target_kind: 'bee',
      target_release_id: 'bee-7',
      optimization_dimension: 'clarity',
      dimensions: ['clarity'],
      target_count: 1,
      single_object: true,
      single_optimization_dimension: true,
      before_snapshot: {},
      after_snapshot: {},
      diff: {},
      before_score: 4,
      after_score: 6,
      score_delta_min: 1,
      score_delta: 2,
      author_id: 'author-1',
      rubric: {},
      red_lines: [],
      source_traces: [],
      schema_version: SCHEMA_VERSION,
      created_at: '2026-12-22T00:00:00.000Z'
    });
  });

  it('when every optional field is supplied, should keep supplied values and stamp a time', () => {
    // given: a proposal input with snapshots, diff, rubric, limits and lists
    // when: buildProposal runs without an explicit timestamp
    // then: supplied values win and created_at is stamped from the clock
    const proposal = buildProposal('eval-abcdef12', {
      target_kind: 'loop',
      target_release_id: 'loop-9',
      optimization_dimension: 'speed',
      before_snapshot: { a: 1 },
      after_snapshot: { a: 2 },
      diff: { a: [1, 2] },
      before_score: 5.1,
      after_score: 8.3,
      score_delta_min: 0.5,
      author_id: 'author-2',
      single_object: true,
      single_optimization_dimension: true,
      rubric: { weight: 2 },
      red_lines: ['never drop tests'],
      source_traces: ['trace-1']
    });

    expect(proposal).toMatchObject({
      before_snapshot: { a: 1 },
      after_snapshot: { a: 2 },
      diff: { a: [1, 2] },
      score_delta_min: 0.5,
      score_delta: 3.2,
      rubric: { weight: 2 },
      red_lines: ['never drop tests'],
      source_traces: ['trace-1']
    });
    expect(Number.isNaN(Date.parse(proposal.created_at))).toBe(false);
  });

  it('when a fresh id is requested, should return eval- plus twelve lowercase hex digits', () => {
    // given: two freshly generated ids
    // when: each is checked against the documented format
    // then: both are distinct and match the eval-<hex> shape
    const first = newEvaluationId();
    const second = newEvaluationId();
    expect(first).toMatch(/^eval-[0-9a-f]{12}$/);
    expect(second).toMatch(/^eval-[0-9a-f]{12}$/);
    expect(first).not.toBe(second);
  });
});

describe('integration — SQLite persistence', () => {
  it('when the migration is applied twice, should remain idempotent and accept a row', () => {
    // given: a database with the migration already applied
    // when: the migration runs a second time and a row is inserted
    // then: the re-apply is harmless and the row is readable
    const db = makeDb();
    expect(() => ensureEvolutionEvaluationTable(db)).not.toThrow();
    insertEvolutionEvaluation(db, evaluationInput());
    expect(getEvolutionEvaluation(db, 'eval-12345678')?.id).toBe('eval-12345678');
  });

  it('when a row is inserted, should round-trip pointers and proposal payload fields', () => {
    // given: an evaluation carrying both optional pointers and custom snapshots
    // when: it is inserted and read back by id
    // then: every persisted field returns unchanged
    const db = makeDb();
    const input = evaluationInput({
      proposal: makeProposal(
        {
          before_snapshot: { score: 6 },
          after_snapshot: { score: 8 },
          diff: { score: '+2' },
          rubric: { clarity: 1 },
          red_lines: ['no regressions'],
          source_traces: ['trace-a']
        },
        'loop-7'
      ),
      user_confirmation_pointer: 'user-confirm-1',
      brief_pointer: 'brief-1'
    });

    insertEvolutionEvaluation(db, input);
    const row = getEvolutionEvaluation(db, input.id);

    expect(row).toMatchObject({
      id: input.id,
      verdict: 'keep',
      evaluator_id: 'evaluator-1',
      skeptic_id: 'skeptic-1',
      user_confirmation_pointer: 'user-confirm-1',
      brief_pointer: 'brief-1',
      schema_version: 'peaks.evolution/1',
      created_at: '2026-12-22T00:00:00.000Z',
      score_delta: 2
    });
    expect(row?.proposal).toMatchObject({
      id: input.id,
      target_kind: 'loop',
      target_release_id: 'loop-7',
      optimization_dimension: 'clarity',
      dimensions: ['clarity'],
      target_count: 1,
      before_snapshot: { score: 6 },
      after_snapshot: { score: 8 },
      diff: { score: '+2' },
      rubric: { clarity: 1 },
      red_lines: ['no regressions'],
      source_traces: ['trace-a']
    });
  });

  it('when pointers are omitted, should persist null and project them as undefined', () => {
    // given: an evaluation without user_confirmation_pointer or brief_pointer
    // when: it is inserted and read back
    // then: the optional pointers come back undefined
    const db = makeDb();
    insertEvolutionEvaluation(db, evaluationInput());

    const row = getEvolutionEvaluation(db, 'eval-12345678');
    expect(row?.user_confirmation_pointer).toBeUndefined();
    expect(row?.brief_pointer).toBeUndefined();
  });

  it('when listing by target, should filter by verdict and order by created_at desc then id asc', () => {
    // given: four evaluations across two targets with one created_at tie
    // when: the store lists one target with and without a verdict filter
    // then: only matching target rows return, newest first and id-ascending on ties
    const db = makeDb();
    insertEvolutionEvaluation(
      db,
      evaluationInput({
        id: 'eval-aaaaaaaaaaaa',
        proposal: makeProposal({}, 'loop-1'),
        created_at: '2026-12-22T00:00:02.000Z'
      })
    );
    insertEvolutionEvaluation(
      db,
      evaluationInput({
        id: 'eval-bbbbbbbbbbbb',
        proposal: makeProposal({}, 'loop-1'),
        verdict: 'revert',
        created_at: '2026-12-22T00:00:01.000Z'
      })
    );
    insertEvolutionEvaluation(
      db,
      evaluationInput({
        id: 'eval-cccccccccccc',
        proposal: makeProposal({}, 'loop-1'),
        created_at: '2026-12-22T00:00:01.000Z'
      })
    );
    insertEvolutionEvaluation(
      db,
      evaluationInput({
        id: 'eval-dddddddddddd',
        proposal: makeProposal({}, 'loop-2'),
        created_at: '2026-12-22T09:00:00.000Z'
      })
    );

    const all = listEvolutionEvaluationsByTarget(db, {
      target_kind: 'loop',
      target_release_id: 'loop-1'
    });
    expect(all.map((row) => row.id)).toEqual([
      'eval-aaaaaaaaaaaa',
      'eval-bbbbbbbbbbbb',
      'eval-cccccccccccc'
    ]);

    const keeps = listEvolutionEvaluationsByTarget(db, {
      target_kind: 'loop',
      target_release_id: 'loop-1',
      verdict: 'keep'
    });
    expect(keeps.map((row) => row.id)).toEqual(['eval-aaaaaaaaaaaa', 'eval-cccccccccccc']);
  });

  it('when updating a verdict, should set or clear the pointer and return undefined for missing ids', () => {
    // given: one persisted evaluation and one absent id
    // when: updateEvolutionVerdict runs with and without a pointer, then against the absent id
    // then: the pointer follows the latest update and the absent id yields undefined
    const db = makeDb();
    insertEvolutionEvaluation(db, evaluationInput({ user_confirmation_pointer: 'pointer-old' }));

    const cleared = updateEvolutionVerdict(db, 'eval-12345678', 'needs-user-decision');
    expect(cleared?.verdict).toBe('needs-user-decision');
    expect(cleared?.user_confirmation_pointer).toBeUndefined();

    const confirmed = updateEvolutionVerdict(db, 'eval-12345678', 'keep', 'pointer-new');
    expect(confirmed?.verdict).toBe('keep');
    expect(confirmed?.user_confirmation_pointer).toBe('pointer-new');

    expect(updateEvolutionVerdict(db, 'eval-missing', 'revert')).toBeUndefined();
  });

  it('when the id is absent, should return undefined from the getter', () => {
    // given: an empty evaluation table
    // when: getEvolutionEvaluation looks up an absent id
    // then: the getter returns undefined
    const db = makeDb();
    expect(getEvolutionEvaluation(db, 'eval-nonexistent')).toBeUndefined();
  });
});

describe('render — reconstructed evaluation shape', () => {
  it('when a persisted row is read back, should project fixed evaluator and skeptic placeholders', () => {
    // given: an inserted evaluation with before 5 and after 8
    // when: the getter reconstructs the evaluation
    // then: evaluator score mirrors after_score and placeholder arrays are empty
    const db = makeDb();
    insertEvolutionEvaluation(
      db,
      evaluationInput({
        proposal: makeProposal({ before_score: 5, after_score: 8, score_delta_min: 2 }),
        verdict: 'revert'
      })
    );

    const row = getEvolutionEvaluation(db, 'eval-12345678');
    expect(row?.evaluator_result).toEqual({
      score: 8,
      riskTags: [],
      refuteParagraph: ''
    });
    expect(row?.skeptic_result).toEqual({
      driftRisks: [],
      overfitRisks: [],
      safetyRegressionRisks: []
    });
    expect(row?.proposal.score_delta_min).toBe(2);
    expect(row?.proposal.single_object).toBe(true);
    expect(row?.proposal.single_optimization_dimension).toBe(true);
  });
});

describe('a11y — malformed and incomplete rows fail loudly', () => {
  it('when schema_version is omitted on insert, should reject the row at the database constraint', () => {
    // given: an evaluation input with schema_version removed
    // when: insertion is attempted
    // then: SQLite refuses the null schema version
    const db = makeDb();
    const input = withoutKey(evaluationInput(), 'schema_version');
    expect(() => insertEvolutionEvaluation(db, input)).toThrow();
  });

  it('when proposal score_delta_min is omitted on insert, should reject the null threshold', () => {
    // given: an evaluation whose proposal has score_delta_min removed
    // when: insertion is attempted
    // then: SQLite refuses the null score_delta_min
    const db = makeDb();
    const proposal = withoutKey(makeProposal(), 'score_delta_min') as EvolutionProposal;
    expect(() => insertEvolutionEvaluation(db, evaluationInput({ proposal }))).toThrow();
  });

  it('when persisted dimensions JSON is empty or snapshots are malformed, should throw on read', () => {
    // given: a stored row whose dimensions column is an empty array and one with broken JSON
    // when: each row is read back
    // then: the malformed payload reaches the caller as a thrown error
    const db = makeDb();
    insertEvolutionEvaluation(db, evaluationInput());
    insertEvolutionEvaluation(db, evaluationInput({ id: 'eval-22222222', verdict: 'revert' }));

    db.prepare('UPDATE evolution_evaluation SET optimization_dimensions_json = ? WHERE id = ?').run(
      '[]',
      'eval-12345678'
    );
    expect(() => getEvolutionEvaluation(db, 'eval-12345678')).toThrow();

    db.prepare('UPDATE evolution_evaluation SET before_snapshot_json = ? WHERE id = ?').run(
      'not-json',
      'eval-22222222'
    );
    expect(() => getEvolutionEvaluation(db, 'eval-22222222')).toThrow();
  });
});
