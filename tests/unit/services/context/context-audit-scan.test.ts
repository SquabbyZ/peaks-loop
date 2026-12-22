// tests/unit/services/context/context-audit-scan.test.ts
//
// Branch-focused coverage for the transcript scanner: chunked streaming with
// a carried partial line, every tool-result content shape, tool-use matching
// and fallback grouping, ranking ties, and the fail-soft error mapping.
//
// Dimensions:
//   - behavior:    grouping, sizing, ordering and fail-soft reasons
//   - render:      the ContextAuditResult envelope shape
//   - integration: real temp transcripts plus a mocked stat failure mapping
//   - a11y:        OMITTED — no human-facing CLI output is produced here

import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  auditTranscriptFile,
  emptyResult
} from '../../../../src/services/context/context-audit-scan.js';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, statSync: vi.fn(actual.statSync) };
});

declareDimensions(
  'tests/unit/services/context/context-audit-scan.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the service returns a structured envelope; CLI output is elsewhere' }]
);

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'peaks-context-scan-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function toolUse(id: string, name: string, input: unknown): string {
  return JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] }
  });
}

function toolResult(id: string | undefined, content: unknown, withContent = true): string {
  const part: Record<string, unknown> = { type: 'tool_result' };
  if (id !== undefined) part.tool_use_id = id;
  if (withContent) part.content = content;
  return JSON.stringify({ type: 'user', message: { content: [part] } });
}

function writeTranscript(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text, 'utf8');
  return path;
}

function fsError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`simulated ${code}`), { code });
}

describe('behavior — folding tool results into groups', () => {
  it('when one message mixes content part shapes, should size arrays, text parts and primitives', () => {
    // given: a mixed message with an unidentified tool_use, a Bash tool_use and varied result parts
    // when: the transcript is audited
    // then: array parts sum to 27 bytes, the unmatched tool is grouped as unknown with 5 bytes
    const line = JSON.stringify({
      type: 'user',
      message: {
        content: [
          'top-level-string',
          null,
          { type: 'tool_use', id: 'bad-use' },
          { type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'run' } },
          { type: 'text', text: 'ignored' },
          {
            type: 'tool_result',
            tool_use_id: 'u1',
            content: ['abcd', { text: 'efgh' }, { text: 5 }, { foo: 1 }, null, 42, true]
          },
          { type: 'tool_result', tool_use_id: 'bad-use', content: 'hello' }
        ]
      }
    });
    const path = writeTranscript('mixed.jsonl', `${line}\n`);

    const result = auditTranscriptFile(path, 10_000, 10);

    expect(result.available).toBe(true);
    expect(result.transcriptPath).toBe(path);
    expect(result.entryCount).toBe(2);
    expect(result.totalBytes).toBe(32);
    expect(result.groupCount).toBe(2);
    expect(result.entries[0]).toMatchObject({
      tool: 'Bash',
      key: 'run',
      bytes: 27,
      count: 1,
      pctOfTotal: 84.4
    });
    expect(result.entries[1]).toMatchObject({
      tool: 'unknown',
      key: '',
      bytes: 5,
      count: 1,
      pctOfTotal: 15.6
    });
  });

  it('when tool result content is an object, number, null or absent, should fall through size paths', () => {
    // given: four results covering raw object, number, null and absent content
    // when: the transcript is audited
    // then: each content shape is sized without treating null or absence as JSON text
    const rawObject = { nested: 'ok' };
    const path = writeTranscript(
      'shapes.jsonl',
      [
        toolUse('o1', 'Custom', { a: 1 }),
        toolResult('o1', rawObject),
        toolUse('o2', 'Bash', { command: 'x' }),
        toolResult('o2', 123),
        toolUse('o3', 'Bash', { command: 'y' }),
        toolResult('o3', null),
        toolUse('o4', 'Bash', { command: 'z' }),
        toolResult('o4', undefined, false),
        ''
      ].join('\n')
    );

    const result = auditTranscriptFile(path, 10_000, 10);

    const objectBytes = Buffer.byteLength(JSON.stringify(rawObject), 'utf8');
    expect(result.available).toBe(true);
    expect(result.entryCount).toBe(4);
    expect(result.totalBytes).toBe(objectBytes + 3);
    const byKey = new Map(result.entries.map((entry) => [`${entry.tool}:${entry.key}`, entry]));
    expect(byKey.get('Custom:{"a":1}')?.bytes).toBe(objectBytes);
    expect(byKey.get('Bash:x')?.bytes).toBe(3);
    expect(byKey.get('Bash:y')?.bytes).toBe(0);
    expect(byKey.get('Bash:z')?.bytes).toBe(0);
    expect(byKey.get('Bash:y')?.pctOfTotal).toBe(0);
  });

  it('when a tool_use input is null or a result id is unknown, should group with empty or unknown keys', () => {
    // given: a Bash tool_use with null input, an unmatched id and a result missing its id
    // when: the transcript is audited
    // then: null input yields an empty key and unmatched results collapse into one unknown group
    const path = writeTranscript(
      'refs.jsonl',
      [
        toolUse('n1', 'Bash', null),
        toolResult('n1', 'x'.repeat(6)),
        toolResult('missing-id', 'y'.repeat(4)),
        toolResult(undefined, 'z'.repeat(2)),
        ''
      ].join('\n')
    );

    const result = auditTranscriptFile(path, 10_000, 10);

    expect(result.available).toBe(true);
    expect(result.entries).toHaveLength(2);
    const bash = result.entries.find((entry) => entry.tool === 'Bash');
    expect(bash).toMatchObject({ key: '', bytes: 6, count: 1 });
    const unknown = result.entries.find((entry) => entry.tool === 'unknown');
    expect(unknown).toMatchObject({ key: '', bytes: 6, count: 2 });
  });

  it('when lines are malformed or message shapes differ, should skip them and keep folding', () => {
    // given: primitive JSON, malformed envelopes, a corrupt line and one valid pair
    // when: the transcript is audited
    // then: only the single valid pair is counted
    const path = writeTranscript(
      'malformed.jsonl',
      [
        'null',
        '42',
        '[]',
        '{"message":"not-object"}',
        '{"message":null}',
        '{"message":{"content":"nope"}}',
        '{"type":"assistant","message":{BROKEN',
        '',
        toolUse('a', 'Bash', { command: 'keep' }),
        toolResult('a', 'ok'),
        ''
      ].join('\n')
    );

    const result = auditTranscriptFile(path, 10_000, 10);

    expect(result.available).toBe(true);
    expect(result.entryCount).toBe(1);
    expect(result.totalBytes).toBe(2);
    expect(result.entries.map((entry) => entry.key)).toEqual(['keep']);
  });

  it('when entries share byte totals, should sort by tool then key and slice from topN', () => {
    // given: three equally sized groups across two tools, asked for top 2
    // when: the transcript is audited with topN=2
    // then: tie ordering is tool then key, groupCount still reports all three groups
    const path = writeTranscript(
      'ties.jsonl',
      [
        toolUse('t1', 'Agent', { description: 'z' }),
        toolResult('t1', 'x'.repeat(10)),
        toolUse('t2', 'Bash', { command: 'b' }),
        toolResult('t2', 'x'.repeat(10)),
        toolUse('t3', 'Bash', { command: 'a' }),
        toolResult('t3', 'x'.repeat(10)),
        ''
      ].join('\n')
    );

    const result = auditTranscriptFile(path, 10_000, 2);

    expect(result.groupCount).toBe(3);
    expect(result.entries).toHaveLength(2);
    expect(result.entries.map((entry) => `${entry.tool}/${entry.key}`)).toEqual([
      'Agent/z',
      'Bash/a'
    ]);
  });

  it('when all results are zero bytes, should report zero totals and zero percentages', () => {
    // given: two results with empty-string and empty-array content
    // when: the transcript is audited
    // then: the group is counted with zero bytes and a zero percentage
    const path = writeTranscript(
      'zero.jsonl',
      [
        toolUse('a', 'Bash', { command: 'empty' }),
        toolResult('a', ''),
        toolUse('b', 'Bash', { command: 'empty' }),
        toolResult('b', []),
        ''
      ].join('\n')
    );

    const result = auditTranscriptFile(path, 10_000, 10);

    expect(result.available).toBe(true);
    expect(result.totalBytes).toBe(0);
    expect(result.entryCount).toBe(2);
    expect(result.entries[0]).toMatchObject({ bytes: 0, count: 2, pctOfTotal: 0 });
  });

  it('when a line spans chunk boundaries, should carry the partial line into the next chunk', () => {
    // given: a result line larger than the 1 MiB scan chunk followed by a short pair
    // when: the transcript is streamed
    // then: the split line is reassembled and both results are counted once
    const big = 'a'.repeat(1_200_000);
    const path = writeTranscript(
      'large.jsonl',
      [
        toolUse('big', 'Bash', { command: 'dump' }),
        toolResult('big', big),
        toolUse('small', 'Bash', { command: 'tiny' }),
        toolResult('small', 'hello'),
        ''
      ].join('\n')
    );

    const result = auditTranscriptFile(path, 5_000_000, 10);

    expect(result.available).toBe(true);
    expect(result.entryCount).toBe(2);
    expect(result.totalBytes).toBe(1_200_005);
    expect(result.entries.map((entry) => entry.key)).toEqual(['dump', 'tiny']);
  });

  it('when the file has no trailing newline, should fold the final carried line', () => {
    // given: a valid pair joined without a trailing newline and with an empty line between
    // when: the transcript is audited
    // then: the carried final line is folded and the empty line is skipped
    const path = writeTranscript(
      'no-newline.jsonl',
      [toolUse('a', 'Bash', { command: 'tail' }), '', toolResult('a', '1234')].join('\n')
    );

    const result = auditTranscriptFile(path, 10_000, 10);

    expect(result.available).toBe(true);
    expect(result.entryCount).toBe(1);
    expect(result.totalBytes).toBe(4);
    expect(result.entries[0]?.key).toBe('tail');
  });
});

describe('render — envelope shape and emptyResult merging', () => {
  it('when emptyResult receives partial fields, should merge only those over the defaults', () => {
    // given: empty overrides and a full partial override
    // when: emptyResult is called with no overrides and with a full partial set
    // then: defaults stay zeroed and provided fields override them
    const defaults = emptyResult({});
    const merged = emptyResult({
      available: true,
      reason: 'custom',
      transcriptPath: '/tmp/t.jsonl',
      totalBytes: 9,
      entryCount: 2,
      groupCount: 2,
      topN: 3
    });

    expect(defaults).toEqual({
      available: false,
      reason: null,
      transcriptPath: null,
      totalBytes: 0,
      entryCount: 0,
      groupCount: 0,
      topN: 15,
      entries: []
    });
    expect(merged).toMatchObject({
      available: true,
      reason: 'custom',
      transcriptPath: '/tmp/t.jsonl',
      totalBytes: 9,
      entryCount: 2,
      groupCount: 2,
      topN: 3,
      entries: []
    });
  });
});

describe('integration — fail-soft unavailability reasons', () => {
  it('when the transcript is missing or too large, should return stable fail-soft reasons', () => {
    // given: a missing path and a one-byte file with a zero-byte budget
    // when: both are audited
    // then: each returns an unavailable envelope naming its reason and requested topN
    const missing = join(dir, 'missing.jsonl');
    const tiny = writeTranscript('tiny.jsonl', 'x');

    const notFound = auditTranscriptFile(missing, 10_000, 7);
    const tooLarge = auditTranscriptFile(tiny, 0, 4);

    expect(notFound).toMatchObject({
      available: false,
      reason: 'transcript-not-found',
      transcriptPath: missing,
      topN: 7,
      entries: []
    });
    expect(tooLarge).toMatchObject({
      available: false,
      reason: 'transcript-too-large',
      transcriptPath: tiny,
      topN: 4
    });
  });

  it('when stat fails with permission or unknown errors, should map to unreadable or audit-failed', () => {
    // given: a real transcript and three simulated stat error codes
    // when: statSync rejects with each code
    // then: the exact reason is reported and no throw escapes
    const path = writeTranscript('mapped.jsonl', 'x\n');
    const cases: ReadonlyArray<[string, string]> = [
      ['EACCES', 'transcript-unreadable'],
      ['EPERM', 'transcript-unreadable'],
      ['EIO', 'audit-failed']
    ];

    for (const [code, expectedReason] of cases) {
      vi.mocked(statSync).mockImplementationOnce(() => {
        throw fsError(code);
      });
      const result = auditTranscriptFile(path, 10_000, 6);

      expect(result.available).toBe(false);
      expect(result.reason).toBe(expectedReason);
      expect(result.transcriptPath).toBe(path);
      expect(result.topN).toBe(6);
    }
  });
});
