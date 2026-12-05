// tests/unit/lint/lint-ratchet-command.test.ts
//
// F32 (rid 2026-12-05-governance-batch-2): `pnpm lint` now makes the SAME
// judgment the whole-repo gate makes. The decision is `evaluateRatchet`
// (`scripts/lint/lint-ratchet.mjs`), which defers to the gate's own
// `judgeFindingsTable` — so these arms drive the exact function the entry point
// calls, with a synthetic measurement instead of a 1-2 minute real lint run.
//
// Dimensions: behavior (exit codes / failures), render (the failure sentence
// names the file), a11y (a reader can act on the message), integration (the
// `package.json` wiring still routes `pnpm lint` and `pnpm lint:report`).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { evaluateRatchet } from '../../../scripts/lint/lint-ratchet.mjs';

declareDimensions('tests/unit/lint/lint-ratchet-command.test.ts', [
  'behavior',
  'render',
  'a11y',
  'integration'
]);

/** A measured verdict in the shape the gate's `runEslint` produces. */
function verdict(findings: number, errors = 0) {
  return {
    findings,
    errors,
    phantomFindings: 0,
    coverageGap: false,
    syntaxError: false,
    firstFinding: findings > 0 ? { ruleId: 'no-x', line: 1, column: 1, message: 'bad' } : undefined,
    fatalMessage: ''
  };
}

/** A table row in the baseline's shape. */
function row(eslint: number, eslintErrors = 0) {
  return { eslint, eslintErrors, coverageGap: false, notLinted: false, prettierClean: true };
}

describe('(behavior) the ratchet agrees with the baseline table', () => {
  it('when every measured file sits on its row, should exit 0', () => {
    // given: two named files measured exactly at their rows
    // when: the ratchet evaluates them
    // then: there is no failure and the exit code is 0
    const result = evaluateRatchet({
      measured: new Map([
        ['src/a.ts', verdict(2, 1)],
        ['src/b.ts', verdict(0)]
      ]),
      table: { 'src/a.ts': row(2, 1), 'src/b.ts': row(0) }
    });

    expect(result.failures).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.totals).toEqual({ findings: 2, errors: 1 });
  });

  it('when a file shrinks below its row, should still exit 0', () => {
    // given: a named row of 5 and a measurement of 2
    // when: the ratchet evaluates it
    // then: a descent is green
    const result = evaluateRatchet({
      measured: new Map([['src/a.ts', verdict(2)]]),
      table: { 'src/a.ts': row(5) }
    });

    expect(result.exitCode).toBe(0);
  });
});

describe('(render) an injected above-baseline finding turns the run red', () => {
  it('when a new file carries a finding, should exit 1 and name that file', () => {
    // given: the baseline names no row at src/injected.ts
    // when: the measurement reports one finding there
    // then: the run is red and the sentence names the new path
    const result = evaluateRatchet({
      measured: new Map([
        ['src/a.ts', verdict(2, 1)],
        ['src/injected.ts', verdict(1, 1)]
      ]),
      table: { 'src/a.ts': row(2, 1) }
    });

    expect(result.exitCode).toBe(1);
    expect(result.failures.join('\n')).toContain('src/injected.ts');
    expect(result.failures.join('\n')).toContain('NEW file');
  });

  it('when a named file grows past its row, should exit 1 with both numbers', () => {
    // given: a row of 2 and a measurement of 3
    // when: the ratchet evaluates it
    // then: it refuses and prints "from 2 to 3"
    const result = evaluateRatchet({
      measured: new Map([['src/a.ts', verdict(3)]]),
      table: { 'src/a.ts': row(2) }
    });

    expect(result.exitCode).toBe(1);
    expect(result.failures.join('\n')).toContain('went from 2 to 3');
  });
});

describe('(a11y) the output says which mode ran', () => {
  it('when run, should describe the judgment as a per-file ratchet', () => {
    // given: a green measurement
    // when: the ratchet returns its report lines
    // then: the lines describe the named rows, not a raw total
    const result = evaluateRatchet({
      measured: new Map([['src/a.ts', verdict(1)]]),
      table: { 'src/a.ts': row(1) }
    });

    expect(result.lines.join('\n')).toContain('the table names');
  });
});

describe('(integration) package.json routes the two modes', () => {
  it('when read, should route lint to run-lint.mjs and lint:report to --report', () => {
    // given: the shipped package.json
    // when: its scripts are inspected
    // then: the ratchet is the default and the raw report is one flag away
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };

    expect(pkg.scripts['lint']).toBe('node ./scripts/lint/run-lint.mjs');
    expect(pkg.scripts['lint:report']).toBe('node ./scripts/lint/run-lint.mjs --report');
  });
});
