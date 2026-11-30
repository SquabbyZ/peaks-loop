// tests/unit/cli/code-control-floor-verdict.test.ts
//
// The refusal arms of `peaks code control floor run` that depend on a verdict
// the built-in probes cannot produce on a healthy tree: a probe that fails or a
// registry too small to be evidence. `runFloorBenchmark` is replaced through a
// hoisted box so the real command, the real exit path and the real emitter run
// against a report the test controls.
//
// Dimensions covered:
//   - render: the failing probe line and the emitted envelope for a fail verdict
//   - behavior: the verdict-to-exit-code rule
//   - a11y: the exit code, error code and message of the refusal
// Dimensions omitted:
//   - integration: the command reads no file on this path; the file boundary is
//     covered by code-control-floor-ledger.test.ts.

import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import type { FloorReport } from '~/src/services/control/floor-benchmark.js';
import { declareDimensions } from '../_setup/4dim-template.js';

const forced = vi.hoisted(() => ({ report: null as FloorReport | null }));

vi.mock('~/src/services/control/floor-benchmark.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/src/services/control/floor-benchmark.js')>();
  return {
    ...actual,
    runFloorBenchmark: (probes: Parameters<typeof actual.runFloorBenchmark>[0]) =>
      forced.report ?? actual.runFloorBenchmark(probes)
  };
});

const { registerCodeControlFloorCommand } =
  await import('~/src/cli/commands/code-control-floor-command.js');

declareDimensions(
  'tests/unit/cli/code-control-floor-verdict.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'the command reads no file on this path; the file boundary is covered by the ledger test'
    }
  ]
);

type Sink = { readonly lines: string[]; readonly io: { stdout: (text: string) => void } };

/** A sink that records every emitted chunk so the output shape is observable. */
function makeSink(): Sink {
  const lines: string[] = [];
  return {
    lines,
    io: {
      stdout: (text: string) => {
        lines.push(text);
      }
    }
  };
}

/** The floor command group registered on a throwaway `code` parent. */
function makeProgram(io: unknown): Command {
  const program = new Command();
  program.exitOverride();
  const code = program.command('code', { hidden: true });
  registerCodeControlFloorCommand(code, io as never);
  return program;
}

/** A report whose single probe failed, so the verdict is fail. */
function failingReport(): FloorReport {
  return {
    total: 1,
    passed: 0,
    failed: 1,
    results: [
      {
        id: 'probe-fails',
        statement: 'a probe that fails',
        passed: false,
        detail: 'the rule it names did not hold'
      }
    ],
    verdict: 'fail'
  };
}

/** A report with no failed probe and too few probes to be evidence. */
function insufficientReport(): FloorReport {
  return {
    total: 1,
    passed: 1,
    failed: 0,
    results: [
      {
        id: 'probe-passes',
        statement: 'a probe that passes',
        passed: true,
        detail: 'the rule it names held'
      }
    ],
    verdict: 'insufficient-evidence'
  };
}

describe('Scenario: render — a non-passing run still prints what happened first', () => {
  it('when a probe failed, should print the fail line and the fail verdict', async () => {
    // given: a forced report carrying one failed probe
    // when: floor run executes without --json
    // then: the emitted chunk marks the probe fail and the verdict fail
    forced.report = failingReport();
    const sink = makeSink();

    await makeProgram(sink.io)
      .parseAsync(['node', 'peaks', 'code', 'floor', 'run', '--project', '.'])
      .catch(() => undefined);

    expect(sink.lines).toEqual(['fail probe-fails the rule it names did not hold\nverdict=fail\n']);
  });

  it('when run is asked for json and a probe failed, should emit the fail report first', async () => {
    // given: a forced report carrying one failed probe
    // when: floor run executes with --json
    // then: the emitted envelope carries the fail verdict before the refusal
    forced.report = failingReport();
    const sink = makeSink();

    await makeProgram(sink.io)
      .parseAsync(['node', 'peaks', 'code', 'floor', 'run', '--project', '.', '--json'])
      .catch(() => undefined);

    expect(sink.lines).toHaveLength(1);
    const envelope = JSON.parse(sink.lines[0] as string);
    expect(envelope).toMatchObject({ ok: true, command: 'code.control.floor.run' });
    expect(envelope.data).toMatchObject({ total: 1, passed: 0, failed: 1, verdict: 'fail' });
  });
});

describe('Scenario: behavior — a non-passing verdict is a refusal', () => {
  it('when the verdict is fail, should reject with the not-pass code', async () => {
    // given: a forced report whose verdict is fail
    // when: floor run executes
    // then: the parse rejects with exit code 2 and the not-pass code
    forced.report = failingReport();
    const sink = makeSink();

    const error = await makeProgram(sink.io)
      .parseAsync(['node', 'peaks', 'code', 'floor', 'run', '--project', '.'])
      .then(
        () => null,
        (rejection: unknown) => rejection
      );

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_BENCHMARK_NOT_PASS',
      message: 'floor benchmark verdict is fail'
    });
  });
});

describe('Scenario: a11y — an undersized registry is not a passing floor', () => {
  it('when the verdict is insufficient-evidence, should reject with the not-pass code', async () => {
    // given: a forced report with one passing probe and too few to be evidence
    // when: floor run executes with --json
    // then: the parse rejects with exit code 2 naming the verdict
    forced.report = insufficientReport();
    const sink = makeSink();

    const error = await makeProgram(sink.io)
      .parseAsync(['node', 'peaks', 'code', 'floor', 'run', '--project', '.', '--json'])
      .then(
        () => null,
        (rejection: unknown) => rejection
      );

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_BENCHMARK_NOT_PASS',
      message: 'floor benchmark verdict is insufficient-evidence'
    });
    expect(sink.lines).toHaveLength(1);
  });
});
