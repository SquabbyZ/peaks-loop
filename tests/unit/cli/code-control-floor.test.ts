// tests/unit/cli/code-control-floor.test.ts
//
// The `peaks code control floor` surface: `run` executes the built-in probe
// registry and `compare` judges whether two report files describe the same
// floor. Both are read-only and print through an injected sink.
//
// Dimensions covered:
//   - a11y: the exit code each command surfaces for a passing and a failing run
//   - integration: compare reads real report files from a throwaway root
// Dimensions omitted:
//   - behavior: the probe verdict and reproducibility rules are covered by the
//     service test; this file asserts the command's exit code only.
//   - render: output goes through an injected sink and no test asserts its shape.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { registerCodeControlFloorCommand } from '~/src/cli/commands/code-control-floor-command.js';
import { BUILT_IN_PROBES, runFloorBenchmark } from '~/src/services/control/floor-benchmark.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/code-control-floor.test.ts',
  ['a11y', 'integration'],
  [
    {
      dim: 'behavior',
      reason: 'the probe verdict and reproducibility rules are covered by the service test'
    },
    { dim: 'render', reason: 'output goes through an injected sink; no test asserts its shape' }
  ]
);

/** A throwaway root for the report fixtures. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-floor-'));
}

/** Write a report document to a file inside `root` and return its path. */
function writeReport(root: string, name: string, report: unknown): string {
  const filePath = join(root, name);
  writeFileSync(filePath, JSON.stringify(report), 'utf8');
  return filePath;
}

/** The floor command as `peaks code floor`; the sink stays empty on purpose. */
function makeProgram(): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  registerCodeControlFloorCommand(code, {} as never);
  program.exitOverride();
  return program;
}

describe('Scenario: a11y — floor run resolves only for a passing verdict', () => {
  it('when the built-in probes run, should resolve with exit 0', async () => {
    // given: a program with the floor command registered and a throwaway project root
    // when: floor run executes the three built-in probes
    // then: the parse resolves instead of exiting non-zero
    const root = tempRoot();
    const program = makeProgram();

    const result = await program.parseAsync([
      'node',
      'peaks',
      'code',
      'floor',
      'run',
      '--project',
      root
    ]);

    expect(result).toBe(program);
  });
});

describe('Scenario: integration — floor compare judges two report files', () => {
  it('when both report files carry the same probes and outcomes, should resolve', async () => {
    // given: two identical report files written under a throwaway root
    // when: floor compare reads both
    // then: the parse resolves because the floor is reproducible
    const root = tempRoot();
    const report = runFloorBenchmark(BUILT_IN_PROBES);
    const first = writeReport(root, 'first.json', report);
    const second = writeReport(root, 'second.json', report);
    const program = makeProgram();

    await expect(
      program.parseAsync(['node', 'peaks', 'code', 'floor', 'compare', '--a', first, '--b', second])
    ).resolves.toBe(program);
  });

  it('when one report carries an extra probe id, should reject with exit code 2', async () => {
    // given: a report and a copy that adds one probe id to the result set
    // when: floor compare reads both
    // then: the parse rejects with commander's exit code 2
    const root = tempRoot();
    const report = runFloorBenchmark(BUILT_IN_PROBES);
    const extra = {
      ...report,
      total: report.total + 1,
      passed: report.passed + 1,
      results: [
        ...report.results,
        { id: 'extra-probe', statement: 'an extra probe', passed: true, detail: 'extra' }
      ]
    };
    const first = writeReport(root, 'first.json', report);
    const second = writeReport(root, 'second.json', extra);
    const program = makeProgram();

    await expect(
      program.parseAsync(['node', 'peaks', 'code', 'floor', 'compare', '--a', first, '--b', second])
    ).rejects.toMatchObject({ exitCode: 2 });
  });
});
