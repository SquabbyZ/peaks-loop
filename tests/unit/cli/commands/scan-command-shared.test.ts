// tests/unit/cli/commands/scan-command-shared.test.ts
//
// Shared plumbing for the `peaks scan` subcommands: the option parsers
// Commander hands to option-processing callbacks and the format-aware report
// writer (`emitScanReport`).
//
// Dimensions covered: render, behavior, a11y. Integration is covered via the
// process stdout/stderr write seams that `emitScanReport` owns.

import { InvalidArgumentError } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  emitScanReport,
  parseKarpathyScope,
  parseNonNegativeIntOption,
  parseOptionalNonNegativeInt,
  parseOrphanScope,
  parsePositiveInt,
  parseRequestType,
  parseScanOutputFormat,
  type ScanReportOutput
} from '../../../../src/cli/commands/scan-command-shared.js';

declareDimensions('tests/unit/cli/commands/scan-command-shared.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('behavior — integer option parsers', () => {
  it('when parsePositiveInt receives missing, malformed, zero or unsafe input, should fall back', () => {
    // given: a fallback value and several invalid option strings
    // when: parsePositiveInt evaluates each one
    // then: every invalid input returns the fallback
    expect(parsePositiveInt(undefined, 7)).toBe(7);
    expect(parsePositiveInt('abc', 7)).toBe(7);
    expect(parsePositiveInt('0', 7)).toBe(7);
    expect(parsePositiveInt('9007199254740993', 7)).toBe(7);
  });

  it('when parsePositiveInt receives a positive integer, should return it as a number', () => {
    // given: the string form of a positive integer
    // when: parsePositiveInt parses it
    // then: the numeric value is returned
    expect(parsePositiveInt('42', 7)).toBe(42);
  });

  it('when parseOptionalNonNegativeInt receives a non-negative integer, should return it', () => {
    // given: the strings "0" and "12"
    // when: parseOptionalNonNegativeInt parses each
    // then: zero and twelve are returned as numbers
    expect(parseOptionalNonNegativeInt('0')).toBe(0);
    expect(parseOptionalNonNegativeInt('12')).toBe(12);
  });

  it('when parseOptionalNonNegativeInt receives undefined or a non-digit string, should return undefined', () => {
    // given: undefined, "abc" and "-1"
    // when: parseOptionalNonNegativeInt parses each
    // then: all three yield undefined
    expect(parseOptionalNonNegativeInt(undefined)).toBeUndefined();
    expect(parseOptionalNonNegativeInt('abc')).toBeUndefined();
    expect(parseOptionalNonNegativeInt('-1')).toBeUndefined();
  });
});

describe('behavior — enum option parsers', () => {
  it('when parseRequestType receives a valid type, should return it unchanged', () => {
    // given: a known request type
    // when: parseRequestType parses it
    // then: the same value is returned
    expect(parseRequestType('feature')).toBe('feature');
  });

  it('when parseRequestType receives an unknown type, should throw InvalidArgumentError', () => {
    // given: an unknown request type token
    // when: parseRequestType parses it
    // then: it throws with the accepted values listed
    expect(() => parseRequestType('nope')).toThrow(InvalidArgumentError);
    expect(() => parseRequestType('nope')).toThrow(/must be one of feature, bugfix, refactor/);
  });

  it('when parseScanOutputFormat receives md or json, should accept only those values', () => {
    // given: the two valid formats and one invalid token
    // when: parseScanOutputFormat parses each
    // then: md and json pass and xml throws
    expect(parseScanOutputFormat('md')).toBe('md');
    expect(parseScanOutputFormat('json')).toBe('json');
    expect(() => parseScanOutputFormat('xml')).toThrow(InvalidArgumentError);
    expect(() => parseScanOutputFormat('xml')).toThrow('must be md or json');
  });

  it('when parseNonNegativeIntOption receives digits it should accept, otherwise throw', () => {
    // given: a digit string and a negative string
    // when: parseNonNegativeIntOption parses each
    // then: digits parse to a number and the negative throws
    expect(parseNonNegativeIntOption('15')).toBe(15);
    expect(() => parseNonNegativeIntOption('-3')).toThrow(InvalidArgumentError);
  });

  it('when parseOrphanScope receives valid scopes or an invalid one, should accept only valid', () => {
    // given: all three valid scopes and one invalid token
    // when: parseOrphanScope parses each
    // then: valid values pass and the invalid one throws
    expect(parseOrphanScope('working-tree')).toBe('working-tree');
    expect(parseOrphanScope('git-diff')).toBe('git-diff');
    expect(parseOrphanScope('all')).toBe('all');
    expect(() => parseOrphanScope('none')).toThrow(InvalidArgumentError);
  });

  it('when parseKarpathyScope receives valid scopes or an invalid one, should accept only valid', () => {
    // given: both valid scopes and the git-diff token that is invalid here
    // when: parseKarpathyScope parses each
    // then: working-tree and all pass while git-diff throws
    expect(parseKarpathyScope('working-tree')).toBe('working-tree');
    expect(parseKarpathyScope('all')).toBe('all');
    expect(() => parseKarpathyScope('git-diff')).toThrow(InvalidArgumentError);
  });
});

describe('render — emitScanReport format branches', () => {
  function spyStd(): { out: string[]; err: string[] } {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      out.push(String(chunk));
      return true;
    }) as never);
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
      err.push(String(chunk));
      return true;
    }) as never);
    return { out, err };
  }

  it('when format is json without --json, should write the bare JSON report to stdout', () => {
    // given: a report and a renderMarkdown thunk that must stay lazy
    // when: emitScanReport runs
    // then: the raw report goes to stdout and markdown is never rendered
    const { io, captured } = makeCapturedIo();
    const std = spyStd();
    const renderMarkdown = vi.fn(() => 'SHOULD NOT RENDER');
    const output: ScanReportOutput = {
      command: 'scan.api-surface',
      format: 'json',
      json: undefined,
      report: { answer: 42 },
      nextActions: ['next'],
      renderMarkdown
    };

    emitScanReport(io, output);

    expect(std.out.join('')).toBe(`${JSON.stringify({ answer: 42 }, null, 2)}\n`);
    expect(renderMarkdown).not.toHaveBeenCalled();
    expect(captured.text()).toBe('');
  });

  it('when format is json with --json, should print the ok envelope to io', () => {
    // given: format json and json true
    // when: emitScanReport runs
    // then: the envelope carries data and nextActions and markdown stays lazy
    const { io, captured } = makeCapturedIo();
    const renderMarkdown = vi.fn(() => 'SHOULD NOT RENDER');
    const output: ScanReportOutput = {
      command: 'scan.orphan',
      format: 'json',
      json: true,
      report: { count: 2 },
      nextActions: ['fix orphans'],
      renderMarkdown
    };

    emitScanReport(io, output);

    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      command: string;
      data: unknown;
      nextActions: string[];
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('scan.orphan');
    expect(envelope.data).toEqual({ count: 2 });
    expect(envelope.nextActions).toEqual(['fix orphans']);
    expect(renderMarkdown).not.toHaveBeenCalled();
  });

  it('when markdown mode with --json, should wrap markdown and report in an envelope', () => {
    // given: no format, json true and a markdown renderer
    // when: emitScanReport runs
    // then: the data carries both markdown and report
    const { io, captured } = makeCapturedIo();
    const renderMarkdown = vi.fn(() => '# Report');
    const output: ScanReportOutput = {
      command: 'scan.karpathy',
      format: undefined,
      json: true,
      report: { score: 1 },
      nextActions: ['act'],
      renderMarkdown
    };

    emitScanReport(io, output);

    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { markdown: string; report: unknown };
      nextActions: string[];
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual({ markdown: '# Report', report: { score: 1 } });
    expect(envelope.nextActions).toEqual(['act']);
    expect(renderMarkdown).toHaveBeenCalledTimes(1);
  });

  it('when markdown mode has next actions, should print markdown and the action tail', () => {
    // given: a markdown report with two next actions and no --json
    // when: emitScanReport runs
    // then: markdown lands on stdout and the actions tail on stderr
    const { io } = makeCapturedIo();
    const std = spyStd();
    const output: ScanReportOutput = {
      command: 'scan.api-surface',
      report: { ok: true },
      nextActions: ['one', 'two'],
      renderMarkdown: () => '# Markdown'
    };

    emitScanReport(io, output);

    expect(std.out.join('')).toBe('# Markdown\n');
    expect(std.err.join('')).toBe('\nNext actions:\n  - one\n  - two\n');
  });

  it('when markdown mode has no next actions, should print only markdown', () => {
    // given: a markdown report with zero next actions
    // when: emitScanReport runs
    // then: stderr stays empty
    const { io } = makeCapturedIo();
    const std = spyStd();
    const output: ScanReportOutput = {
      command: 'scan.orphan',
      report: { ok: true },
      nextActions: [],
      renderMarkdown: () => 'plain'
    };

    emitScanReport(io, output);

    expect(std.out.join('')).toBe('plain\n');
    expect(std.err.join('')).toBe('');
  });
});
