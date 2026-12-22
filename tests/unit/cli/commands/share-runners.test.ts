// tests/unit/cli/commands/share-runners.test.ts
//
// Behaviour tests for `runShare` in src/cli/commands/share-runners.ts,
// driving the real shared-channel writer in a temp project. The logger is
// mocked so no log line ever reaches the real user home, and the homedir
// mock keeps every other path inside the per-test sandbox.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const sandbox = vi.hoisted(() => ({ home: '' }));
const logState = vi.hoisted(() => ({
  throwOnWrite: false,
  entries: [] as Array<{ data?: Record<string, unknown>; sessionId?: string }>
}));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

vi.mock('../../../../src/services/log/logger.js', () => ({
  writeLogEntry: (entry: { data?: Record<string, unknown>; sessionId?: string }) => {
    if (logState.throwOnWrite) throw new Error('logger unavailable');
    logState.entries.push(entry);
  }
}));

import { runShare } from '../../../../src/cli/commands/share-runners.js';
import type { ShareOptions } from '../../../../src/cli/commands/sub-agent-shared.js';

declareDimensions('tests/unit/cli/commands/share-runners.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: number | string | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-share-runners-');
  sandbox.home = join(ws.path, 'home');
  mkdirSync(sandbox.home, { recursive: true });
  logState.throwOnWrite = false;
  logState.entries.length = 0;
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function baseOptions(overrides: Partial<ShareOptions> = {}): ShareOptions {
  return {
    project: ws.path,
    sessionId: 'sid-1',
    requestId: 'rid-1',
    from: 'rd',
    batch: 'batch-1',
    key: 'rd.status',
    value: JSON.stringify({ state: 'done' }),
    ...overrides
  };
}

function run(
  options: ShareOptions,
  json = false
): {
  stdout: string[];
  stderr: string[];
  io: ReturnType<typeof makeCapturedIo>;
} {
  const { io, captured } = makeCapturedIo();
  runShare(json ? { ...options, json: true } : options, io);
  return { stdout: captured.stdout, stderr: captured.stderr, io: { io, captured } };
}

function optionsWithout(field: 'batch' | 'key' | 'value'): ShareOptions {
  const options = baseOptions();
  delete options[field];
  return options;
}

describe('(behavior) share argument validation', () => {
  it('when batch is absent, should reject with MISSING_ARG and exit code 1', () => {
    // given: share options without a batch id
    // when: runShare is invoked
    // then: it prints the MISSING_ARG failure and sets exitCode 1
    const out = run(optionsWithout('batch'));
    expect(process.exitCode).toBe(1);
    expect(out.stderr.join('\n')).toContain('MISSING_ARG');
    expect(out.stderr.join('\n')).toContain('--batch, --key, and --value are required');
  });

  it('when key is absent, should reject as MISSING_ARG in JSON mode', () => {
    // given: share options with no key and json enabled
    // when: runShare is invoked
    // then: stdout carries the JSON failure envelope and exitCode is 1
    const out = run(optionsWithout('key'), true);
    const envelope = JSON.parse(out.stdout.join('\n')) as Record<string, unknown>;
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('MISSING_ARG');
    expect(process.exitCode).toBe(1);
  });

  it('when value is absent, should reject as MISSING_ARG', () => {
    // given: share options with no value
    // when: runShare is invoked
    // then: it refuses the request with MISSING_ARG
    const out = run(optionsWithout('value'));
    expect(out.stderr.join('\n')).toContain('MISSING_ARG');
    expect(process.exitCode).toBe(1);
  });

  it('when value is malformed JSON, should reject with INVALID_VALUE', () => {
    // given: a --value that is not parseable JSON
    // when: runShare is invoked
    // then: the failure carries INVALID_VALUE and the parse message
    const out = run(baseOptions({ value: '{not-json' }));
    expect(process.exitCode).toBe(1);
    expect(out.stderr.join('\n')).toContain('INVALID_VALUE');
    expect(out.stderr.join('\n')).toContain('value must be a JSON object');
  });

  it('when value is null, should reject with INVALID_VALUE', () => {
    // given: a --value of JSON null
    // when: runShare is invoked
    // then: null is refused because a share value must be an object
    const out = run(baseOptions({ value: 'null' }));
    expect(out.stderr.join('\n')).toContain('INVALID_VALUE');
    expect(out.stderr.join('\n')).toContain('value must be a JSON object');
  });

  it('when value is an array, should reject with INVALID_VALUE', () => {
    // given: a --value that parses as a JSON array
    // when: runShare is invoked
    // then: arrays are refused as non-object values
    const out = run(baseOptions({ value: '[1,2]' }));
    expect(out.stderr.join('\n')).toContain('INVALID_VALUE');
    expect(out.stderr.join('\n')).toContain('value must be a JSON object');
  });

  it('when value is a primitive string, should reject with INVALID_VALUE', () => {
    // given: a --value that parses as a JSON string
    // when: runShare is invoked
    // then: primitives are refused as non-object values
    const out = run(baseOptions({ value: '"hello"' }));
    expect(out.stderr.join('\n')).toContain('INVALID_VALUE');
    expect(out.stderr.join('\n')).toContain('value must be a JSON object');
  });
});

describe('(behavior) share success paths', () => {
  it('when write succeeds, should print the envelope, persist the entry, and log it', () => {
    // given: valid share options targeting the temp project
    // when: runShare writes the entry
    // then: stdout shows the data, the channel file exists, and a log entry is recorded
    const out = run(baseOptions());
    expect(process.exitCode).toBe(0);
    const data = JSON.parse(out.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(data['ok']).toBe(true);
    expect(data['batchId']).toBe('batch-1');
    expect(data['entryKey']).toBe('rd.status');
    expect(data['lastWriteWins']).toBe(false);
    expect(out.stdout.join('\n')).toContain('next:');
    const channelPath = join(
      ws.path,
      '.peaks',
      '_sub_agents',
      'sid-1',
      'shared',
      'rid-1-batch-1.json'
    );
    expect(readFileSync(channelPath, 'utf8')).toContain('rd.status');
    expect(logState.entries).toHaveLength(1);
    expect(logState.entries[0]?.data).toMatchObject({ key: 'rd.status', lastWriteWins: false });
  });

  it('when json is enabled, should emit a parseable ok envelope with warnings', () => {
    // given: valid options and json output requested
    // when: runShare writes the entry
    // then: stdout is a single JSON envelope with ok true
    const out = run(baseOptions(), true);
    const envelope = JSON.parse(out.stdout.join('\n')) as Record<string, unknown>;
    expect(envelope['ok']).toBe(true);
    expect((envelope['data'] as Record<string, unknown>)['entryKey']).toBe('rd.status');
    expect(envelope['warnings']).toEqual([]);
  });

  it('when the same key is written twice, should report LAST_WRITE_WINS', () => {
    // given: an entry already stored under rd.status
    // when: runShare writes the key again
    // then: lastWriteWins is true and the warning names LAST_WRITE_WINS
    run(baseOptions());
    const out = run(baseOptions({ value: JSON.stringify({ state: 'updated' }) }), true);
    const envelope = JSON.parse(out.stdout.join('\n')) as Record<string, unknown>;
    expect((envelope['data'] as Record<string, unknown>)['lastWriteWins']).toBe(true);
    expect(envelope['warnings']).toContain('LAST_WRITE_WINS');
  });

  it('when the value exceeds 1KB, should attach the soft size warning', () => {
    // given: a JSON object larger than 1024 bytes but under 64KB
    // when: runShare writes the entry
    // then: the envelope warns about VALUE_SIZE_SOFT_WARN
    const big = JSON.stringify({ blob: 'a'.repeat(2000) });
    const out = run(baseOptions({ value: big }), true);
    const envelope = JSON.parse(out.stdout.join('\n')) as Record<string, unknown>;
    const warnings = envelope['warnings'] as string[];
    expect(warnings.some((w) => w.startsWith('VALUE_SIZE_SOFT_WARN'))).toBe(true);
  });

  it('when the logger throws, should still print the success result', () => {
    // given: the logger module throws on write
    // when: runShare completes the channel write
    // then: the best-effort logging failure does not escape or fail the command
    logState.throwOnWrite = true;
    const out = run(baseOptions());
    expect(process.exitCode).toBe(0);
    expect(out.stdout.join('\n')).toContain('"ok": true');
  });

  it('when no project/session/request/from are given, should fall back to defaults', () => {
    // given: options with only batch, key, and value while cwd is the temp workspace
    // when: runShare resolves identity and writes under cwd
    // then: the envelope carries the default sid, rid, and role
    withEnv('PEAKS_SESSION_ID', undefined);
    const out = run({ batch: 'batch-2', key: 'k', value: '{"a":1}' }, true);
    const envelope = JSON.parse(out.stdout.join('\n')) as Record<string, unknown>;
    expect(envelope['ok']).toBe(true);
    const channelPath = join(
      ws.path,
      '.peaks',
      '_sub_agents',
      'unknown-sid',
      'shared',
      'unknown-rid-batch-2.json'
    );
    expect(readFileSync(channelPath, 'utf8')).toContain('unknown-role');
  });

  it('when PEAKS_SESSION_ID is set, should resolve the session id from the env', () => {
    // given: no explicit session id and PEAKS_SESSION_ID set
    // when: runShare writes the entry
    // then: the channel file lands under that session id
    withEnv('PEAKS_SESSION_ID', 'env-sid');
    const out = run({ project: ws.path, batch: 'batch-3', key: 'k', value: '{"a":1}' }, true);
    expect(out.stdout.join('\n')).toContain('"ok": true');
    const channelPath = join(
      ws.path,
      '.peaks',
      '_sub_agents',
      'env-sid',
      'shared',
      'unknown-rid-batch-3.json'
    );
    expect(readFileSync(channelPath, 'utf8')).toContain('"batchId": "batch-3"');
  });

  it('when a session binding file exists, should resolve the session id from it', () => {
    // given: a legacy session binding under the temp project and no env var
    // when: runShare resolves the session id
    // then: the entry lands under the bound session id
    withEnv('PEAKS_SESSION_ID', undefined);
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    writeFileSync(
      join(ws.path, '.peaks', '.session.json'),
      JSON.stringify({ sessionId: 'bound-sid' }),
      'utf8'
    );
    const out = run({ project: ws.path, batch: 'batch-4', key: 'k', value: '{"a":1}' }, true);
    expect(out.stdout.join('\n')).toContain('"ok": true');
    const channelPath = join(
      ws.path,
      '.peaks',
      '_sub_agents',
      'bound-sid',
      'shared',
      'unknown-rid-batch-4.json'
    );
    expect(readFileSync(channelPath, 'utf8')).toContain('"batchId": "batch-4"');
  });
});

describe('(a11y) share failure messages and exit codes', () => {
  it('when the value exceeds 64KB, should fail with VALUE_TOO_LARGE and size guidance', () => {
    // given: a value larger than the 64KB hard limit
    // when: runShare attempts to write it
    // then: it exits 1 with VALUE_TOO_LARGE and the reduce-size next action
    const huge = JSON.stringify({ blob: 'b'.repeat(70 * 1024) });
    const out = run(baseOptions({ value: huge }));
    expect(process.exitCode).toBe(1);
    expect(out.stderr.join('\n')).toContain('VALUE_TOO_LARGE');
    expect(out.stderr.join('\n')).toContain('Reduce value size');
  });

  it('when the channel rejects the write, should fail with a generic next action', () => {
    // given: an empty from role which the shared-channel writer rejects
    // when: runShare writes the entry
    // then: it exits 1 with INVALID_BATCH_ID and the generic guidance
    const out = run(baseOptions({ from: '' }));
    expect(process.exitCode).toBe(1);
    expect(out.stderr.join('\n')).toContain('INVALID_BATCH_ID');
    expect(out.stderr.join('\n')).toContain('See error message; check --batch, --key, --value');
  });

  it('when the path guard throws an uncoded error, should report SHARE_ERROR', () => {
    // given: a batch id containing whitespace that the path guard throws on
    // when: runShare writes the entry
    // then: the error is mapped to SHARE_ERROR and exitCode is 1
    const out = run(baseOptions({ batch: 'bad batch' }));
    expect(process.exitCode).toBe(1);
    expect(out.stderr.join('\n')).toContain('SHARE_ERROR');
    expect(out.stderr.join('\n')).toContain('See error message; check that --batch matches');
  });
});
