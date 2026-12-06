/**
 * tests/unit/doctor/debt-summary.test.ts
 *
 * The `build:debt-summary` doctor check: a read-only debt budget read off
 * `.peaks/lint/gate-baseline.json`, reported as a warning, and never a failure
 * unless the live gated over-cap count is above its published ceiling.
 * `unmeasured` is a first-class reading — a number nobody read is never 0.
 *
 * Dimensions:
 *   - behavior:    within-ceiling = warning, above-ceiling = failure, unmeasured stays unmeasured
 *   - integration: the default probe really reads the artifact from a project root
 *   - render:      the check envelope ({ id, ok, severity, message }) serialises
 *   - a11y:        the message is one line that names every unread number
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import {
  DEBT_ARTIFACT_REL,
  DEBT_SUMMARY_ID,
  check,
  readDebtSummary
} from '~/src/services/doctor/doctor-service/checks/debt-summary';
import { buildReport } from '~/src/services/doctor/doctor-service/report/final-summary';
import type { DebtSummaryReading, DoctorContext } from '~/src/services/doctor/doctor-service/types';

const SCRATCH = mkdtempSync(join(tmpdir(), 'peaks-debt-summary-'));

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function makeContext(reading?: DebtSummaryReading): DoctorContext {
  return {
    options: reading === undefined ? {} : { debtSummaryProbe: () => reading },
    registry: { skills: [], failures: [] },
    skills: [],
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: process.platform,
    resolvedL3Root: '',
    projectRootResolver: () => null,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

/** A reading with every number measured, so only the ratchet branch can move a verdict. */
function measured(overrides: Partial<DebtSummaryReading> = {}): DebtSummaryReading {
  return {
    artifact: DEBT_ARTIFACT_REL,
    readable: true,
    fileSizeOverCap: 109,
    fileSizeExcessLines: 31846,
    eslintFindings: 1655,
    eslintErrors: 544,
    measuredFileSizeOverCap: 76,
    topOverCapPaths: [{ path: 'src/a.ts', excessLines: 40 }],
    ceilings: {
      fileSizeOverCap: 76,
      fileSizeExcessLines: 20991,
      eslintFindings: 1655,
      eslintErrors: 544
    },
    ...overrides
  };
}

describe('Scenario: behavior — the debt summary is a warning, not a failure', () => {
  it('when every count is within its ceiling, should warn and keep the report ok', async () => {
    // given: a reading whose counts all sit under the published ceilings
    // when:  the check runs and its row is reduced into the doctor report
    // then:  the row is a warning: ok:false locally, but the report has no failure
    const [row] = await check.run(makeContext(measured()));
    expect(row).toBeDefined();
    expect(row?.id).toBe(DEBT_SUMMARY_ID);
    expect(row?.ok).toBe(false);
    expect(row?.severity).toBe('warning');
    expect(row?.message).toContain('109 file(s) over cap');
    expect(row?.message).toContain('31846 excess lines');
    expect(row?.message).toContain('ESLint 1655 findings');
    expect(row?.message).toContain('gated over-cap 76 vs ceiling 76');

    const report = buildReport([row!]);
    expect(report.summary.ok, 'accepted debt must not fail the doctor').toBe(true);
    expect(report.summary.failed).toBe(0);
    expect(report.summary.warnings).toBe(1);
  });

  it('when a new over-cap file lifts the gated count, should fail without the warning tag', async () => {
    // given: a live gated count above the ceiling that tolerates it
    // when:  the check runs
    // then:  an error-severity row naming both numbers, and the report fails
    const [row] = await check.run(makeContext(measured({ measuredFileSizeOverCap: 80 })));
    expect(row?.ok).toBe(false);
    expect(row?.severity).toBeUndefined();
    expect(row?.message).toContain('file-size over-cap 80 > ceiling 76');

    const report = buildReport([row!]);
    expect(report.summary.ok).toBe(false);
    expect(report.summary.failed).toBe(1);
  });
});

describe('Scenario: behavior — numbers nobody read are unmeasured, never 0', () => {
  it('when the artifact is absent, should say unmeasured and assume no count', async () => {
    // given: a project root with no gate artifact
    // when:  the default probe reads it
    // then:  the reading is not readable and every metric is the literal 'unmeasured'
    const reading = readDebtSummary(join(SCRATCH, 'no-artifact'));

    expect(reading.readable).toBe(false);
    expect(reading.fileSizeOverCap).toBe('unmeasured');
    expect(reading.fileSizeExcessLines).toBe('unmeasured');
    expect(reading.eslintFindings).toBe('unmeasured');
    expect(reading.eslintErrors).toBe('unmeasured');
    expect(reading.measuredFileSizeOverCap).toBe('unmeasured');
    expect(reading.topOverCapPaths).toBe('unmeasured');

    const [row] = await check.run(makeContext(reading));
    expect(row?.ok).toBe(true);
    expect(row?.message).toContain('unmeasured');
    expect(row?.message, 'a missing number must not be spelled 0').not.toMatch(/\b0 file/);
  });

  it('when only some counts are readable, should name each unread number', async () => {
    // given: an artifact whose ceiling and top list are missing
    // when:  the check narrates the reading
    // then:  every unmeasured metric is named, and the measured ones still print
    const reading = measured({
      fileSizeOverCap: 'unmeasured',
      fileSizeExcessLines: 'unmeasured',
      measuredFileSizeOverCap: 'unmeasured',
      topOverCapPaths: 'unmeasured',
      ceilings: {
        fileSizeOverCap: 'unmeasured',
        fileSizeExcessLines: 'unmeasured',
        eslintFindings: 1655,
        eslintErrors: 544
      }
    });
    const [row] = await check.run(makeContext(reading));

    expect(row?.message).toContain('top over-cap paths unmeasured');
    expect(row?.message).toContain('file-size over-cap unmeasured');
    expect(row?.message).toContain('gated over-cap count unmeasured');
    expect(row?.message).toContain('ESLint 1655 findings');
  });
});

describe('Scenario: integration — the default probe reads the published artifact', () => {
  it('when the artifact exists, should report its counts and the top over-cap paths', async () => {
    // given: a project root holding a minimal gate artifact
    // when:  the check runs through its default probe
    // then:  the numbers come off the artifact (not a second lint), totals re-sum ceiling plus
    //        shadow, and the live walk measures no over-cap file in the empty scope
    const root = join(SCRATCH, 'with-artifact');
    mkdirSync(join(root, '.peaks', 'lint'), { recursive: true });
    writeFileSync(
      join(root, DEBT_ARTIFACT_REL),
      JSON.stringify({
        shadow: { fileSizeOverCap: 7, fileSizeExcessLines: 90 },
        ceilings: {
          fileSizeOverCap: 70,
          fileSizeExcessLines: 500,
          eslintFindings: 100,
          eslintErrors: 20
        }
      }),
      'utf8'
    );
    const context: DoctorContext = {
      ...makeContext(),
      resolvedL3Root: root
    };

    const [row] = await check.run(context);
    expect(row?.message).toContain('77 file(s) over cap');
    expect(row?.message).toContain('590 excess lines');
    expect(row?.message).toContain('ESLint 100 findings');
    expect(row?.message).toContain('gated over-cap 0 vs ceiling 70');
    expect(row?.message).toContain('no over-cap paths measured');
    expect(row?.severity).toBe('warning');
  });

  it('when more than five files are over cap, should print at most five', async () => {
    // given: a reading with seven over-cap paths
    // when:  the check narrates it
    // then:  the five largest are printed, and the sixth and seventh are not
    const paths = Array.from({ length: 7 }, (_, index) => ({
      path: `src/p${index}.ts`,
      excessLines: 100 - index
    }));
    const [row] = await check.run(makeContext(measured({ topOverCapPaths: paths })));

    expect(row?.message).toContain('src/p4.ts');
    expect(row?.message).not.toContain('src/p5.ts');
    expect(row?.message).not.toContain('src/p6.ts');
  });
});
