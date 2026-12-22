// tests/unit/cli/commands/design-diff-command-branches.test.ts
//
// Branch coverage for `peaks design diff`: every option-parsing refusal arm
// (threshold, grid dimensions, fit), the default-directory escape refusal, the
// write-failure catch, the dimension-mismatch comparison refusal and the
// Commander action itself.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { rgbPng } from '../../design/_png-bytes.js';

const control = vi.hoisted(() => ({ forceOutside: false }));

vi.mock('../../../../src/services/design/screenshot-inventory.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/design/screenshot-inventory.js')
    >();
  return {
    ...actual,
    resolveInsideProject: (root: string, raw: string): string | null => {
      if (control.forceOutside) return null;
      return actual.resolveInsideProject(root, raw);
    }
  };
});

import {
  registerDesignDiffCommand,
  runDesignDiff
} from '../../../../src/cli/commands/design-diff-command.js';

declareDimensions('tests/unit/cli/commands/design-diff-command-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.forceOutside = false;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.forceOutside = false;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-design-diff-branches-'));
  roots.push(root);
  return root;
}

function writePage(
  root: string,
  name: string,
  options: { width?: number; height?: number; blockX?: number } = {}
): string {
  const width = options.width ?? 40;
  const height = options.height ?? 20;
  const blockX = options.blockX ?? 0;
  writeFileSync(
    join(root, name),
    rgbPng({
      width,
      height,
      pixel: (x, y) => {
        const inside = x >= blockX && x < blockX + 4 && y < 4;
        return inside ? [0, 0, 0] : [255, 255, 255];
      }
    })
  );
  return name;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(render) the Commander action and parsed options', () => {
  it('when the command runs with valid options, should accept threshold, grid and fit', async () => {
    // given: two real PNGs and an explicit threshold, grid and fit
    // when: design diff runs through the registered Commander subcommand
    // then: the envelope is ok and reports the parsed fit and grid regions
    const root = makeRoot();
    const expected = writePage(root, 'expected.png', { blockX: 0 });
    const actual = writePage(root, 'actual.png', { blockX: 2 });
    const { io, captured } = makeCapturedIo();
    const command = new Command('design');
    command.exitOverride();
    registerDesignDiffCommand(command, io);
    await command.parseAsync(
      [
        'diff',
        '--project',
        root,
        '--expected',
        expected,
        '--actual',
        actual,
        '--out',
        'design/out',
        '--threshold',
        '0.5',
        '--grid',
        '4x2',
        '--fit',
        'actual',
        '--json'
      ],
      { from: 'user' }
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.diff');
    expect(envelope.data.threshold).toBe(0.5);
    expect(envelope.data.fit).toBe('actual');
    expect(envelope.data.regions).toHaveLength(8);
    expect(process.exitCode).toBe(0);
  });

  it('when threshold is a boundary value, should accept zero and one', async () => {
    // given: two pages and threshold spellings 0, 1 and 0.5
    // when: design diff runs for each value
    // then: every value parses and is recorded in the measured result
    const root = makeRoot();
    const expected = writePage(root, 'expected.png', { blockX: 0 });
    const actual = writePage(root, 'actual.png', { blockX: 10 });
    for (const threshold of ['0', '1', '0.5']) {
      process.exitCode = 0;
      const { io, captured } = makeCapturedIo();
      await runDesignDiff(
        { project: root, expected, actual, out: 'design/out', threshold, json: true },
        io
      );
      const envelope = envelopeOf(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.data.threshold).toBe(Number(threshold));
    }
  });
});

describe('(behavior) option parsing refusals', () => {
  it('when threshold is malformed or out of range, should refuse each spelling', async () => {
    // given: empty, whitespace, non-numeric, negative and above-one thresholds
    // when: design diff runs for each value
    // then: every spelling is refused before any file is read and exits 2
    const root = makeRoot();
    for (const threshold of ['', '   ', 'not-a-number', '-0.1', '1.5']) {
      process.exitCode = 0;
      const { io, captured } = makeCapturedIo();
      await runDesignDiff(
        { project: root, expected: 'a.png', actual: 'b.png', threshold, json: true },
        io
      );
      const envelope = envelopeOf(captured);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('DESIGN_DIFF_USAGE');
      expect(String(envelope.message)).toContain('Invalid diff options');
      expect(process.exitCode).toBe(2);
    }
  });

  it('when grid names non-positive or unsafe dimensions, should refuse each spelling', async () => {
    // given: malformed grids and grids with zero or unsafe integer dimensions
    // when: design diff runs for each spelling
    // then: each is refused with the usage code and no comparison runs
    const root = makeRoot();
    const grids = ['wide', '0x2', '2x0', '99999999999999999999x2', '2x99999999999999999999'];
    for (const grid of grids) {
      process.exitCode = 0;
      const { io, captured } = makeCapturedIo();
      await runDesignDiff(
        { project: root, expected: 'a.png', actual: 'b.png', grid, json: true },
        io
      );
      const envelope = envelopeOf(captured);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('DESIGN_DIFF_USAGE');
      expect(process.exitCode).toBe(2);
    }
  });

  it('when fit is unknown, should refuse in text mode on stderr', async () => {
    // given: an unknown --fit value and no --json flag
    // when: design diff runs
    // then: stdout stays empty, stderr carries the usage refusal and exit is 2
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected: 'a.png', actual: 'b.png', fit: 'bogus' }, io);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('DESIGN_DIFF_USAGE: Invalid diff options');
    expect(process.exitCode).toBe(2);
  });
});

describe('(integration) comparison and output refusals', () => {
  it('when the default output directory escapes the project, should name default in the refusal', async () => {
    // given: the containment check refusing the default dated directory
    // when: design diff runs without --out
    // then: the usage refusal names the default output and exits 2
    control.forceOutside = true;
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected: 'a.png', actual: 'b.png', json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('DESIGN_DIFF_USAGE');
    expect(envelope.message).toBe('The output directory escapes the project root: default');
    expect(process.exitCode).toBe(2);
  });

  it('when the two PNGs differ in size under fit none, should report the dimensions refusal', async () => {
    // given: a 20x10 expected page and a 30x10 actual page
    // when: design diff runs without a fit mode
    // then: the comparison refuses with DESIGN_DIFF_DIMENSIONS and writes nothing
    const root = makeRoot();
    const expected = writePage(root, 'expected.png', { width: 20, height: 10 });
    const actual = writePage(root, 'actual.png', { width: 30, height: 10 });
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected, actual, out: 'design/out', json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_DIFF_DIMENSIONS');
    expect(process.exitCode).toBe(2);
    expect(existsSync(join(root, 'design'))).toBe(false);
  });

  it('when the output directory cannot be created, should report DESIGN_DIFF_WRITE', async () => {
    // given: an --out path whose parent component is an existing file
    // when: design diff runs with two valid pages
    // then: the write failure is a refusal with exit 2 and no result file
    const root = makeRoot();
    const expected = writePage(root, 'expected.png', { blockX: 0 });
    const actual = writePage(root, 'actual.png', { blockX: 10 });
    writeFileSync(join(root, 'blocker'), 'x', 'utf8');
    const { io, captured } = makeCapturedIo();
    await runDesignDiff({ project: root, expected, actual, out: 'blocker/out', json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_DIFF_WRITE');
    expect(String(envelope.message).length).toBeGreaterThan(0);
    expect(process.exitCode).toBe(2);
    expect(existsSync(join(root, 'blocker', 'out'))).toBe(false);
  });
});
