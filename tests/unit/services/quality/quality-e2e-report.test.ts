// tests/unit/services/quality/quality-e2e-report.test.ts
//
// The report-1 E2E parser: top-level validation, bounded number/string field
// defaults, step cache/model classification, deterministic passes, serial
// groups, and duplicate serial rows.
//
// Dimensions:
//   - behavior:    every parse branch and refusal
//   - render:      the parsed report, results and healed-step shapes
//   - a11y:        OMITTED — the parser returns data; CLI envelopes render it
//   - integration: OMITTED — parseE2eReport reads only its unknown argument

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  parseE2eReport,
  type ParsedE2eReport
} from '../../../../src/services/quality/quality-e2e-report.js';

declareDimensions(
  'tests/unit/services/quality/quality-e2e-report.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'a11y', reason: 'the parser returns a typed value; rendering belongs to the CLI' },
    { dim: 'integration', reason: 'parseE2eReport reads only its unknown argument' }
  ]
);

function report(run: Record<string, unknown>): unknown {
  return { schemaVersion: 'report-1', run };
}

function minimalReport(): ParsedE2eReport {
  const parsed = parseE2eReport(report({ summary: {}, results: [] }));
  if (parsed === null) throw new Error('expected a parsed report');
  return parsed;
}

function step(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { status: 'passed', ...overrides };
}

describe('(behavior) top-level report validation', () => {
  it('when the document or a required envelope section is missing, should return null', () => {
    // given: non-objects, wrong schema versions, missing run/summary and non-array results
    // when: each document is parsed
    // then: every truncated shape is unparseable
    const bad: unknown[] = [
      null,
      [],
      'text',
      {},
      { schemaVersion: 'report-2', run: { summary: {}, results: [] } },
      { schemaVersion: 'report-1', run: null },
      { schemaVersion: 'report-1', run: { summary: null, results: [] } },
      { schemaVersion: 'report-1', run: { summary: {}, results: 'none' } }
    ];
    for (const input of bad) expect(parseE2eReport(input), String(input)).toBeNull();
  });

  it('when only the required sections exist, should fill safe defaults', () => {
    // given: a report with an empty summary and no status, exit code or usage
    // when: it is parsed
    // then: status is unknown, exitCode is null, usage is zero and every count is zero
    const parsed = parseE2eReport(
      report({ summary: { selected: '2', passed: null }, results: [], exitCode: '0' })
    );
    expect(parsed).toEqual({
      runStatus: 'unknown',
      exitCode: null,
      summary: {
        selected: 0,
        executed: 0,
        passed: 0,
        failed: 0,
        interrupted: 0,
        flaky: 0,
        skipped: 0
      },
      usageModelTokens: 0,
      results: []
    });
  });

  it('when numeric fields and usage are present, should keep finite numbers only', () => {
    // given: status, exit code, summary counts and usage with one non-finite token value
    // when: the report is parsed
    // then: finite numbers survive and non-finite or non-number fields become zero
    const parsed = parseE2eReport(
      report({
        status: 'passed',
        exitCode: 0,
        usage: { modelTokens: Number.POSITIVE_INFINITY, modelCachedTokens: 7 },
        summary: {
          selected: 4,
          executed: 3,
          passed: 2,
          failed: 1,
          interrupted: 0,
          flaky: 0,
          skipped: 0
        },
        results: []
      })
    );
    expect(parsed?.runStatus).toBe('passed');
    expect(parsed?.exitCode).toBe(0);
    expect(parsed?.usageModelTokens).toBe(7);
    expect(parsed?.summary).toEqual({
      selected: 4,
      executed: 3,
      passed: 2,
      failed: 1,
      interrupted: 0,
      flaky: 0,
      skipped: 0
    });
  });
});

describe('(behavior) regular results and steps', () => {
  it('when a result row is not an object, should synthesize an unnamed failed deterministic row', () => {
    // given: a results array containing null
    // when: the report is parsed
    // then: the row has fallback title and zero-step non-deterministic state
    const parsed = parseE2eReport(report({ summary: {}, results: [null] }));
    expect(parsed?.results).toEqual([
      {
        file: '',
        test: '(unnamed test)',
        status: 'unknown',
        selected: true,
        steps: [],
        healedSteps: [],
        deterministic: false,
        modelCalls: 0
      }
    ]);
  });

  it('when titlePath has valid and invalid parts, should join only non-empty strings', () => {
    // given: a passed result whose titlePath mixes strings and junk, with one empty step
    // when: it is parsed
    // then: title joins valid parts and the single model-free step makes it deterministic
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [
          {
            file: 'regular.spec.ts',
            titlePath: ['Suite', '', 7, 'Case'],
            status: 'passed',
            attempts: [{ steps: [{}] }]
          }
        ]
      })
    );
    const row = parsed?.results[0];
    expect(row?.test).toBe('Suite › Case');
    expect(row?.file).toBe('regular.spec.ts');
    expect(row?.selected).toBe(true);
    expect(row?.steps).toEqual([
      {
        test: 'Suite › Case',
        step: 'step 0',
        status: 'unknown',
        cacheMode: 'unknown',
        reason: null,
        replayedActions: 0,
        totalActions: 0,
        model: null,
        modelCalls: 0,
        healed: false
      }
    ]);
    expect(row?.deterministic).toBe(true);
  });

  it('when titlePath has no usable parts, should fall back to file and then unnamed', () => {
    // given: results with an unusable titlePath plus file, and one with neither
    // when: the report is parsed
    // then: titles use the file fallback and then the unnamed placeholder
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [
          {
            file: 'fallback.ts',
            titlePath: ['', 3],
            status: 'failed',
            selected: false,
            attempts: []
          },
          { file: '', titlePath: 'not-an-array', status: 42, attempts: 'not-an-array' }
        ]
      })
    );
    expect(parsed?.results[0]).toMatchObject({
      test: 'fallback.ts',
      status: 'failed',
      selected: false,
      steps: [],
      deterministic: false
    });
    expect(parsed?.results[1]).toMatchObject({
      test: '(unnamed test)',
      status: 'unknown',
      steps: [],
      deterministic: false
    });
  });

  it('when attempts hold malformed entries, should flatten only real step arrays', () => {
    // given: attempts with null and an attempt lacking steps
    // when: the report is parsed
    // then: no steps are produced and the result stays non-deterministic
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [{ file: 'x.ts', status: 'passed', attempts: [null, { other: true }] }]
      })
    );
    expect(parsed?.results[0]?.steps).toEqual([]);
    expect(parsed?.results[0]?.deterministic).toBe(false);
  });

  it('when steps carry every cache mode, should classify labels, models and heal state', () => {
    // given: six steps covering self-finalized, agent-concluded, missed, invalid mode,
    //        missing cache, and every label fallback plus model-call counting
    // when: the report is parsed
    // then: each step maps to the documented parsed fields
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [
          {
            file: 'steps.spec.ts',
            titlePath: ['Steps'],
            status: 'passed',
            attempts: [
              {
                steps: [
                  step({
                    label: 'Click',
                    api: 'ignored',
                    cache: {
                      mode: 'self-finalized',
                      reason: 'replayed',
                      replayedActions: 3,
                      totalActions: 4
                    },
                    model: { model: 'gpt' },
                    metrics: { modelCalls: 2 }
                  }),
                  step({
                    api: 'api-step',
                    status: '',
                    cache: { mode: 'agent-concluded', reason: '' }
                  }),
                  step({
                    id: 'id-step',
                    label: '',
                    cache: { mode: 'missed' },
                    model: { model: '' },
                    metrics: { modelCalls: 0 }
                  }),
                  step({
                    label: '',
                    api: '',
                    id: '',
                    index: 7,
                    cache: { mode: 'weird' },
                    model: { model: 'live' },
                    metrics: { modelCalls: 4 }
                  }),
                  step({ status: 'failed' })
                ]
              }
            ]
          }
        ]
      })
    );
    const steps = parsed?.results[0]?.steps ?? [];
    expect(steps[0]).toMatchObject({
      step: 'Click',
      cacheMode: 'self-finalized',
      reason: 'replayed',
      replayedActions: 3,
      totalActions: 4,
      model: 'gpt',
      modelCalls: 2,
      healed: false
    });
    expect(steps[1]).toMatchObject({
      step: 'api-step',
      status: 'unknown',
      cacheMode: 'agent-concluded',
      reason: null,
      model: null,
      modelCalls: 0,
      healed: true
    });
    expect(steps[2]).toMatchObject({
      step: 'id-step',
      cacheMode: 'missed',
      model: null,
      modelCalls: 1,
      healed: true
    });
    expect(steps[3]).toMatchObject({
      step: 'step 7',
      cacheMode: 'unknown',
      model: 'live',
      modelCalls: 4,
      healed: true
    });
    expect(steps[4]).toMatchObject({
      step: 'step 0',
      status: 'failed',
      cacheMode: 'unknown',
      reason: null,
      model: null,
      modelCalls: 0,
      healed: false
    });
    const row = parsed?.results[0];
    expect(row?.healedSteps.map((healed) => healed.step)).toEqual([
      'api-step',
      'id-step',
      'step 7'
    ]);
    expect(row?.healedSteps[0]).toEqual({
      test: 'Steps',
      step: 'api-step',
      cacheMode: 'agent-concluded',
      reason: null,
      replayedActions: 0,
      totalActions: 0,
      model: null
    });
    expect(row?.modelCalls).toBe(7);
    expect(row?.deterministic).toBe(false);
  });

  it('when a clean pass has live model calls or healed steps, should not be deterministic', () => {
    // given: one passed result with a self-finalized model call and one with a healed step
    // when: parsed
    // then: both deterministic flags are false for distinct reasons
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [
          {
            file: 'live.spec.ts',
            status: 'passed',
            attempts: [
              {
                steps: [
                  step({
                    cache: { mode: 'self-finalized' },
                    metrics: { modelCalls: 2 },
                    model: null
                  })
                ]
              }
            ]
          },
          {
            file: 'healed.spec.ts',
            status: 'passed',
            attempts: [{ steps: [step({ cache: { mode: 'agent-concluded' } })] }]
          }
        ]
      })
    );
    expect(parsed?.results[0]?.deterministic).toBe(false);
    expect(parsed?.results[0]?.healedSteps).toEqual([]);
    expect(parsed?.results[1]?.deterministic).toBe(false);
  });
});

describe('(behavior) serial groups and duplicate rows', () => {
  it('when results include serialGroupId rows, should drop them and keep other rows', () => {
    // given: a regular row, a duplicate with serialGroupId, and malformed rows
    // when: the report is parsed
    // then: only the serialGroupId row is excluded from results
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [
          { file: 'regular.ts', status: 'passed', attempts: [] },
          { file: 'dup.ts', serialGroupId: 'g1', status: 'passed', attempts: [] },
          { file: 'empty-id.ts', serialGroupId: '', status: 'passed', attempts: [] },
          42
        ],
        serialGroups: {}
      })
    );
    expect(parsed?.results.map((row) => row.file)).toEqual(['regular.ts', 'empty-id.ts', '']);
  });

  it('when serialGroups contain attempts and members, should name every member and its steps', () => {
    // given: a named group with malformed and real members plus a file-fallback group
    // when: the report is parsed
    // then: each member becomes a result with testId, id, or member fallback naming
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [],
        serialGroups: [
          null,
          {
            file: 'serial.spec.ts',
            titlePath: ['Serial', 'Group'],
            attempts: [
              null,
              {
                members: [
                  null,
                  { testId: 't1', status: 'passed', steps: [{ status: 'passed' }] },
                  { id: 'm2', status: 'failed', steps: [{ status: 'failed' }] },
                  { testId: '', id: '', status: 'passed', steps: [] }
                ]
              }
            ]
          },
          {
            file: 'only-file.ts',
            attempts: [{ members: [{ testId: 'x', status: 'passed', steps: [] }] }]
          }
        ]
      })
    );
    expect(parsed?.results.map((row) => row.test)).toEqual([
      'Serial › Group › member',
      'Serial › Group › t1',
      'Serial › Group › m2',
      'Serial › Group › member',
      'only-file.ts › x'
    ]);
    expect(parsed?.results[0]).toMatchObject({
      file: 'serial.spec.ts',
      status: 'unknown',
      selected: true,
      deterministic: false
    });
    expect(parsed?.results[1]).toMatchObject({
      file: 'serial.spec.ts',
      status: 'passed',
      selected: true,
      deterministic: true,
      modelCalls: 0
    });
    expect(parsed?.results[2]).toMatchObject({ status: 'failed', deterministic: false });
    expect(parsed?.results[3]).toMatchObject({ status: 'passed', deterministic: false });
    expect(parsed?.results[4]).toMatchObject({
      file: 'only-file.ts',
      status: 'passed',
      deterministic: false
    });
  });

  it('when serialGroups is not an array, should ignore it without throwing', () => {
    // given: a run whose serialGroups is an object
    // when: the report is parsed
    // then: only the regular results are returned
    const parsed = parseE2eReport(
      report({
        summary: {},
        results: [{ file: 'a.ts', status: 'passed', attempts: [] }],
        serialGroups: { not: 'an array' }
      })
    );
    expect(parsed?.results).toHaveLength(1);
    expect(minimalReport().results).toEqual([]);
  });
});
