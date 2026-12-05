// tests/unit/lint/lint-raw-report.test.ts
//
// F37 (rid 2026-12-06-governance-batch-3): the raw report says it is RAW and
// stops carrying its own summary arithmetic.
//
// Two facts are pinned:
//   - `pnpm lint:report` labels itself `RAW (no baseline comparison)` in both
//     the header and the summary, so it cannot be mistaken for the ratchet's
//     verdict — the ratchet is the judgment, the raw report is a measurement.
//   - findings / errors / warnings come from `summarizeLintVerdicts` in
//     `.husky/gate/findings-table.mjs`; `run-lint.mjs` classifies per file and
//     then asks that one helper for the totals. `judgeFindingsTable` remains
//     the only comparator, and the default mode is untouched.
//
// Dimensions: behavior (the helper's arithmetic), render (the RAW labels),
// integration (the shipped script imports the shared helper and owns no second
// sum). The exit code of a full raw run is exercised by `pnpm lint:report`,
// not by a unit file, so a11y is omitted with that reason.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { summarizeLintVerdicts } from '../../../.husky/gate/findings-table.mjs';

declareDimensions(
  'tests/unit/lint/lint-raw-report.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason:
        'the raw path exits 1 on any error-severity finding; that process-level exit is covered by running `pnpm lint:report`, not by a unit assertion'
    }
  ]
);

const SOURCE = readFileSync(resolve(process.cwd(), 'scripts/lint/run-lint.mjs'), 'utf8');

describe('(behavior) the shared summary helper derives all three numbers', () => {
  it('should sum findings and errors and derive warnings from them', () => {
    // given: two classified per-file verdicts
    // when: the shared helper runs
    // then: findings and errors are summed and warnings is their difference
    expect(
      summarizeLintVerdicts([
        { findings: 3, errors: 1 },
        { findings: 2, errors: 2 }
      ])
    ).toEqual({ findings: 5, errors: 3, warnings: 2 });
  });

  it('should return zeros for an empty report', () => {
    // given: no linted files
    // when: the helper runs
    // then: every total is zero rather than NaN or undefined
    expect(summarizeLintVerdicts([])).toEqual({ findings: 0, errors: 0, warnings: 0 });
  });

  it('should count a file whose findings are all warnings', () => {
    // given: findings with no error-severity message
    // when: the helper runs
    // then: the warnings total is the whole findings total
    expect(summarizeLintVerdicts([{ findings: 4, errors: 0 }])).toEqual({
      findings: 4,
      errors: 0,
      warnings: 4
    });
  });
});

describe('(render) the raw mode names itself RAW', () => {
  it('should label the header and the summary as raw with no baseline comparison', () => {
    // given: the shipped script source
    // when: the two raw-report banner lines are inspected
    // then: both carry the RAW label and the no-comparison qualifier
    expect(SOURCE).toContain('RAW FULL REPORT');
    expect(SOURCE).toContain('RAW (no baseline comparison)');
    expect(SOURCE).toContain('no baseline comparison');
  });

  it('should keep the ratchet banner distinct from the raw banner', () => {
    // given: the same source
    // when: the ratchet banner is inspected
    // then: it still announces the whole-repo gate RATCHET
    expect(SOURCE).toContain('whole-repo gate RATCHET');
    expect(SOURCE).toContain('judged against the per-file');
  });
});

describe('(integration) the raw path uses the shared helper and owns no second sum', () => {
  it('should import summarizeLintVerdicts from the gate findings table', () => {
    // given: the shipped script source
    // when: its imports are inspected
    // then: the summary helper comes from `.husky/gate/findings-table.mjs`
    expect(SOURCE).toMatch(
      /import\s*\{\s*summarizeLintVerdicts\s*\}\s*from\s*'\.\.\/\.\.\/\.husky\/gate\/findings-table\.mjs'/
    );
  });

  it('should not accumulate raw totals inline', () => {
    // given: the shipped script source
    // when: the raw-report body is inspected
    // then: no second findings/errors/warnings arithmetic exists
    expect(SOURCE).not.toContain('totals.findings +=');
    expect(SOURCE).not.toContain('totals.errors +=');
    expect(SOURCE).not.toContain('const warnings = totals.findings - totals.errors');
    expect(SOURCE).toContain('const totals = summarizeLintVerdicts(linted)');
  });

  it('should leave the comparator only in judgeFindingsTable', () => {
    // given: the lint decision module and the raw script
    // when: both are inspected
    // then: the ratchet delegates to the gate's comparator and the raw mode
    //       keeps no comparison of its own
    const ratchet = readFileSync(resolve(process.cwd(), 'scripts/lint/lint-ratchet.mjs'), 'utf8');
    expect(ratchet).toContain('judgeFindingsTable');
    // run-lint delegates to `evaluateRatchet`; it never imports the comparator
    // itself, so the raw mode cannot grow a local comparison.
    expect(SOURCE).toContain('evaluateRatchet');
    expect(SOURCE).not.toMatch(/import\s*\{[^}]*judgeFindingsTable/);
  });
});
