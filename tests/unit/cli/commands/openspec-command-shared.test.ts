// tests/unit/cli/commands/openspec-command-shared.test.ts
//
// Shared helpers for `peaks openspec <verb>`: scan-option path translation,
// render-request loading, option shaping, archive remediation hints, and the
// JSON/human failure printers.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

import { OpenSpecArchiveError } from '../../../../src/services/openspec/openspec-archive-service.js';
import {
  failOpenSpec,
  loadRenderRequest,
  nextActionsForArchiveError,
  printArchiveError,
  printChangeNotFound,
  resolveScanOptions,
  toArchiveOptions,
  toRenderOptions,
  toValidateOptions
} from '../../../../src/cli/commands/openspec-command-shared.js';

declareDimensions('tests/unit/cli/commands/openspec-command-shared.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-shared-'));
  roots.push(root);
  return root;
}

function writeJsonFile(root: string, name: string, raw: string): string {
  const file = join(root, name);
  writeFileSync(file, raw, 'utf8');
  return file;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) option translation and archive hints', () => {
  it('when resolveScanOptions gets no project, should return an empty option bag', () => {
    // given: an undefined project path
    // when: resolveScanOptions is called
    // then: no openspecRoot is set
    expect(resolveScanOptions(undefined)).toEqual({});
  });

  it('when resolveScanOptions gets a project path, should append openspec and normalize trailing slashes', () => {
    // given: POSIX and Windows-style project paths with and without trailing slash
    // when: resolveScanOptions is called on each
    // then: the result is one normalized openspec root segment
    expect(resolveScanOptions('/tmp/proj')).toEqual({ openspecRoot: '/tmp/proj/openspec' });
    expect(resolveScanOptions('/tmp/proj/')).toEqual({ openspecRoot: '/tmp/proj/openspec' });
    expect(resolveScanOptions('C:\\proj\\')).toEqual({ openspecRoot: 'C:/proj/openspec' });
  });

  it('when render flags are unset or false, should omit apply and overwrite', () => {
    // given: undefined project and explicit false flags
    // when: toRenderOptions is called
    // then: the service options stay empty or carry only openspecRoot
    const none = toRenderOptions(undefined, { request: 'req.json' });
    expect(none).toEqual({});
    const rootOnly = toRenderOptions('/proj/', {
      request: 'req.json',
      apply: false,
      overwrite: false
    });
    expect(rootOnly).toEqual({ openspecRoot: '/proj/openspec' });
    expect('apply' in rootOnly).toBe(false);
    expect('overwrite' in rootOnly).toBe(false);
  });

  it('when render flags are true, should translate openspecRoot, apply and overwrite', () => {
    // given: a project path and both boolean flags set true
    // when: toRenderOptions is called
    // then: all three service options are set
    expect(toRenderOptions('/proj', { request: 'req.json', apply: true, overwrite: true })).toEqual(
      {
        openspecRoot: '/proj/openspec',
        apply: true,
        overwrite: true
      }
    );
  });

  it('when validate flags are unset or false, should omit preferExternal', () => {
    // given: undefined project and explicit false preferExternal
    // when: toValidateOptions is called
    // then: only openspecRoot is carried when a project is supplied
    expect(toValidateOptions(undefined, {})).toEqual({});
    const rootOnly = toValidateOptions('/proj/', { preferExternal: false });
    expect(rootOnly).toEqual({ openspecRoot: '/proj/openspec' });
    expect('preferExternal' in rootOnly).toBe(false);
  });

  it('when preferExternal is true, should translate it alongside openspecRoot', () => {
    // given: a project path and preferExternal true
    // when: toValidateOptions is called
    // then: both fields are produced
    expect(toValidateOptions('/proj', { preferExternal: true })).toEqual({
      openspecRoot: '/proj/openspec',
      preferExternal: true
    });
  });

  it('when archive flags are unset or false, should omit optional fields', () => {
    // given: undefined project and explicit false booleans
    // when: toArchiveOptions is called
    // then: only openspecRoot is present when a project is supplied
    expect(toArchiveOptions(undefined, {})).toEqual({});
    const rootOnly = toArchiveOptions('/proj/', {
      apply: false,
      force: false
    });
    expect(rootOnly).toEqual({ openspecRoot: '/proj/openspec' });
    expect('apply' in rootOnly).toBe(false);
    expect('force' in rootOnly).toBe(false);
  });

  it('when archive optional paths are supplied, should map them to service field names', () => {
    // given: every archive option set, including empty strings
    // when: toArchiveOptions is called
    // then: flags keep their names and paths use coverageSummaryPath/archiveDirName
    expect(
      toArchiveOptions('/proj', {
        apply: true,
        force: true,
        coverageSummary: '/coverage/summary.json',
        archiveDir: 'done'
      })
    ).toEqual({
      openspecRoot: '/proj/openspec',
      apply: true,
      force: true,
      coverageSummaryPath: '/coverage/summary.json',
      archiveDirName: 'done'
    });
    expect(
      toArchiveOptions('/proj', {
        apply: false,
        force: false,
        coverageSummary: '',
        archiveDir: ''
      })
    ).toEqual({
      openspecRoot: '/proj/openspec',
      coverageSummaryPath: '',
      archiveDirName: ''
    });
  });

  it('when archive error codes are mapped, should return the matching remediation hints', () => {
    // given: every OpenSpecArchiveError code
    // when: nextActionsForArchiveError is called with each code
    // then: each code yields its own ordered hint list
    expect(nextActionsForArchiveError('OPENSPEC_COVERAGE_GATE_PARTIAL')).toEqual([
      'Update the Coverage Evidence table to mark each failing requirement as covered',
      'Or re-run with --force to bypass the gate after confirming the gap is acceptable'
    ]);
    expect(nextActionsForArchiveError('OPENSPEC_COVERAGE_GATE_FAILED')).toEqual([
      'Add the missing Coverage Evidence or Capability Mapping block to proposal.md (see error.message)',
      'Or re-run with --force to bypass the gate after confirming the gap is acceptable'
    ]);
    expect(nextActionsForArchiveError('OPENSPEC_COVERAGE_EVIDENCE_MALFORMED')).toEqual([
      'Fix the proposal.md Coverage Evidence table — the heading exists but no parsable rows were found',
      'Expected shape: | capability | requirement | status | testAnchor | with status in {covered, partial, uncovered}'
    ]);
    expect(nextActionsForArchiveError('OPENSPEC_COVERAGE_EVIDENCE_MISSING')).toEqual([
      'Generate coverage/coverage-summary.json with the project coverage run (`node .husky/coverage-ratchet.mjs` in this repo)',
      'Or pass --coverage-summary <path> to point at an existing summary',
      'Or re-run with --force to bypass the gate'
    ]);
    expect(nextActionsForArchiveError('OPENSPEC_COVERAGE_EVIDENCE_STALE')).toEqual([
      'Re-generate coverage/coverage-summary.json, then re-run',
      'Or re-run with --force to bypass the gate after confirming the source delta is acceptable'
    ]);
    expect(nextActionsForArchiveError('OPENSPEC_COVERAGE_EVIDENCE_MISMATCH')).toEqual([
      'Inspect error.detail.mismatches[] — each entry lists the failing capability, file, and actual pct',
      'Close the coverage gap (add tests or update the Capability Mapping block in proposal.md)',
      'Or re-run with --force to bypass the gate after confirming the gap is acceptable'
    ]);
  });
});

describe('(integration) render request file loading', () => {
  it('when the request file holds a JSON object, should return the parsed object', async () => {
    // given: a temp file containing a render request object
    // when: loadRenderRequest reads it
    // then: the parsed object is returned unchanged
    const root = makeRoot();
    const file = writeJsonFile(
      root,
      'request.json',
      JSON.stringify({ changeId: 'chg-1', why: 'why', whatChanges: ['a'] })
    );
    await expect(loadRenderRequest(file)).resolves.toEqual({
      changeId: 'chg-1',
      why: 'why',
      whatChanges: ['a']
    });
  });

  it('when the request file is not valid JSON, should reject with the parse error', async () => {
    // given: a file containing broken JSON
    // when: loadRenderRequest reads it
    // then: the JSON parse rejection propagates
    const root = makeRoot();
    const file = writeJsonFile(root, 'broken.json', '{not-json');
    await expect(loadRenderRequest(file)).rejects.toThrow(SyntaxError);
  });

  it('when the request file is a JSON array or primitive, should reject as not an object', async () => {
    // given: files containing an array, null, a string and a number
    // when: loadRenderRequest reads each
    // then: each rejects with the must-be-an-object error
    const root = makeRoot();
    const values = ['[]', 'null', '"x"', '42'];
    for (let i = 0; i < values.length; i += 1) {
      const file = writeJsonFile(root, `bad-${i}.json`, values[i] as string);
      await expect(loadRenderRequest(file)).rejects.toThrow(
        'Render request file must contain a JSON object'
      );
    }
  });

  it('when the request file is missing, should reject with the read error', async () => {
    // given: a path that does not exist
    // when: loadRenderRequest reads it
    // then: the read failure propagates
    const root = makeRoot();
    await expect(loadRenderRequest(join(root, 'missing.json'))).rejects.toThrow(
      /ENOENT|no such file/i
    );
  });
});

describe('(render) JSON failure envelopes', () => {
  it('when failOpenSpec runs with --json and data, should print the failure envelope', () => {
    // given: a captured IO and an error with data and next actions
    // when: failOpenSpec prints it
    // then: stdout is a JSON envelope and exitCode becomes 1 while stderr stays empty
    const { io, captured } = makeCapturedIo();
    failOpenSpec(io, 'openspec.list', {
      code: 'OPENSPEC_LIST_FAILED',
      error: new Error('boom'),
      nextActions: ['fix the path'],
      json: true,
      data: { path: '/x' }
    });
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toBe('');
    expect(JSON.parse(captured.text()) as Envelope).toMatchObject({
      ok: false,
      command: 'openspec.list',
      code: 'OPENSPEC_LIST_FAILED',
      message: 'boom',
      data: { path: '/x' },
      nextActions: ['fix the path']
    });
  });

  it('when failOpenSpec runs with --json and no data, should emit an empty data object', () => {
    // given: a failure without data
    // when: failOpenSpec prints it as JSON
    // then: the envelope data field is {}
    const { io, captured } = makeCapturedIo();
    failOpenSpec(io, 'openspec.show', {
      code: 'OPENSPEC_SHOW_FAILED',
      error: 'plain failure',
      nextActions: [],
      json: true
    });
    expect(process.exitCode).toBe(1);
    expect(JSON.parse(captured.text()) as Envelope).toMatchObject({
      ok: false,
      code: 'OPENSPEC_SHOW_FAILED',
      data: {},
      nextActions: []
    });
  });

  it('when printChangeNotFound runs with --json, should print changeId data and a hint', () => {
    // given: a missing change id
    // when: printChangeNotFound prints it as JSON
    // then: the envelope names OPENSPEC_CHANGE_NOT_FOUND and the changes path hint
    const { io, captured } = makeCapturedIo();
    printChangeNotFound(io, 'openspec.render', 'chg-9', true);
    expect(process.exitCode).toBe(1);
    expect(JSON.parse(captured.text()) as Envelope).toEqual({
      ok: false,
      errorId: expect.any(String),
      command: 'openspec.render',
      code: 'OPENSPEC_CHANGE_NOT_FOUND',
      message: 'OpenSpec change chg-9 was not found',
      data: { changeId: 'chg-9' },
      warnings: [],
      nextActions: ['Verify openspec/changes/chg-9/ exists']
    });
  });

  it('when printArchiveError runs for each error code, should print the matching envelope', () => {
    // given: all six archive error codes, with detail on one and default detail on another
    // when: printArchiveError prints each as JSON
    // then: each envelope carries its code, message, detail and matching next actions
    const codes: Array<OpenSpecArchiveError['code']> = [
      'OPENSPEC_COVERAGE_GATE_PARTIAL',
      'OPENSPEC_COVERAGE_GATE_FAILED',
      'OPENSPEC_COVERAGE_EVIDENCE_MALFORMED',
      'OPENSPEC_COVERAGE_EVIDENCE_MISSING',
      'OPENSPEC_COVERAGE_EVIDENCE_STALE',
      'OPENSPEC_COVERAGE_EVIDENCE_MISMATCH'
    ];
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i];
      if (code === undefined) continue;
      const { io, captured } = makeCapturedIo();
      const error =
        i === 0
          ? new OpenSpecArchiveError(code, `msg ${code}`, { mismatches: [1] })
          : new OpenSpecArchiveError(code, `msg ${code}`);
      printArchiveError(io, error, true);
      const envelope = JSON.parse(captured.text()) as Envelope;
      expect(envelope).toMatchObject({
        ok: false,
        command: 'openspec.archive',
        code,
        message: `msg ${code}`,
        nextActions: nextActionsForArchiveError(code)
      });
      expect(envelope.data).toEqual(i === 0 ? { mismatches: [1] } : {});
      expect(process.exitCode).toBe(1);
    }
  });
});

describe('(a11y) human-facing failure text and exit codes', () => {
  it('when failOpenSpec runs without --json, should print code, message and hints on stderr', () => {
    // given: a captured IO and a failure with a hint
    // when: failOpenSpec prints it in human mode
    // then: stdout stays empty and stderr lists the code, message and - hint
    const { io, captured } = makeCapturedIo();
    failOpenSpec(io, 'openspec.archive', {
      code: 'OPENSPEC_ARCHIVE_FAILED',
      error: new Error('archive blew up'),
      nextActions: ['Check the change directory', 'Retry without --apply'],
      json: false
    });
    expect(process.exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe(
      [
        'OPENSPEC_ARCHIVE_FAILED: archive blew up',
        '- Check the change directory',
        '- Retry without --apply'
      ].join('\n')
    );
  });

  it('when failOpenSpec runs without a json flag, should treat it as human mode', () => {
    // given: a failure whose json field is undefined
    // when: failOpenSpec prints it
    // then: stderr carries the failure line rather than a JSON envelope
    const { io, captured } = makeCapturedIo();
    failOpenSpec(io, 'openspec.init', {
      code: 'OPENSPEC_INIT_FAILED',
      error: new Error('init failed'),
      nextActions: [],
      json: undefined
    });
    expect(process.exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe('OPENSPEC_INIT_FAILED: init failed');
  });

  it('when printChangeNotFound runs without --json, should print the code and hint on stderr', () => {
    // given: a missing change id
    // when: printChangeNotFound prints it in human mode
    // then: stderr carries the message and the verify hint
    const { io, captured } = makeCapturedIo();
    printChangeNotFound(io, 'openspec.show', 'chg-2', undefined);
    expect(process.exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe(
      [
        'OPENSPEC_CHANGE_NOT_FOUND: OpenSpec change chg-2 was not found',
        '- Verify openspec/changes/chg-2/ exists'
      ].join('\n')
    );
  });

  it('when printArchiveError runs without --json, should print all remediation hints on stderr', () => {
    // given: an archive error that carries three remediation hints
    // when: printArchiveError prints it in human mode
    // then: stderr lists the code, message and each hint prefixed with dash
    const { io, captured } = makeCapturedIo();
    const error = new OpenSpecArchiveError(
      'OPENSPEC_COVERAGE_EVIDENCE_MISSING',
      'coverage summary missing'
    );
    printArchiveError(io, error, false);
    expect(process.exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe(
      [
        'OPENSPEC_COVERAGE_EVIDENCE_MISSING: coverage summary missing',
        '- Generate coverage/coverage-summary.json with the project coverage run (`node .husky/coverage-ratchet.mjs` in this repo)',
        '- Or pass --coverage-summary <path> to point at an existing summary',
        '- Or re-run with --force to bypass the gate'
      ].join('\n')
    );
  });
});
