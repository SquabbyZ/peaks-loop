// tests/unit/cli/commands/mut-failure-diagnostic.test.ts
//
// Failure surface of `peaks mut`: named error code/message mapping, the stderr
// envelope, diagnostic path placement, diagnostic rendering (error, cause
// chain, Stryker log) and both success and failure arms of the diagnostic write.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  MUT_CLI_ERROR_CODE,
  emitMutError,
  mutErrorCode,
  mutErrorMessage,
  mutationFailureLogPath,
  writeMutFailureDiagnostic
} from '../../../../src/cli/commands/mut-failure-diagnostic.js';

declareDimensions('tests/unit/cli/commands/mut-failure-diagnostic.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-mut-diag-'));
  roots.push(root);
  return root;
}

function emit(err: unknown, diagnosticPath?: string): Record<string, unknown> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  emitMutError(io, err, diagnosticPath);
  return JSON.parse(captured.stderrText()) as Record<string, unknown>;
}

function errorWithCode(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function noStackError(message: string): Error {
  const err = new Error(message);
  Object.defineProperty(err, 'stack', { value: undefined, configurable: true });
  return err;
}

describe('(behavior) error code and message mapping', () => {
  it('when an error carries a MUT_ code, should keep it and fall back otherwise', () => {
    // given: errors with valid named codes, bad codes and non-object shapes
    // when: mutErrorCode maps each failure
    // then: only MUT_ + upper snake-case codes survive and all others become MUT_FAILED
    expect(mutErrorCode(errorWithCode('x', 'MUT_TOOLCHAIN_UNAVAILABLE'))).toBe(
      'MUT_TOOLCHAIN_UNAVAILABLE'
    );
    expect(mutErrorCode({ code: 'mut_lowercase' })).toBe(MUT_CLI_ERROR_CODE);
    expect(mutErrorCode({ code: 42 })).toBe(MUT_CLI_ERROR_CODE);
    expect(mutErrorCode(new Error('no code'))).toBe(MUT_CLI_ERROR_CODE);
    expect(mutErrorCode('plain string')).toBe(MUT_CLI_ERROR_CODE);
    expect(mutErrorCode(null)).toBe(MUT_CLI_ERROR_CODE);
  });

  it('when the failure is an Error or another value, should render a message', () => {
    // given: an Error, a string and a number
    // when: mutErrorMessage converts them
    // then: Error messages and bare strings pass through and other values stringify
    expect(mutErrorMessage(new Error('boom'))).toBe('boom');
    expect(mutErrorMessage('raw failure')).toBe('raw failure');
    expect(mutErrorMessage(42)).toBe('42');
  });

  it('when an error has no usable details, should still build an empty data object', () => {
    // given: failures whose details are missing, null or not an object
    // when: emitMutError prints them without a diagnostic path
    // then: every envelope has empty data except the object-shaped details
    expect(emit(null).data).toEqual({});
    const stringDetails = emit(Object.assign(new Error('string details'), { details: 'nope' }));
    expect(stringDetails.data).toEqual({});
    const nullDetails = emit(Object.assign(new Error('null details'), { details: null }));
    expect(nullDetails.data).toEqual({});
    const objectDetails = emit(
      Object.assign(new Error('object details'), { details: { kept: true } })
    );
    expect(objectDetails.data).toEqual({ kept: true });
  });
});

describe('(render) envelope without a diagnostic file', () => {
  it('when no diagnostic path is given, should omit strykerLog and name the named code', () => {
    // given: a named failure carrying both a Stryker log and another detail
    // when: emitMutError prints without a diagnostic path
    // then: stderr is the JSON envelope with the named code, detail kept and log dropped
    const err = Object.assign(new Error('initial test run failed'), {
      code: 'MUT_FAILED',
      details: { strykerLog: 'ERROR raw log line', other: 'kept' }
    });
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    emitMutError(io, err);
    expect(captured.stdout).toEqual([]);
    const envelope = JSON.parse(captured.stderrText()) as Record<string, unknown>;
    expect(envelope).toMatchObject({
      ok: false,
      command: 'mut',
      code: 'MUT_FAILED',
      message: 'initial test run failed',
      data: { other: 'kept' },
      nextActions: []
    });
    expect((envelope.data as Record<string, unknown>).strykerLog).toBeUndefined();
    expect((envelope.data as Record<string, unknown>).diagnosticPath).toBeUndefined();
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) diagnostic file writes', () => {
  it('when a diagnostic path is given, should write the file and point the envelope at it', () => {
    // given: a named error with a cause chain and a Stryker log, under a nested path
    // when: emitMutError writes and prints the failure
    // then: the file holds the error, cause and trimmed log while stderr names its path
    const root = makeRoot();
    const diagnosticPath = join(root, 'nested', 'reports', 'stryker-failure.log');
    const err = errorWithCode('initial test run failed', 'MUT_TOOLCHAIN_UNAVAILABLE');
    Object.assign(err, {
      cause: new Error('runner startup failed'),
      details: { strykerLog: 'ERROR One or more tests resulted in an error: EPERM\n  ', other: 'v' }
    });
    const envelope = emit(err, diagnosticPath);
    expect(existsSync(diagnosticPath)).toBe(true);
    const body = readFileSync(diagnosticPath, 'utf8');
    expect(body).toContain('# peaks mut failure diagnostic');
    expect(body).toContain('code: MUT_TOOLCHAIN_UNAVAILABLE');
    expect(body).toContain('message: initial test run failed');
    expect(body).toContain('## Error');
    expect(body).toContain('initial test run failed');
    expect(body).toContain('## Cause chain');
    expect(body).toContain('runner startup failed');
    expect(body).toContain('## Stryker log');
    expect(body).toContain('ERROR One or more tests resulted in an error: EPERM');
    expect(body).not.toContain('EPERM\n  \n');
    expect(envelope.data).toMatchObject({ diagnosticPath, other: 'v' });
    expect((envelope.data as Record<string, unknown>).strykerLog).toBeUndefined();
    expect(envelope.nextActions).toEqual([`Read the Stryker diagnostic log at ${diagnosticPath}`]);
    expect(process.exitCode).toBe(1);
  });

  it('when the diagnostic path cannot be written, should report the write failure', () => {
    // given: a diagnostic path whose parent path is an existing file
    // when: writeMutFailureDiagnostic and emitMutError try to write there
    // then: the result is a failed discriminated arm and the envelope names the reason
    const root = makeRoot();
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, 'file', 'utf8');
    const diagnosticPath = join(blocker, 'stryker-failure.log');
    const direct = writeMutFailureDiagnostic(diagnosticPath, new Error('write fail'), {});
    expect(direct.ok).toBe(false);
    if (!direct.ok) expect(direct.reason.length).toBeGreaterThan(0);

    const envelope = emit(errorWithCode('original failure', 'MUT_CUSTOM'), diagnosticPath);
    const data = envelope.data as Record<string, unknown>;
    expect(data.diagnosticPath).toBeUndefined();
    expect(typeof data.diagnosticWriteFailure).toBe('string');
    expect(envelope.nextActions).toEqual([]);
    expect(envelope.code).toBe('MUT_CUSTOM');
    expect(process.exitCode).toBe(1);
  });
});

describe('(a11y) diagnostic log rendering edge cases', () => {
  it('when the out path is relative or absolute, should place the failure log beside it', () => {
    // given: absolute and relative report output paths
    // when: mutationFailureLogPath derives the diagnostic location
    // then: stryker-failure.log sits in the same directory as the report
    const root = makeRoot();
    expect(mutationFailureLogPath(join(root, 'out', 'mut-report.json'))).toBe(
      join(root, 'out', 'stryker-failure.log')
    );
    expect(mutationFailureLogPath('out/mut-report.json')).toBe(
      join(dirname(resolve('out/mut-report.json')), 'stryker-failure.log')
    );
  });

  it('when the error is a non-Error or has no stack, should still render an Error section', () => {
    // given: a stackless Error, a plain string, a null failure and a non-string log detail
    // when: writeMutFailureDiagnostic renders each
    // then: the message or stringified value appears and unavailable sections are omitted
    const root = makeRoot();
    const stackless = join(root, 'stackless.log');
    const okStackless = writeMutFailureDiagnostic(stackless, noStackError('no stack here'), {
      strykerLog: '   '
    });
    expect(okStackless).toEqual({ ok: true, path: stackless });
    const stacklessBody = readFileSync(stackless, 'utf8');
    expect(stacklessBody).toContain('## Error\nno stack here');
    expect(stacklessBody).not.toContain('## Cause chain');
    expect(stacklessBody).not.toContain('## Stryker log');

    const plain = join(root, 'plain.log');
    writeMutFailureDiagnostic(plain, 'plain failure', { strykerLog: 123 });
    const plainBody = readFileSync(plain, 'utf8');
    expect(plainBody).toContain('## Error\nplain failure');
    expect(plainBody).not.toContain('## Stryker log');

    const empty = join(root, 'null.log');
    writeMutFailureDiagnostic(empty, null, {});
    expect(readFileSync(empty, 'utf8')).toContain('## Error\nnull');
  });

  it('when causes are strings, objects, functions or stackless errors, should serialise each', () => {
    // given: four top-level errors carrying each supported cause shape
    // when: writeMutFailureDiagnostic renders each cause chain
    // then: strings stay raw, objects JSON-serialise, functions fall back and stackless Errors use messages
    const root = makeRoot();
    const cases: Array<{ name: string; cause: unknown; expected: string }> = [
      { name: 'string', cause: 'root cause text', expected: 'root cause text' },
      { name: 'object', cause: { code: 'E_CAUSE' }, expected: '{"code":"E_CAUSE"}' },
      { name: 'function', cause: () => undefined, expected: 'unserialisable cause' },
      { name: 'stackless', cause: noStackError('stackless cause'), expected: 'stackless cause' }
    ];
    for (const item of cases) {
      const path = join(root, `${item.name}.log`);
      const err = Object.assign(new Error(`top ${item.name}`), { cause: item.cause });
      writeMutFailureDiagnostic(path, err, {});
      const body = readFileSync(path, 'utf8');
      expect(body).toContain('## Cause chain');
      expect(body).toContain(item.expected);
    }
  });

  it('when the cause chain is deeper than the bound, should stop after four links', () => {
    // given: a five-link Error cause chain
    // when: writeMutFailureDiagnostic renders the failure
    // then: causes one through four appear and the fifth is omitted
    const root = makeRoot();
    const path = join(root, 'deep.log');
    const rootError = new Error('root-error');
    let current: Error = rootError;
    for (let index = 1; index <= 5; index += 1) {
      const next = new Error(`cause-level-${index}`);
      (current as Error & { cause?: unknown }).cause = next;
      current = next;
    }
    writeMutFailureDiagnostic(path, rootError, {});
    const body = readFileSync(path, 'utf8');
    for (let index = 1; index <= 4; index += 1) {
      expect(body).toContain(`cause-level-${index}`);
    }
    expect(body).not.toContain('cause-level-5');
  });
});
