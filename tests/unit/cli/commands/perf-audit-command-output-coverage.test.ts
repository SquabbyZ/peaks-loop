// tests/unit/cli/commands/perf-audit-command-output-coverage.test.ts
//
// Branch coverage for the perf-audit CLI output helpers: missing-flag
// refusals, detect ready/not-ready envelopes, stdin/envelope-file resolution
// and the run success/malformed/not-ready envelopes.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const fsControl = vi.hoisted(() => ({
  stdin: '' as string | null,
  stdinError: null as unknown
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: ((...args: unknown[]) => {
      if (args[0] === 0) {
        if (fsControl.stdinError !== null) throw fsControl.stdinError;
        return fsControl.stdin ?? '';
      }
      return (actual.readFileSync as (...a: unknown[]) => unknown)(...args);
    }) as typeof actual.readFileSync
  };
});

import {
  executePerfAuditRun,
  performPerfAuditDetect,
  printPerfAuditDetectFailed,
  printPerfAuditDetectMissingSid,
  printPerfAuditRunRidRequired,
  printPerfAuditRunSidRequired
} from '../../../../src/cli/commands/perf-audit-command-output.js';

declareDimensions('tests/unit/cli/commands/perf-audit-command-output-coverage.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-10-12-session-perf-output';
const RID = '2026-10-12-perf-output';
const VALID_ENVELOPE = { verdict: 'pass', violations: [], summary: 'clean' };

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  fsControl.stdin = '';
  fsControl.stdinError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-perf-audit-output-'));
  roots.push(root);
  return root;
}

function projectWithoutHandoff(): string {
  const root = tempRoot();
  mkdirSync(join(root, '.peaks', '_runtime', SID, 'prd'), { recursive: true });
  return root;
}

function readyProject(): string {
  const root = tempRoot();
  const prd = join(root, '.peaks', '_runtime', SID, 'prd');
  mkdirSync(prd, { recursive: true });
  writeFileSync(join(prd, `handoff-${RID}.md`), '---\nschemaVersion: 2\n---\nbody\n', 'utf8');
  const scan = join(root, '.peaks', 'project-scan');
  mkdirSync(scan, { recursive: true });
  writeFileSync(join(scan, 'perf-template.md'), '# perf template\n', 'utf8');
  return root;
}

function writeEnvelopeFile(root: string, value: unknown): string {
  const path = join(root, 'envelope.json');
  writeFileSync(path, JSON.stringify(value), 'utf8');
  return path;
}

function asJson(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>;
}

describe('(a11y) missing-flag and detect-failure refusals', () => {
  it('when detect has no sid, should print SID_REQUIRED and exit 1', () => {
    // given: a captured IO pair and json mode
    // when: the missing-sid refusal prints
    // then: the envelope names the missing sid and its two actions
    const { io, captured } = makeCapturedIo();

    printPerfAuditDetectMissingSid(io, true);

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(false);
    expect(envelope['command']).toBe('perf-audit.detect');
    expect(envelope['code']).toBe('SID_REQUIRED');
    expect(envelope['data']).toEqual({ state: 'sid-missing' });
    expect(envelope['nextActions']).toHaveLength(2);
    expect(process.exitCode).toBe(1);
  });

  it('when detection throws, should print DETECT_PERF_AUDIT_FAILED with empty subfields', () => {
    // given: an Error thrown by the detector
    // when: the failure helper prints it
    // then: the error text reaches the message and the envelope carries defaults
    const { io, captured } = makeCapturedIo();

    printPerfAuditDetectFailed(io, new Error('probe broke'), true);

    const envelope = asJson(captured.text());
    expect(envelope['code']).toBe('DETECT_PERF_AUDIT_FAILED');
    expect(String(envelope['message'])).toContain('probe broke');
    expect(envelope['data']).toEqual({
      state: 'detection-failed',
      handoffPresent: false,
      templatePresent: false,
      warnings: [],
      nextActions: []
    });
    expect(process.exitCode).toBe(1);
  });

  it('when run has no sid, should print SID_REQUIRED for perf-audit.run', () => {
    // given: a captured IO pair and json mode
    // when: the missing-sid refusal prints
    // then: the run command names SID_REQUIRED and exits 1
    const { io, captured } = makeCapturedIo();

    printPerfAuditRunSidRequired(io, true);

    const envelope = asJson(captured.text());
    expect(envelope['command']).toBe('perf-audit.run');
    expect(envelope['code']).toBe('SID_REQUIRED');
    expect(envelope['data']).toEqual({});
    expect(process.exitCode).toBe(1);
  });

  it('when run has no rid, should print RID_REQUIRED for perf-audit.run', () => {
    // given: a captured IO pair and json mode
    // when: the missing-rid refusal prints
    // then: the run command names RID_REQUIRED and exits 1
    const { io, captured } = makeCapturedIo();

    printPerfAuditRunRidRequired(io, true);

    const envelope = asJson(captured.text());
    expect(envelope['command']).toBe('perf-audit.run');
    expect(envelope['code']).toBe('RID_REQUIRED');
    expect(envelope['data']).toEqual({});
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) detect output mapping', () => {
  it('when the project is ready, should emit an ok detect envelope and leave exit code alone', () => {
    // given: a project with both handoff and template present
    // when: detection runs with a request id
    // then: the envelope is ok and reports the ready state
    const root = readyProject();
    const { io, captured } = makeCapturedIo();

    performPerfAuditDetect(io, { projectRoot: root, sessionId: SID, requestId: RID }, true);

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('perf-audit.detect');
    expect((envelope['data'] as Record<string, unknown>)['state']).toBe('ready');
    expect(envelope['warnings']).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when the handoff is missing, should emit a failed detect envelope with its warnings', () => {
    // given: a project tree without a handoff or template
    // when: detection runs without a request id
    // then: the state maps to HANDOFF_MISSING and the detector warnings survive
    const root = projectWithoutHandoff();
    const { io, captured } = makeCapturedIo();

    performPerfAuditDetect(io, { projectRoot: root, sessionId: SID }, true);

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('HANDOFF_MISSING');
    expect((envelope['warnings'] as string[]).length).toBeGreaterThan(0);
    expect((envelope['data'] as Record<string, unknown>)['state']).toBe('handoff-missing');
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) run envelope resolution and output', () => {
  it('when the envelope comes from a file and the project is ready, should write the artifact and succeed', () => {
    // given: a ready project and a valid envelope JSON file
    // when: the run executes against that file
    // then: the success envelope names the artifact path and verdict
    const root = readyProject();
    const envelopePath = writeEnvelopeFile(root, VALID_ENVELOPE);
    const { io, captured } = makeCapturedIo();

    executePerfAuditRun(
      io,
      { projectRoot: root, sessionId: SID, rid: RID, envelope: envelopePath },
      true
    );

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect(envelope['command']).toBe('perf-audit.run');
    const data = envelope['data'] as Record<string, unknown>;
    expect((data['detect'] as Record<string, unknown>)['state']).toBe('ready');
    expect(data['verdict']).toBe('pass');
    expect(data['violationsCount']).toBe(0);
    expect(String(data['artifactPath'])).toContain(`perf-${RID}.md`);
    expect(existsSync(String(data['artifactPath']))).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when the envelope is requested from stdin with a dash, should read stdin and succeed', () => {
    // given: a ready project and a valid envelope on stdin
    // when: the run executes with --envelope -
    // then: the run succeeds from the stdin source
    const root = readyProject();
    fsControl.stdin = JSON.stringify(VALID_ENVELOPE);
    const { io, captured } = makeCapturedIo();

    executePerfAuditRun(io, { projectRoot: root, sessionId: SID, rid: RID, envelope: '-' }, true);

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when no envelope path is given, should default to reading stdin and succeed', () => {
    // given: a ready project and a valid envelope on stdin
    // when: the run executes with envelope undefined
    // then: the stdin default produces the success envelope
    const root = readyProject();
    fsControl.stdin = JSON.stringify(VALID_ENVELOPE);
    const { io, captured } = makeCapturedIo();

    executePerfAuditRun(
      io,
      { projectRoot: root, sessionId: SID, rid: RID, envelope: undefined },
      true
    );

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when stdin is empty, should throw the named empty-stdin error', () => {
    // given: a blank stdin stream
    // when: the run tries to resolve the envelope from stdin
    // then: the empty-stdin message is preserved rather than wrapped
    const root = tempRoot();
    fsControl.stdin = '   \n';

    const attempt = (): void => {
      executePerfAuditRun(
        ioFor(),
        { projectRoot: root, sessionId: SID, rid: RID, envelope: '-' },
        true
      );
    };

    expect(attempt).toThrow(/stdin was empty/);
  });

  it('when stdin is not valid JSON, should wrap the parse error', () => {
    // given: a stdin stream holding malformed JSON
    // when: the run tries to parse it
    // then: the failure names the stdin source
    const root = tempRoot();
    fsControl.stdin = '{ not json';

    const attempt = (): void => {
      executePerfAuditRun(
        ioFor(),
        { projectRoot: root, sessionId: SID, rid: RID, envelope: '-' },
        true
      );
    };

    expect(attempt).toThrow(/Failed to read envelope from stdin/);
  });

  it('when reading stdin throws a non-Error value, should still wrap the failure', () => {
    // given: readFileSync(0) throwing a raw string
    // when: the run tries to read stdin
    // then: the raw value is stringified into the wrapped error
    const root = tempRoot();
    fsControl.stdinError = 'raw stdin failure';

    const attempt = (): void => {
      executePerfAuditRun(
        ioFor(),
        { projectRoot: root, sessionId: SID, rid: RID, envelope: undefined },
        true
      );
    };

    expect(attempt).toThrow(/Failed to read envelope from stdin: raw stdin failure/);
  });

  it('when the envelope file cannot be read, should throw the named file error', () => {
    // given: a path that does not exist
    // when: the run tries to read it
    // then: the error names the envelope path
    const root = tempRoot();

    const attempt = (): void => {
      executePerfAuditRun(
        ioFor(),
        { projectRoot: root, sessionId: SID, rid: RID, envelope: join(root, 'missing.json') },
        true
      );
    };

    expect(attempt).toThrow(/Failed to read envelope from/);
  });

  it('when the envelope shape is malformed, should emit ENVELOPE_MALFORMED and exit 1', () => {
    // given: a valid JSON object that fails strict envelope validation
    // when: the run validates the file
    // then: the malformed envelope is refused with its received type
    const root = readyProject();
    const envelopePath = writeEnvelopeFile(root, { verdict: 'pass' });
    const { io, captured } = makeCapturedIo();

    executePerfAuditRun(
      io,
      { projectRoot: root, sessionId: SID, rid: RID, envelope: envelopePath },
      true
    );

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(false);
    expect(envelope['code']).toBe('ENVELOPE_MALFORMED');
    expect(envelope['data']).toEqual({ receivedType: 'object' });
    expect(process.exitCode).toBe(1);
  });

  it('when the project is not ready, should emit the not-ready run envelope with warnings', () => {
    // given: a project without a handoff and a valid envelope file
    // when: the run executes
    // then: the failure maps the detect state and carries its warnings
    const root = projectWithoutHandoff();
    const envelopePath = writeEnvelopeFile(root, VALID_ENVELOPE);
    const { io, captured } = makeCapturedIo();

    executePerfAuditRun(
      io,
      { projectRoot: root, sessionId: SID, rid: RID, envelope: envelopePath },
      true
    );

    const envelope = asJson(captured.text());
    expect(envelope['ok']).toBe(false);
    expect(envelope['command']).toBe('perf-audit.run');
    expect(envelope['code']).toBe('HANDOFF_MISSING');
    expect((envelope['warnings'] as string[]).length).toBeGreaterThan(0);
    const data = envelope['data'] as Record<string, unknown>;
    expect((data['detect'] as Record<string, unknown>)['state']).toBe('handoff-missing');
    expect(data['artifactPath']).toBeNull();
    expect(process.exitCode).toBe(1);
  });
});

/** A fresh IO sink for synchronous throw-only assertions. */
function ioFor(): { stdout(s: string): void; stderr(s: string): void } {
  return makeCapturedIo().io;
}
