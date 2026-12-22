// tests/unit/services/log/logger-branches.test.ts
//
// Branch coverage for the JSONL file logger: filename padding, log-level
// filtering via PEAKS_LOG_LEVEL, lazy directory creation, redaction of
// nested payloads, optional-field serialization, write/parse failure
// swallow paths, date overrides, default-dir resolution and the verbose
// stderr channel.
//
// Dimensions:
//   - behavior:    level filtering, redaction and return values
//   - integration: real temp directories/files and PEAKS_LOG_LEVEL env changes
//   - render:      JSONL line shape and file names
//   - a11y:        operator-facing stderr verbose channel and redacted text

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname as pathDirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const __home = vi.hoisted(() => ({ value: '' }));
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, homedir: () => __home.value };
});

import {
  buildLogFileName,
  dirname,
  maybeWriteStderr,
  readLogEntries,
  resolveLogDir,
  writeLogEntry,
  type LogEntry
} from '../../../../src/services/log/logger.js';

declareDimensions('tests/unit/services/log/logger-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let home: string;
let work: string;
let savedLevel: string | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'peaks-logger-home-'));
  work = mkdtempSync(join(tmpdir(), 'peaks-logger-work-'));
  __home.value = home;
  savedLevel = process.env['PEAKS_LOG_LEVEL'];
  delete process.env['PEAKS_LOG_LEVEL'];
});

afterEach(() => {
  if (savedLevel === undefined) delete process.env['PEAKS_LOG_LEVEL'];
  else process.env['PEAKS_LOG_LEVEL'] = savedLevel;
  __home.value = '';
  rmSync(home, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    ts: '2026-01-01T00:00:00.000Z',
    level: 'info',
    command: 'doctor',
    msg: 'hello',
    ...overrides
  };
}

describe('buildLogFileName, resolveLogDir and dirname re-export', () => {
  it('when given a date, should zero-pad the UTC year month and day', () => {
    // given: an early year with single-digit month and day
    // when: buildLogFileName formats it
    // then: every component is zero-padded
    const early = new Date(0);
    early.setUTCFullYear(7, 0, 5);
    expect(buildLogFileName(early)).toBe('peaks-loop-0007-01-05.log');
    expect(buildLogFileName(new Date(Date.UTC(2026, 11, 22)))).toBe('peaks-loop-2026-12-22.log');
  });

  it('when resolved, should point the log directory at homedir .peaks logs', () => {
    // given: the mocked homedir
    // when: resolveLogDir runs
    // then: it joins homedir with .peaks/logs
    expect(resolveLogDir()).toBe(join(home, '.peaks', 'logs'));
    expect(dirname).toBe(pathDirname);
  });
});

describe('writeLogEntry — redaction and field serialization', () => {
  it('when writing to the default dir, should create it lazily and redact line and payload', () => {
    // given: no log dir yet and an entry carrying secrets in msg and nested data
    // when: writeLogEntry runs with a pinned clock
    // then: the entry lands in the UTC-dated file with secrets redacted
    const now = new Date('2026-12-22T10:00:00.000Z');
    const rawEntry = {
      level: 'info',
      command: 'doctor',
      msg: 'Authorization: Bearer abcdefgh12345 api_key=supersecret12345',
      sessionId: 'sid-1',
      version: '5.1.33',
      batchId: 'batch-1',
      data: {
        apiKey: 'plain',
        nested: { password: 'x', safe: 'value' },
        list: [`ghp_${'a'.repeat(20)}`, { token: 't' }],
        auth: `sk-${'b'.repeat(20)}`,
        num: 5,
        nil: null,
        short: 'ok'
      }
    } as unknown as LogEntry;

    const written = writeLogEntry(rawEntry, { now: () => now });

    expect(written).toBe(join(home, '.peaks', 'logs', 'peaks-loop-2026-12-22.log'));
    const lines = readFileSync(written as string, 'utf8')
      .trim()
      .split('\n');
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] as string) as LogEntry;
    expect(parsed.ts).toBe(now.toISOString());
    expect(parsed.msg).toContain('Bearer <redacted>');
    expect(parsed.msg).toContain('api_key=<redacted>');
    expect(parsed.msg).not.toContain('supersecret12345');
    expect(parsed.sessionId).toBe('sid-1');
    expect(parsed.version).toBe('5.1.33');
    expect(parsed.batchId).toBe('batch-1');
    expect(parsed.data).toEqual({
      apiKey: '<redacted>',
      nested: { password: '<redacted>', safe: 'value' },
      list: ['<redacted>', { token: '<redacted>' }],
      auth: '<redacted>',
      num: 5,
      nil: null,
      short: 'ok'
    });
  });

  it('when optional fields are absent, should omit them and keep the provided ts', () => {
    // given: an entry with an explicit ts and no sessionId, version, batchId or data
    // when: writeLogEntry serializes it
    // then: only the required fields plus ts appear on disk
    const written = writeLogEntry(entry({ ts: '2020-01-01T00:00:00.000Z' }), {
      dirOverride: work
    });

    const parsed = JSON.parse(readFileSync(written as string, 'utf8').trim()) as LogEntry;
    expect(parsed).toEqual({
      ts: '2020-01-01T00:00:00.000Z',
      level: 'info',
      command: 'doctor',
      msg: 'hello'
    });
    expect('sessionId' in parsed).toBe(false);
    expect('data' in parsed).toBe(false);
  });

  it('when dateOverride is set, should name the file by it while ts follows the clock', () => {
    // given: dateOverride 2026-01-02 and a now clock in March
    // when: writeLogEntry runs without an explicit entry ts
    // then: the filename uses the override and the ts uses the clock
    const rawEntry = { level: 'info', command: 'c', msg: 'm' } as unknown as LogEntry;
    const written = writeLogEntry(rawEntry, {
      dirOverride: work,
      dateOverride: '2026-01-02',
      now: () => new Date('2026-03-04T05:06:07.000Z')
    });

    expect(written).toBe(join(work, 'peaks-loop-2026-01-02.log'));
    const parsed = JSON.parse(readFileSync(written as string, 'utf8').trim()) as LogEntry;
    expect(parsed.ts).toBe('2026-03-04T05:06:07.000Z');
  });

  it('when data is null, should serialize the null payload unchanged', () => {
    // given: an entry whose data value is null cast through the LogEntry type
    // when: writeLogEntry serializes it
    // then: the line carries data: null
    const nullData = { ...entry(), data: null } as unknown as LogEntry;
    const written = writeLogEntry(nullData, { dirOverride: work });

    const parsed = JSON.parse(readFileSync(written as string, 'utf8').trim()) as LogEntry;
    expect(parsed.data).toBeNull();
  });
});

describe('writeLogEntry — level filtering and failure swallowing', () => {
  it('when PEAKS_LOG_LEVEL is warn, should drop debug and info but write warn and error', () => {
    // given: PEAKS_LOG_LEVEL=warn
    // when: entries at each level are written
    // then: only warn and error produce files
    process.env['PEAKS_LOG_LEVEL'] = 'warn';

    expect(writeLogEntry(entry({ level: 'debug' }), { dirOverride: work })).toBeNull();
    expect(writeLogEntry(entry({ level: 'info' }), { dirOverride: work })).toBeNull();
    expect(writeLogEntry(entry({ level: 'warn' }), { dirOverride: work })).not.toBeNull();
    expect(writeLogEntry(entry({ level: 'error' }), { dirOverride: work })).not.toBeNull();
  });

  it('when PEAKS_LOG_LEVEL is uppercase or invalid, should normalize or default to info', () => {
    // given: PEAKS_LOG_LEVEL=DEBUG then a nonsense value
    // when: debug and info entries are written
    // then: uppercase enables debug while nonsense falls back to info
    process.env['PEAKS_LOG_LEVEL'] = 'DEBUG';
    expect(writeLogEntry(entry({ level: 'debug' }), { dirOverride: work })).not.toBeNull();

    process.env['PEAKS_LOG_LEVEL'] = 'nonsense';
    expect(writeLogEntry(entry({ level: 'debug' }), { dirOverride: work })).toBeNull();
    expect(writeLogEntry(entry({ level: 'info' }), { dirOverride: work })).not.toBeNull();
  });

  it('when the log dir cannot be created, should return null instead of throwing', () => {
    // given: a file blocking the parent path of the requested log dir
    // when: writeLogEntry tries to mkdir the log dir
    // then: the mkdir failure is swallowed and null is returned
    const blocker = join(work, 'blocker');
    writeFileSync(blocker, 'not a dir', 'utf8');

    const result = writeLogEntry(entry(), { dirOverride: join(blocker, 'logs') });
    expect(result).toBeNull();
  });

  it('when data cannot be JSON-stringified, should return null instead of throwing', () => {
    // given: an entry carrying a BigInt value that JSON.stringify rejects
    // when: writeLogEntry builds the JSONL line
    // then: the stringify failure is swallowed and null is returned
    const withBigInt = entry({ data: { big: 1n } });
    expect(writeLogEntry(withBigInt, { dirOverride: work })).toBeNull();
  });

  it('when the log file path is a directory, should swallow the append failure', () => {
    // given: a directory named after the target log file
    // when: writeLogEntry attempts appendFileSync
    // then: the append failure returns null
    const logDir = join(work, 'logs');
    mkdirSync(join(logDir, 'peaks-loop-2026-02-03.log'), { recursive: true });

    const result = writeLogEntry(entry(), { dirOverride: logDir, dateOverride: '2026-02-03' });
    expect(result).toBeNull();
  });
});

describe('readLogEntries', () => {
  it('when the file is absent, should return an empty list', () => {
    // given: a directory with no log file for the date
    // when: readLogEntries runs
    // then: it returns an empty array
    expect(readLogEntries({ dirOverride: work, dateOverride: '2026-05-05' })).toEqual([]);
  });

  it('when the file mixes valid, empty and malformed lines, should skip unparseable rows', () => {
    // given: a log file with two JSON entries, an empty line and a partial line
    // when: readLogEntries parses it
    // then: only the two valid entries are returned
    const target = join(work, 'peaks-loop-2026-06-06.log');
    writeFileSync(
      target,
      [
        JSON.stringify(entry({ msg: 'first' })),
        '',
        '{broken json',
        JSON.stringify(entry({ level: 'warn', msg: 'second' }))
      ].join('\n'),
      'utf8'
    );

    const rows = readLogEntries({ dirOverride: work, dateOverride: '2026-06-06' });

    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.msg)).toEqual(['first', 'second']);
  });

  it('when the log filename is a directory, should swallow the read error and return empty', () => {
    // given: a directory at the computed log-file path
    // when: readLogEntries attempts to read it
    // then: the IO error returns an empty array
    const logDir = join(work, 'logs');
    mkdirSync(join(logDir, 'peaks-loop-2026-07-07.log'), { recursive: true });

    expect(readLogEntries({ dirOverride: logDir, dateOverride: '2026-07-07' })).toEqual([]);
  });

  it('when no overrides are given, should use the default dir and now clock', () => {
    // given: an entry written with the default dir and a pinned clock
    // when: readLogEntries reads with the same pinned clock
    // then: the entry round-trips through the default homedir log file
    const now = new Date('2026-08-08T08:08:08.000Z');
    writeLogEntry(entry({ msg: 'roundtrip' }), { now: () => now });

    const rows = readLogEntries({ now: () => now });

    expect(rows.some((r) => r.msg === 'roundtrip')).toBe(true);
  });
});

describe('maybeWriteStderr', () => {
  it('when verbose is false or the level is warn, should not write and return false', () => {
    // given: a stderr write probe and non-verbose or warn-level calls
    // when: maybeWriteStderr runs
    // then: stderr receives nothing and false is returned
    const writes: string[] = [];
    const original = process.stderr.write;
    process.stderr.write = ((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      expect(maybeWriteStderr(entry(), { verbose: false })).toBe(false);
      expect(maybeWriteStderr(entry({ level: 'warn' }), { verbose: true })).toBe(false);
      expect(writes).toEqual([]);
    } finally {
      process.stderr.write = original;
    }
  });

  it('when verbose is true and level is debug or info, should write JSONL to stderr', () => {
    // given: a stderr write probe with verbose enabled
    // when: maybeWriteStderr is called for debug and info entries
    // then: each returns true and a JSON line is written
    const writes: string[] = [];
    const original = process.stderr.write;
    process.stderr.write = ((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      expect(maybeWriteStderr(entry({ level: 'debug', msg: 'd' }), { verbose: true })).toBe(true);
      expect(maybeWriteStderr(entry({ level: 'info', msg: 'i' }), { verbose: true })).toBe(true);
      expect(writes).toHaveLength(2);
      expect(JSON.parse(writes[0] as string).msg).toBe('d');
      expect(JSON.parse(writes[1] as string).msg).toBe('i');
    } finally {
      process.stderr.write = original;
    }
  });

  it('when stderr write throws, should return false', () => {
    // given: a stderr write implementation that throws
    // when: maybeWriteStderr writes an info entry
    // then: the exception is swallowed and false is returned
    const original = process.stderr.write;
    process.stderr.write = (() => {
      throw new Error('stderr closed');
    }) as unknown as typeof process.stderr.write;
    try {
      expect(maybeWriteStderr(entry(), { verbose: true })).toBe(false);
    } finally {
      process.stderr.write = original;
    }
  });
});
