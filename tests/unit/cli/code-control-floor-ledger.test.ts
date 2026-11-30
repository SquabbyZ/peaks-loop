// tests/unit/cli/code-control-floor-ledger.test.ts
//
// The artifact-ledger tests for `peaks code control floor`: they pin the exact
// output shape of both subcommands (the human lines and the JSON envelope), the
// structural guards that refuse a file which is not a floor report, the
// reproducibility judgement, and the exit code each refusal surfaces.
//
// Dimensions covered:
//   - render: the exact human lines and the JSON envelope of run and compare
//   - behavior: the report-shape guards and the reproducibility rule
//   - integration: every refusal is driven through real files on a temp root
//   - a11y: exit codes, error codes, messages and the registered descriptions

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import { registerCodeControlFloorCommand } from '~/src/cli/commands/code-control-floor-command.js';
import { BUILT_IN_PROBES, runFloorBenchmark } from '~/src/services/control/floor-benchmark.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions('tests/unit/cli/code-control-floor-ledger.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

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
function makeProgram(io: unknown): { program: Command; code: Command } {
  const program = new Command();
  program.exitOverride();
  const code = program.command('code', { hidden: true });
  registerCodeControlFloorCommand(code, io as never);
  return { program, code };
}

/** A throwaway root for the report fixtures. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-floor-ledger-'));
}

/** Write raw bytes to a file inside `root` and return its path. */
function writeRaw(root: string, name: string, content: string): string {
  const filePath = join(root, name);
  writeFileSync(filePath, content, 'utf8');
  return filePath;
}

/** Run one floor command and return the emitted chunks. */
async function runFloorCommand(args: readonly string[]): Promise<string[]> {
  const sink = makeSink();
  const { program } = makeProgram(sink.io);
  await program.parseAsync(['node', 'peaks', 'code', 'floor', ...args]);
  return sink.lines;
}

/** Run one floor command and return the rejection instead of failing the test. */
async function refusalOf(args: readonly string[]): Promise<unknown> {
  const sink = makeSink();
  const { program } = makeProgram(sink.io);
  return program.parseAsync(['node', 'peaks', 'code', 'floor', ...args]).then(
    () => null,
    (error: unknown) => error
  );
}

/** A two-report pair written from the same built-in run, so it is reproducible. */
function identicalPair(root: string): { a: string; b: string } {
  const report = runFloorBenchmark(BUILT_IN_PROBES);
  const body = JSON.stringify(report);
  return { a: writeRaw(root, 'a.json', body), b: writeRaw(root, 'b.json', body) };
}

describe('Scenario: render — floor run prints the probe lines and the envelope', () => {
  it('when the built-in probes run, should print one pass line per probe then the verdict', async () => {
    // given: a recording sink and a throwaway project root
    // when: floor run executes the built-in probes without --json
    // then: the single emitted chunk is the sorted probe lines plus verdict=pass
    const root = tempRoot();

    const lines = await runFloorCommand(['run', '--project', root]);

    expect(lines).toEqual([
      [
        'pass promotion-rejects-duplicate-support evaluatePromotion refused a duplicated supporting ticket with DUPLICATE_SUPPORT',
        'pass replay-reports-unmeasured-on-empty-facts replayCriterion reported measured=false for an empty fact set',
        'pass slice-declaration-rejects-missing-discovery-point validateSliceDeclaration refused an execution slice without a discovery point',
        'verdict=pass',
        ''
      ].join('\n')
    ]);
  });

  it('when run is asked for json, should emit the ok envelope carrying the report', async () => {
    // given: a recording sink and a throwaway project root
    // when: floor run executes with --json
    // then: the chunk parses to an ok envelope with the whole report and verdict
    const root = tempRoot();

    const lines = await runFloorCommand(['run', '--project', root, '--json']);

    expect(lines).toHaveLength(1);
    const envelope = JSON.parse(lines[0] as string);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'code.control.floor.run',
      warnings: [],
      nextActions: []
    });
    expect(envelope.data).toMatchObject({
      total: 3,
      passed: 3,
      failed: 0,
      verdict: 'pass'
    });
    expect(envelope.data.results).toHaveLength(3);
  });

  it('when two identical reports are compared, should print reproducible: true', async () => {
    // given: two report files written from the same built-in run
    // when: floor compare reads both without --json
    // then: the single emitted chunk is the reproducible line
    const root = tempRoot();
    const { a, b } = identicalPair(root);

    const lines = await runFloorCommand(['compare', '--a', a, '--b', b]);

    expect(lines).toEqual(['reproducible: true\n']);
  });

  it('when compare is asked for json, should emit the ok envelope carrying reproducible', async () => {
    // given: two report files written from the same built-in run
    // when: floor compare reads both with --json
    // then: the chunk parses to an ok envelope whose data is reproducible: true
    const root = tempRoot();
    const { a, b } = identicalPair(root);

    const lines = await runFloorCommand(['compare', '--a', a, '--b', b, '--json']);

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] as string)).toEqual({
      ok: true,
      command: 'code.control.floor.compare',
      data: { reproducible: true },
      warnings: [],
      nextActions: []
    });
  });
});

describe('Scenario: behavior — a document that is not a floor report is refused', () => {
  it('when the results field is not an array, should refuse with exit code 2', async () => {
    // given: a report file whose results is an object rather than an array
    // when: floor compare reads it
    // then: it refuses before any comparison, naming the file
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', JSON.stringify({ results: {} }));
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_REPORT_UNREADABLE',
      message: `not a floor report: ${bad}`
    });
  });

  it('when the json root is null, should refuse with exit code 2', async () => {
    // given: a report file whose root value is null
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code rather than comparing
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', 'null');
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({ exitCode: 2, code: 'FLOOR_REPORT_UNREADABLE' });
    expect((error as { message: string }).message).toBe(`not a floor report: ${bad}`);
  });

  it('when the json root is a scalar, should refuse with exit code 2', async () => {
    // given: a report file whose root value is a number
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code rather than comparing
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', '42');
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_REPORT_UNREADABLE',
      message: `not a floor report: ${bad}`
    });
  });

  it('when one result entry is null, should refuse with exit code 2', async () => {
    // given: a report whose results array holds a null entry
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code rather than comparing
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', JSON.stringify({ results: [null] }));
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_REPORT_UNREADABLE',
      message: `not a floor report: ${bad}`
    });
  });

  it('when one result entry is a string, should refuse with exit code 2', async () => {
    // given: a report whose results array holds a string entry
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code rather than comparing
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', JSON.stringify({ results: ['probe-a'] }));
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({ exitCode: 2, code: 'FLOOR_REPORT_UNREADABLE' });
  });

  it('when a result entry has no id, should refuse with exit code 2', async () => {
    // given: a report whose only result entry carries passed but no id
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code rather than comparing
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', JSON.stringify({ results: [{ passed: true }] }));
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({ exitCode: 2, code: 'FLOOR_REPORT_UNREADABLE' });
  });

  it('when a result entry has a non-string id, should refuse with exit code 2', async () => {
    // given: a report whose only result entry carries a numeric id
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code rather than comparing
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', JSON.stringify({ results: [{ id: 1, passed: true }] }));
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({ exitCode: 2, code: 'FLOOR_REPORT_UNREADABLE' });
  });

  it('when a result entry has a non-boolean passed, should refuse with exit code 2', async () => {
    // given: a report whose only result entry carries passed: "yes"
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code rather than comparing
    const root = tempRoot();
    const bad = writeRaw(
      root,
      'bad.json',
      JSON.stringify({ results: [{ id: 'probe-a', passed: 'yes' }] })
    );
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({ exitCode: 2, code: 'FLOOR_REPORT_UNREADABLE' });
  });
});

describe('Scenario: integration — compare reads real report files', () => {
  it('when a report file does not exist, should refuse with the cannot-read message', async () => {
    // given: a missing report path and a valid peer report
    // when: floor compare reads the missing file first
    // then: it refuses with the unreadable-report code and names the path
    const root = tempRoot();
    const missing = join(root, 'missing.json');
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', missing, '--b', b]);

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_REPORT_UNREADABLE',
      message: `cannot read floor report: ${missing}`
    });
  });

  it('when a report file is not json, should refuse with the cannot-read message', async () => {
    // given: a report file holding non-json bytes
    // when: floor compare reads it
    // then: it refuses with the unreadable-report code and names the path
    const root = tempRoot();
    const bad = writeRaw(root, 'bad.json', 'not json at all');
    const { b } = identicalPair(root);

    const error = await refusalOf(['compare', '--a', bad, '--b', b]);

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_REPORT_UNREADABLE',
      message: `cannot read floor report: ${bad}`
    });
  });

  it('when one probe outcome flips, should refuse with the not-reproducible code', async () => {
    // given: two same-listing reports whose only difference is one flipped outcome
    // when: floor compare reads both
    // then: it refuses with the not-reproducible code and its exact message
    const root = tempRoot();
    const report = runFloorBenchmark(BUILT_IN_PROBES);
    const flipped = {
      ...report,
      results: report.results.map((entry, index) =>
        index === 0 ? { ...entry, passed: !entry.passed } : entry
      )
    };
    const a = writeRaw(root, 'a.json', JSON.stringify(report));
    const b = writeRaw(root, 'b.json', JSON.stringify(flipped));

    const error = await refusalOf(['compare', '--a', a, '--b', b]);

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_NOT_REPRODUCIBLE',
      message: 'the two floor reports do not describe the same floor'
    });
  });

  it('when the same ids arrive in a different order, should still be reproducible', async () => {
    // given: two reports that cover the same ids and outcomes in reverse order
    // when: floor compare reads both
    // then: the judgement is order-independent and compare resolves
    const root = tempRoot();
    const report = runFloorBenchmark(BUILT_IN_PROBES);
    const reversed = { ...report, results: [...report.results].reverse() };
    const a = writeRaw(root, 'a.json', JSON.stringify(report));
    const b = writeRaw(root, 'b.json', JSON.stringify(reversed));

    const lines = await runFloorCommand(['compare', '--a', a, '--b', b]);

    expect(lines).toEqual(['reproducible: true\n']);
  });

  it('when the two reports cover different id sets, should refuse', async () => {
    // given: two reports of equal size whose id sets differ by one probe
    // when: floor compare reads both
    // then: it refuses with the not-reproducible code
    const root = tempRoot();
    const report = runFloorBenchmark(BUILT_IN_PROBES);
    const other = {
      ...report,
      results: report.results.map((entry, index) =>
        index === 0 ? { ...entry, id: 'a-different-probe' } : entry
      )
    };
    const a = writeRaw(root, 'a.json', JSON.stringify(report));
    const b = writeRaw(root, 'b.json', JSON.stringify(other));

    const error = await refusalOf(['compare', '--a', a, '--b', b]);

    expect(error).toMatchObject({ exitCode: 2, code: 'FLOOR_NOT_REPRODUCIBLE' });
  });

  it('when both reports are empty, should be reproducible', async () => {
    // given: two report files whose results arrays are both empty
    // when: floor compare reads both
    // then: the empty id sets match and compare resolves
    const root = tempRoot();
    const a = writeRaw(root, 'a.json', JSON.stringify({ results: [] }));
    const b = writeRaw(root, 'b.json', JSON.stringify({ results: [] }));

    const lines = await runFloorCommand(['compare', '--a', a, '--b', b]);

    expect(lines).toEqual(['reproducible: true\n']);
  });
});

describe('Scenario: integration — a fresh import keeps the pinned refusal', () => {
  it('when the module is imported after a reset, should refuse an unreadable report', async () => {
    // given: a missing report path and a valid peer report
    // when: the module registry is cleared and the freshly imported command runs compare
    // then: the refusal still carries the pinned code and the cannot-read message
    vi.resetModules();
    const fresh = await import('~/src/cli/commands/code-control-floor-command.js');
    const root = tempRoot();
    const missing = join(root, 'missing.json');
    const { b } = identicalPair(root);
    const sink = makeSink();
    const program = new Command();
    program.exitOverride();
    const code = program.command('code', { hidden: true });
    fresh.registerCodeControlFloorCommand(code, sink.io as never);

    const error = await program
      .parseAsync(['node', 'peaks', 'code', 'floor', 'compare', '--a', missing, '--b', b])
      .then(
        () => null,
        (rejection: unknown) => rejection
      );

    expect(error).toMatchObject({
      exitCode: 2,
      code: 'FLOOR_REPORT_UNREADABLE',
      message: `cannot read floor report: ${missing}`
    });
  });
});

describe('Scenario: a11y — the command advertises and enforces its surface', () => {
  it('when the group is registered, should expose the floor command and its subcommands', () => {
    // given: a program with the floor group registered
    // when: the registered command tree is inspected
    // then: every description is the one the help text shows
    const { code } = makeProgram({});
    const floor = code.commands.find((command) => command.name() === 'floor');
    expect(floor?.description()).toBe('Run the capability-floor benchmark and compare two reports');
    const run = floor?.commands.find((command) => command.name() === 'run');
    expect(run?.description()).toBe('Run the built-in probes; exit 0 only for a passing verdict');
    expect(run?.options.find((option) => option.long === '--project')?.description).toBe(
      'project root'
    );
    const compare = floor?.commands.find((command) => command.name() === 'compare');
    expect(compare?.description()).toBe(
      'Compare two saved floor reports; exit 0 only when reproducible'
    );
    expect(compare?.options.find((option) => option.long === '--a')?.description).toBe(
      'first floor report file'
    );
    expect(compare?.options.find((option) => option.long === '--b')?.description).toBe(
      'second floor report file'
    );
  });

  it('when floor run omits the required project, should refuse to parse', async () => {
    // given: a program with the floor command registered
    // when: floor run is parsed without --project
    // then: commander refuses before the action runs
    const error = await refusalOf(['run']);

    expect(error).toMatchObject({ code: 'commander.missingMandatoryOptionValue' });
  });

  it('when floor compare omits the second report, should refuse to parse', async () => {
    // given: a program with the floor command registered
    // when: floor compare is parsed with only --a
    // then: commander refuses before the action runs
    const error = await refusalOf(['compare', '--a', 'only-one.json']);

    expect(error).toMatchObject({ code: 'commander.missingMandatoryOptionValue' });
  });
});
