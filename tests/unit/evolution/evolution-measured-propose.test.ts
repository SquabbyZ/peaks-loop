// tests/unit/evolution/evolution-measured-propose.test.ts
//
// WHY THIS FILE EXISTS. The ratchet consumed self-reported scores for every
// target, so a policy change could claim an improvement nobody measured. This
// file pins the measured mode: the scores come from a frozen benchmark and a
// hash-verified measurement, manual scores are refused alongside --benchmark,
// a policy target is refused without measured evidence (at the CLI and at the
// service boundary), and the legacy non-policy path is unchanged.
//
// Dimensions:
//   - behavior:    measured scores, refusals and the unchanged legacy path
//   - render:      the proposal envelope and the recorded evidence
//   - integration: the real state DB and the measurement files on disk
//   - a11y:        OMITTED — the command prints a JSON envelope, no surface

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EvolutionService } from '~/src/services/evolution/evolution-service.js';
import { freezeBenchmark } from '~/src/services/observability/benchmark-artifact.js';
import { hashWithoutField } from '~/src/services/observability/benchmark-hash.js';
import { measureBenchmark } from '~/src/services/observability/benchmark-measurement.js';
import { openStateDb } from '~/src/services/skillhub/sqlite-store.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { withEnv } from '../_setup/io.js';
import { benchmarkStream } from '../observability/benchmark-fixture.js';
import { cleanupRoots } from '../observability/first-pass-fixture.js';
import {
  DEC_FROM,
  DEC_START_MS,
  DEC_TO,
  dataOf,
  proposalOf,
  runEvolution,
  setupMeasurement,
  stateDbPath,
  type MeasurementSetup
} from './measured-fixture.js';

declareDimensions(
  'tests/unit/evolution/evolution-measured-propose.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'the command emits a JSON envelope and an exit code; it renders no human surface'
    }
  ]
);

beforeEach(() => {
  process.exitCode = 0;
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
});

afterEach(() => {
  process.exitCode = 0;
  cleanupRoots();
});

async function proposePolicy(
  setup: MeasurementSetup,
  extra: readonly string[] = [],
  afterPath: string = setup.afterPath
): Promise<Record<string, unknown>> {
  const run = await runEvolution(
    [
      'propose',
      '--target',
      'policy:policy-1',
      '--dimension',
      'clarity',
      '--benchmark',
      setup.benchmarkId,
      '--after-measurement',
      afterPath,
      '--author',
      'agent-1',
      ...extra
    ],
    setup.root
  );
  return run.envelope;
}

describe('Scenario: behavior — measured scores replace self-report', () => {
  it('when a benchmark and an after record are supplied, should use their scores', async () => {
    // given: a benchmark whose baseline scores 8 and an after window that scores 10
    // when:  a policy proposal runs in measured mode
    // then:  the proposal records 8 and 10, not any manual value
    const setup = setupMeasurement({ beforeFailing: [0, 5, 10, 15, 20, 25, 30, 35] });

    const envelope = await proposePolicy(setup);
    const proposal = proposalOf(envelope);

    expect(envelope['ok']).toBe(true);
    expect(proposal['before_score']).toBe(setup.beforeScore);
    expect(proposal['after_score']).toBe(setup.afterScore);
    expect(proposal['score_delta']).toBe(2);
    expect((proposal['measurement'] as Record<string, unknown>)['benchmarkId']).toBe(
      setup.benchmarkId
    );
  });

  it('when manual scores accompany --benchmark, should refuse the proposal', async () => {
    // given: a valid measured setup
    // when:  the proposal also passes --before-score and --after-score
    // then:  the measured mode refuses the manual scores
    const setup = setupMeasurement();

    const envelope = await proposePolicy(setup, ['--before-score', '1', '--after-score', '9']);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MANUAL_SCORE_REFUSED');
  });

  it('when a policy target omits the benchmark, should refuse the legacy path', async () => {
    // given: no benchmark and no measured evidence
    // when:  a policy proposal runs with manual scores
    // then:  the policy target refuses self-report
    const setup = setupMeasurement();

    const run = await runEvolution(
      [
        'propose',
        '--target',
        'policy:policy-1',
        '--dimension',
        'clarity',
        '--before-score',
        '5',
        '--after-score',
        '8',
        '--author',
        'agent-1'
      ],
      setup.root
    );

    expect(run.envelope['ok']).toBe(false);
    expect(run.envelope['code']).toBe('EVOLUTION_POLICY_REQUIRES_MEASUREMENT');
  });

  it('when a non-policy target uses the legacy path, should keep the self-reported scores', async () => {
    // given: a loop target with manual scores
    // when:  the proposal runs without --benchmark
    // then:  the legacy before/after scores are recorded unchanged
    const setup = setupMeasurement();

    const run = await runEvolution(
      [
        'propose',
        '--target',
        'loop:loop-1',
        '--dimension',
        'clarity',
        '--before-score',
        '5',
        '--after-score',
        '8',
        '--author',
        'agent-1'
      ],
      setup.root
    );

    expect(run.envelope['ok']).toBe(true);
    expect(proposalOf(run.envelope)['before_score']).toBe(5);
    expect(proposalOf(run.envelope)['after_score']).toBe(8);
  });
});

describe('Scenario: behavior — an invalid measurement is refused', () => {
  it('when the after record belongs to another benchmark, should refuse the mismatch', async () => {
    // given: a benchmark A proposal pointed at benchmark B's after record
    // when:  the proposal runs in measured mode
    // then:  the measurement-id mismatch is refused
    const setup = setupMeasurement({ benchmarkId: 'bench-a' });
    freezeBenchmark(setup.root, {
      id: 'bench-b',
      from: DEC_FROM,
      to: DEC_TO,
      now: '2027-01-01T00:00:00Z',
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });
    const other = measureBenchmark(setup.root, {
      benchmarkId: 'bench-b',
      phase: 'after',
      from: DEC_FROM,
      to: DEC_TO,
      streams: [benchmarkStream({ count: 50, startMs: DEC_START_MS })]
    });

    const run = await runEvolution(
      [
        'propose',
        '--target',
        'policy:policy-1',
        '--dimension',
        'clarity',
        '--benchmark',
        'bench-a',
        '--after-measurement',
        other.measurementPath,
        '--author',
        'agent-1'
      ],
      setup.root
    );

    expect(run.envelope['ok']).toBe(false);
    expect(run.envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when a before record is passed as the after measurement, should refuse the phase', async () => {
    // given: a measured setup with a before record
    // when:  the before path is passed to --after-measurement
    // then:  the phase mismatch is refused
    const setup = setupMeasurement();

    const run = await runEvolution(
      [
        'propose',
        '--target',
        'policy:policy-1',
        '--dimension',
        'clarity',
        '--benchmark',
        setup.benchmarkId,
        '--after-measurement',
        setup.beforePath,
        '--author',
        'agent-1'
      ],
      setup.root
    );

    expect(run.envelope['ok']).toBe(false);
    expect(run.envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when the after record body is edited, should refuse the hash', async () => {
    // given: a measured setup whose after record is edited after writing
    // when:  the proposal reads the edited record
    // then:  the hash check refuses it
    const setup = setupMeasurement();
    const record = JSON.parse(readFileSync(setup.afterPath, 'utf8')) as Record<string, unknown>;
    const evaluation = record['evaluation'] as Record<string, unknown>;
    evaluation['score'] = 3;
    writeFileSync(setup.afterPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

    const envelope = await proposePolicy(setup);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });
});

/** Copy the after record, mutate it and keep its self-hash valid. */
function forgedAfter(
  setup: MeasurementSetup,
  suffix: string,
  mutate: (record: Record<string, unknown>) => void
): string {
  const record = JSON.parse(readFileSync(setup.afterPath, 'utf8')) as Record<string, unknown>;
  mutate(record);
  record['contentHash'] = hashWithoutField(record, 'contentHash');
  const path = `${setup.afterPath}.${suffix}`;
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return path;
}

describe('Scenario: behavior — option combinations are refused', () => {
  it('when --brief-pointer accompanies --benchmark, should refuse the combination', async () => {
    // given: a valid measured setup
    // when:  the proposal also passes --brief-pointer
    // then:  the measured mode refuses the pointer
    const setup = setupMeasurement();

    const envelope = await proposePolicy(setup, ['--brief-pointer', 'brief.md']);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when --after-measurement is passed without --benchmark, should refuse the combination', async () => {
    // given: an after record and no benchmark id
    // when:  the proposal runs without --benchmark
    // then:  the measurement option is refused
    const setup = setupMeasurement();

    const run = await runEvolution(
      [
        'propose',
        '--target',
        'policy:policy-1',
        '--dimension',
        'clarity',
        '--after-measurement',
        setup.afterPath,
        '--author',
        'agent-1'
      ],
      setup.root
    );

    expect(run.envelope['ok']).toBe(false);
    expect(run.envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when --before-measurement is passed without --benchmark, should refuse the combination', async () => {
    // given: a before record and no benchmark id
    // when:  the proposal runs without --benchmark
    // then:  the measurement option is refused
    const setup = setupMeasurement();

    const run = await runEvolution(
      [
        'propose',
        '--target',
        'policy:policy-1',
        '--dimension',
        'clarity',
        '--before-measurement',
        setup.beforePath,
        '--author',
        'agent-1'
      ],
      setup.root
    );

    expect(run.envelope['ok']).toBe(false);
    expect(run.envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });
});

describe('Scenario: behavior — forged measurement evidence is refused', () => {
  it('when the after record is missing, should refuse the proposal', async () => {
    // given: a frozen benchmark and a path with no record
    // when:  the proposal runs in measured mode
    // then:  the missing record is refused
    const setup = setupMeasurement();

    const run = await runEvolution(
      [
        'propose',
        '--target',
        'policy:policy-1',
        '--dimension',
        'clarity',
        '--benchmark',
        setup.benchmarkId,
        '--after-measurement',
        join(setup.root, 'missing-after.json'),
        '--author',
        'agent-1'
      ],
      setup.root
    );

    expect(run.envelope['ok']).toBe(false);
    expect(run.envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when a self-hashed record claims five measured keys, should refuse the proposal', async () => {
    // given: an after record whose counts claim five measured keys and whose hash is recomputed
    // when:  the proposal runs in measured mode
    // then:  the read boundary refuses it below the first-pass minimum
    const setup = setupMeasurement();
    const forged = forgedAfter(setup, 'small', (record) => {
      const counts = record['counts'] as Record<string, number>;
      counts['measuredKeys'] = 5;
    });

    const envelope = await proposePolicy(setup, [], forged);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when a self-hashed record disagrees with the event streams, should refuse the proposal', async () => {
    // given: an after record whose evaluation score is forged and whose hash is recomputed
    // when:  the proposal runs in measured mode
    // then:  re-deriving the record from the streams refuses it
    const setup = setupMeasurement();
    const forged = forgedAfter(setup, 'forged', (record) => {
      const evaluation = record['evaluation'] as Record<string, unknown>;
      evaluation['score'] = 0;
    });

    const envelope = await proposePolicy(setup, [], forged);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });

  it('when the frozen benchmark carries a stale spec version, should refuse the proposal', async () => {
    // given: a benchmark artifact edited to a different benchmark spec version with a valid hash
    // when:  the proposal runs in measured mode
    // then:  the stale benchmark spec is refused
    const setup = setupMeasurement();
    const benchmark = JSON.parse(readFileSync(setup.benchmarkPath, 'utf8')) as Record<
      string,
      unknown
    >;
    benchmark['benchmarkSpecVersion'] = 2;
    benchmark['contentHash'] = hashWithoutField(benchmark, 'contentHash');
    writeFileSync(setup.benchmarkPath, `${JSON.stringify(benchmark, null, 2)}\n`, 'utf8');

    const envelope = await proposePolicy(setup);

    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('EVOLUTION_MEASUREMENT_INVALID');
  });
});

describe('Scenario: render — the proposal envelope carries the evidence', () => {
  it('when measured mode succeeds, should print both hashes and both paths', async () => {
    // given: a valid measured setup
    // when:  the policy proposal runs
    // then:  the envelope's measurement block names the benchmark and the two hashes
    const setup = setupMeasurement();

    const envelope = await proposePolicy(setup);
    const measurement = proposalOf(envelope)['measurement'] as Record<string, unknown>;

    expect(envelope['ok']).toBe(true);
    expect(measurement['benchmarkId']).toBe(setup.benchmarkId);
    expect(measurement['beforeHash']).toMatch(/^[0-9a-f]{64}$/);
    expect(measurement['afterHash']).toMatch(/^[0-9a-f]{64}$/);
    expect(measurement['afterPath']).toBe(setup.afterPath);
    expect(dataOf(envelope)['proposal']).toBeDefined();
  });
});

describe('Scenario: integration — the service boundary refuses policy self-report', () => {
  it('when a policy proposal bypasses the CLI, should still refuse the missing evidence', () => {
    // given: a state DB and a direct service call with a policy target
    // when:  the proposal carries no measurement markers
    // then:  the service raises EVOLUTION_POLICY_REQUIRES_MEASUREMENT
    const setup = setupMeasurement();
    const db = openStateDb(stateDbPath(setup.root));
    try {
      const service = new EvolutionService(db);
      expect(() =>
        service.createProposal({
          target_kind: 'policy',
          target_release_id: 'policy-1',
          optimization_dimension: 'clarity',
          before_score: 5,
          after_score: 8,
          author_id: 'agent-1',
          single_object: true,
          single_optimization_dimension: true
        })
      ).toThrowError(/policy/i);
    } finally {
      db.close();
    }
  });

  it('when a non-policy proposal bypasses the CLI, should still accept the legacy path', () => {
    // given: a state DB and a direct service call with a loop target
    // when:  the proposal carries no measurement markers
    // then:  the proposal is persisted unchanged
    const setup = setupMeasurement();
    const db = openStateDb(stateDbPath(setup.root));
    try {
      const service = new EvolutionService(db);
      const proposal = service.createProposal({
        target_kind: 'loop',
        target_release_id: 'loop-1',
        optimization_dimension: 'clarity',
        before_score: 5,
        after_score: 8,
        author_id: 'agent-1',
        single_object: true,
        single_optimization_dimension: true
      });
      expect(proposal.before_score).toBe(5);
      expect(proposal.after_score).toBe(8);
    } finally {
      db.close();
    }
  });
});
