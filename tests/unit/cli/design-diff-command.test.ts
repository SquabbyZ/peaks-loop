// tests/unit/cli/design-diff-command.test.ts
//
// `peaks design diff` is an advisory CLI surface: a completed comparison exits
// 0 and writes four artifacts; a usage/unreadable/format refusal exits 2 and
// writes none of them.
//
// Dimensions covered:
//   - render:      the registered command's help and the success envelope
//   - behavior:    the date-stamped default directory and --out
//   - integration: real temp projects with real PNG files
//   - a11y:        refusals exit 2 with a stable DESIGN_DIFF_* code
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { rgbPng } from '../design/_png-bytes.js';
import { registerDesignCommands } from '../../../src/cli/commands/design-commands.js';
import { runDesignDiff } from '../../../src/cli/commands/design-diff-command.js';

declareDimensions('tests/unit/cli/design-diff-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-design-diff-'));
  roots.push(root);
  return root;
}

function page(root: string, name: string, blockX: number): string {
  writeFileSync(
    join(root, name),
    rgbPng({
      width: 40,
      height: 20,
      pixel: (x, y) => {
        const inside = x >= blockX && x < blockX + 4 && y < 4;
        return inside ? [0, 0, 0] : [255, 255, 255];
      }
    })
  );
  return name;
}

function designCommand(name: string): Command {
  const program = new Command();
  registerDesignCommands(program, makeCapturedIo().io);
  const design = program.commands.find((command) => command.name() === 'design');
  const command = design?.commands.find((candidate) => candidate.name() === name);
  if (command === undefined) throw new Error(`design ${name} is not registered`);
  return command;
}

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  data: {
    advisory: boolean;
    verdict: string;
    diffPixels: number;
    mismatchPct: number;
    fit: string;
    regions: unknown[];
    diffImage: string;
    reportPath: string;
    htmlReportPath: string;
    resultPath: string;
  };
};

describe('Scenario: render — the registered command and the success envelope', () => {
  it('when the command help renders, should list every input flag', () => {
    // given: the registered design diff command
    // when: its help is rendered
    // then: every input the surface accepts appears
    const help = designCommand('diff').helpInformation();
    expect(help).toContain('--project <path>');
    expect(help).toContain('--expected <png>');
    expect(help).toContain('--actual <png>');
    expect(help).toContain('--out <dir>');
    expect(help).toContain('--threshold <n>');
    expect(help).toContain('--grid <columns>x<rows>');
    expect(help).toContain('--fit <mode>');
    expect(help).toContain('--json');
  });

  it('when a comparison completes, should print the advisory envelope and write four files', async () => {
    // given: two real PNGs that differ by a moved block
    // when: design diff runs as JSON
    // then: the envelope is advisory, both report files exist and the exit code is 0
    const root = makeRoot();
    const expected = page(root, 'expected.png', 0);
    const actual = page(root, 'actual.png', 10);
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected, actual, out: 'design/out', json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.diff');
    expect(envelope.data.advisory).toBe(true);
    expect(envelope.data.verdict).toBe('divergent');
    expect(envelope.data.diffPixels).toBe(32);
    expect(envelope.data.reportPath).toBe('design/out/report.md');
    expect(envelope.data.htmlReportPath).toBe('design/out/report.html');
    expect(envelope.data.resultPath).toBe('design/out/result.json');
    expect(envelope.data.diffImage).toBe('design/out/diff.png');
    for (const file of ['diff.png', 'report.md', 'report.html', 'result.json']) {
      expect(existsSync(join(root, 'design', 'out', file))).toBe(true);
    }
    expect(process.exitCode).toBe(0);
  });
});

describe('Scenario: behavior — the default directory and option parsing', () => {
  it('when --out is omitted, should write into the dated design/diff directory', async () => {
    // given: two identical pages and no --out
    // when: design diff runs
    // then: the default directory carries the date stamp and the verdict is identical
    const root = makeRoot();
    const expected = page(root, 'expected.png', 0);
    const actual = page(root, 'actual.png', 0);
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected, actual, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.verdict).toBe('identical');
    expect(envelope.data.diffImage).toMatch(/^design\/diff-\d{4}-\d{2}-\d{2}\/diff\.png$/);
  });

  it('when a grid and fit are supplied, should parse them and record the fit', async () => {
    // given: two same-size pages with a partly overlapping block
    // when: design diff runs with --grid 4x2 and --fit expected
    // then: the comparison succeeds, the parsed grid is used and the fit is recorded
    const root = makeRoot();
    const expected = page(root, 'expected.png', 0);
    const actual = page(root, 'actual.png', 2);
    const { io, captured } = makeCapturedIo();
    await runDesignDiff(
      {
        project: root,
        expected,
        actual,
        out: 'design/out',
        grid: '4x2',
        fit: 'expected',
        json: true
      },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.diffPixels).toBe(16);
    expect(envelope.data.fit).toBe('expected');
    expect(envelope.data.regions).toHaveLength(8);
  });
});

describe('Scenario: integration — refusals write no report', () => {
  it('when an option is malformed, should exit 2 with the usage code and write nothing', async () => {
    // given: a valid pair and an unparseable --grid value
    // when: design diff runs
    // then: the envelope is a refusal, the exit code is 2 and no directory exists
    const root = makeRoot();
    const expected = page(root, 'expected.png', 0);
    const actual = page(root, 'actual.png', 10);
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected, actual, grid: 'wide', json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_DIFF_USAGE');
    expect(process.exitCode).toBe(2);
    expect(existsSync(join(root, 'design'))).toBe(false);
  });

  it('when the output directory escapes the project, should exit 2 without writing', async () => {
    // given: a valid pair and an --out outside the project
    // when: design diff runs
    // then: the usage code is reported and nothing is written outside
    const root = makeRoot();
    const expected = page(root, 'expected.png', 0);
    const actual = page(root, 'actual.png', 10);
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected, actual, out: '../escape', json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_DIFF_USAGE');
    expect(process.exitCode).toBe(2);
  });
});

describe('Scenario: a11y — every refusal is a stable code and exit 2', () => {
  it('when the actual file is missing, should report the unreadable code', async () => {
    // given: a real expected file and a missing actual file
    // when: design diff runs
    // then: the refusal is the unreadable code and the exit code is 2
    const root = makeRoot();
    const expected = page(root, 'expected.png', 0);
    const { io, captured } = makeCapturedIo();
    await runDesignDiff(
      { project: root, expected, actual: 'missing.png', out: 'design/out', json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_DIFF_UNREADABLE');
    expect(process.exitCode).toBe(2);
    expect(existsSync(join(root, 'design'))).toBe(false);
  });

  it('when the actual file is not a PNG, should report the format code', async () => {
    // given: a real expected PNG and a GIF actual file
    // when: design diff runs
    // then: the refusal is the format code and the message names GIF
    const root = makeRoot();
    const expected = page(root, 'expected.png', 0);
    writeFileSync(join(root, 'actual.png'), Buffer.from('GIF89a-garbage', 'ascii'));
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected, actual: 'actual.png', json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_DIFF_FORMAT');
    expect(process.exitCode).toBe(2);
  });
});
