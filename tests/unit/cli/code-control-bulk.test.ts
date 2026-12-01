// tests/unit/cli/code-control-bulk.test.ts
//
// `peaks code control bulk record|show` — the CLI surface over the
// bulk-transform evidence record. `record` validates the evidence, resolves the
// transform script inside the project, checks the declared sha256 against the
// file on disk, and stores the record under the session; `show` reads it back.
// Every refusal is a CommanderError with an exit code, never process.exit.
//
// Dimensions covered: behavior, render, a11y, integration (the command writes
// and reads real files in a throwaway project root).
//
// Dimensions omitted: none.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { registerCodeControlBulkCommand } from '~/src/cli/commands/code-control-bulk-command.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { makeProgram as makeWholeGroupProgram } from './_code-control-helpers.js';

declareDimensions('tests/unit/cli/code-control-bulk.test.ts', [
  'behavior',
  'render',
  'a11y',
  'integration'
]);

const RID = 'rid-537';
const SID = '2026-11-30-session-bulk';
const SCRIPT_REL = 'scripts/bulk.mjs';
const SCRIPT_TEXT = 'console.log("bulk");\n';
const SCRIPT_SHA = createHash('sha256').update(SCRIPT_TEXT).digest('hex');

/** The bulk group mounted under `peaks code control` with the given sink. */
function mount(io: unknown): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const control = code.command('control', { hidden: true });
  registerCodeControlBulkCommand(control, io as never);
  program.exitOverride();
  return program;
}

/** Run the argv; resolve to the rejection, or undefined when it settles. */
function run(program: Command, argv: string[]): Promise<unknown> {
  return program.parseAsync(argv).then(
    () => undefined,
    (rejection: unknown) => rejection
  );
}

/** A throwaway project root holding the transform script at its usual path. */
function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-bulk-cli-'));
  const scriptFile = join(root, SCRIPT_REL);
  mkdirSync(dirname(scriptFile), { recursive: true });
  writeFileSync(scriptFile, SCRIPT_TEXT, 'utf8');
  return root;
}

/** A complete evidence record that validates, with overridable fields. */
function evidence(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    scriptPath: SCRIPT_REL,
    scriptSha256: SCRIPT_SHA,
    detectorCmd: 'node scripts/detect.mjs',
    iterations: 2,
    misses: 0,
    changedFileCount: 12,
    closed: true,
    ...overrides
  };
}

function writeEvidenceFile(root: string, value: unknown): string {
  const file = join(root, 'evidence.json');
  writeFileSync(file, JSON.stringify(value), 'utf8');
  return file;
}

function recordFile(root: string, rid = RID, sid = SID): string {
  return join(root, '.peaks', '_runtime', sid, 'rd', `bulk-${rid}.json`);
}

function recordArgv(root: string, input: string, extra: string[] = []): string[] {
  return [
    'node',
    'peaks',
    'code',
    'control',
    'bulk',
    'record',
    '--rid',
    RID,
    '--input',
    input,
    '--project',
    root,
    '--session-id',
    SID,
    ...extra
  ];
}

function showArgv(root: string, extra: string[] = [], rid = RID): string[] {
  return [
    'node',
    'peaks',
    'code',
    'control',
    'bulk',
    'show',
    '--rid',
    rid,
    '--project',
    root,
    '--session-id',
    SID,
    ...extra
  ];
}

describe('Scenario: behavior — record then show round-trips the evidence', () => {
  it('when a record is stored and shown with --json, should return the same evidence', async () => {
    // given: a project with the script and a valid evidence file
    // when: record stores it and show reads it back with --json
    // then: the read-back document equals the validated evidence
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence());
    const recordRun = makeCapturedIo();

    expect(await run(mount(recordRun.io), recordArgv(root, input, ['--json']))).toBeUndefined();
    expect(JSON.parse(recordRun.captured.text())).toEqual({
      ok: true,
      data: { path: recordFile(root), evidence: evidence() }
    });

    const showRun = makeCapturedIo();
    expect(await run(mount(showRun.io), showArgv(root, ['--json']))).toBeUndefined();
    expect(JSON.parse(showRun.captured.text())).toEqual({ ok: true, data: evidence() });
  });

  it('when a record is stored without --json, should print the record path', async () => {
    // given: a project with the script and a valid evidence file
    // when: record runs in plain mode
    // then: the emitted line is the record path
    const root = tempProject();
    const { io, captured } = makeCapturedIo();

    await run(mount(io), recordArgv(root, writeEvidenceFile(root, evidence())));

    expect(captured.stdout).toEqual([`${recordFile(root)}\n`]);
  });

  it('when a record is stored, should write pretty JSON with a trailing newline', async () => {
    // given: a project with the script and a valid evidence file
    // when: record stores the evidence
    // then: the file on disk is the validated document, indented, newline-terminated
    const root = tempProject();
    await run(mount(makeCapturedIo().io), recordArgv(root, writeEvidenceFile(root, evidence())));

    expect(readFileSync(recordFile(root), 'utf8')).toBe(`${JSON.stringify(evidence(), null, 2)}\n`);
  });

  it('when a stored record is shown without --json, should print the summary line', async () => {
    // given: a project with a stored record
    // when: show runs in plain mode
    // then: the line carries rid, closure, counts and the script path
    const root = tempProject();
    await run(mount(makeCapturedIo().io), recordArgv(root, writeEvidenceFile(root, evidence())));
    const { io, captured } = makeCapturedIo();

    await run(mount(io), showArgv(root));

    expect(captured.stdout).toEqual([
      `rid=${RID} closed=true iterations=2 misses=0 changed=12 script=${SCRIPT_REL}\n`
    ]);
  });

  it('when the group is registered without an output sink, should still store the record', async () => {
    // given: a command group mounted with no stdout writer
    // when: record succeeds
    // then: the record is written and no emit crash occurs
    const root = tempProject();

    expect(
      await run(mount({}), recordArgv(root, writeEvidenceFile(root, evidence())))
    ).toBeUndefined();
    expect(existsSync(recordFile(root))).toBe(true);
  });
});

describe('Scenario: a11y — record refuses evidence it cannot trust', () => {
  it('when the evidence fails validation, should refuse with INVALID_BULK_EVIDENCE and the error code', async () => {
    // given: an evidence file whose misses is negative
    // when: record validates it
    // then: the refusal names INVALID_MISSES and exits 2
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence({ misses: -1 }));

    const rejection = await run(mount({}), recordArgv(root, input));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'INVALID_BULK_EVIDENCE' });
    expect((rejection as Error).message).toContain('INVALID_MISSES');
  });

  it('when the evidence file is absent, should refuse with INVALID_BULK_EVIDENCE', async () => {
    // given: a path that does not exist
    // when: record tries to read it
    // then: the refusal names the unreadable file and exits 2
    const root = tempProject();
    const missing = join(root, 'absent.json');

    const rejection = await run(mount({}), recordArgv(root, missing));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'INVALID_BULK_EVIDENCE' });
    expect((rejection as Error).message).toContain('cannot read bulk evidence file');
  });

  it('when the evidence file is not JSON, should refuse with INVALID_BULK_EVIDENCE', async () => {
    // given: an evidence file containing unparseable text
    // when: record parses it
    // then: the refusal names the unreadable file and exits 2
    const root = tempProject();
    const input = join(root, 'broken.json');
    writeFileSync(input, '{not json', 'utf8');

    const rejection = await run(mount({}), recordArgv(root, input));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'INVALID_BULK_EVIDENCE' });
    expect((rejection as Error).message).toContain('cannot read bulk evidence file');
  });

  it('when the script file is missing, should refuse with SCRIPT_MISSING', async () => {
    // given: evidence naming a script that is not on disk
    // when: record resolves the script
    // then: the refusal names the missing file and exits 2
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence({ scriptPath: 'scripts/absent.mjs' }));

    const rejection = await run(mount({}), recordArgv(root, input));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'SCRIPT_MISSING' });
    expect((rejection as Error).message).toContain('script file not found');
  });

  it('when the declared sha does not match the file, should refuse with SCRIPT_SHA_MISMATCH', async () => {
    // given: evidence whose declared sha is not the script's sha
    // when: record computes the file hash
    // then: the refusal carries both hashes and exits 2
    const root = tempProject();
    const declared = 'b'.repeat(64);
    const input = writeEvidenceFile(root, evidence({ scriptSha256: declared }));

    const rejection = await run(mount({}), recordArgv(root, input));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'SCRIPT_SHA_MISMATCH' });
    expect((rejection as Error).message).toContain(declared);
    expect((rejection as Error).message).toContain(SCRIPT_SHA);
  });

  it('when the script path climbs out of the project, should refuse with SCRIPT_PATH_UNSAFE', async () => {
    // given: evidence naming a script above the project root
    // when: record resolves the script
    // then: traversal is refused and exits 2
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence({ scriptPath: '../outside.mjs' }));

    const rejection = await run(mount({}), recordArgv(root, input));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'SCRIPT_PATH_UNSAFE' });
    expect((rejection as Error).message).toContain('must stay inside the project');
  });

  it('when the script path is absolute, should refuse with SCRIPT_PATH_UNSAFE', async () => {
    // given: evidence naming an absolute script path
    // when: record resolves the script
    // then: an absolute path is refused and exits 2
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence({ scriptPath: '/etc/passwd' }));

    const rejection = await run(mount({}), recordArgv(root, input));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'SCRIPT_PATH_UNSAFE' });
  });

  it('when the rid is a traversal segment, should refuse with INVALID_BULK_RID', async () => {
    // given: an otherwise valid record run whose rid is ".."
    // when: record builds the record path
    // then: the unsafe rid is refused and exits 2
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence());
    const argv = recordArgv(root, input);
    argv[argv.indexOf(RID)] = '..';

    const rejection = await run(mount({}), argv);

    expect(rejection).toMatchObject({ exitCode: 2, code: 'INVALID_BULK_RID' });
    expect((rejection as Error).message).toContain('rid must be a safe path segment: ..');
  });

  it('when the rid carries a separator, should refuse with INVALID_BULK_RID', async () => {
    // given: a record run whose rid contains a slash
    // when: record builds the record path
    // then: the unsafe rid is refused and exits 2
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence());
    const argv = recordArgv(root, input);
    argv[argv.indexOf(RID)] = 'a/b';

    expect(await run(mount({}), argv)).toMatchObject({
      exitCode: 2,
      code: 'INVALID_BULK_RID'
    });
  });

  it('when the session id climbs out of the runtime tree, should refuse with INVALID_SESSION_ID', async () => {
    // given: a record run whose session id is a traversal segment
    // when: the session id is resolved
    // then: the unsafe session id is refused and exits 2
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence());
    const argv = recordArgv(root, input);
    argv[argv.indexOf(SID)] = '../escape';

    const rejection = await run(mount({}), argv);

    expect(rejection).toMatchObject({ exitCode: 2, code: 'INVALID_SESSION_ID' });
    expect((rejection as Error).message).toContain('session id must be a safe path segment');
  });

  it('when the session id is empty, should refuse rather than fall back to presence', async () => {
    // given: a record run with an empty --session-id value
    // when: the session id is resolved
    // then: the empty override is refused as unsafe, not replaced by a presence read
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence());
    const argv = recordArgv(root, input);
    argv[argv.indexOf(SID)] = '';

    expect(await run(mount({}), argv)).toMatchObject({
      exitCode: 2,
      code: 'INVALID_SESSION_ID'
    });
  });

  it('when no session is given and none is active, should refuse with BULK_SESSION_MISSING', async () => {
    // given: a record run with no --session-id and no presence lease
    // when: the session id is resolved
    // then: the refusal exits 1 and asks for the override
    const root = tempProject();
    const input = writeEvidenceFile(root, evidence());
    const argv = recordArgv(root, input);
    argv.splice(argv.indexOf('--session-id'), 2);

    const rejection = await run(mount({}), argv);

    expect(rejection).toMatchObject({ exitCode: 1, code: 'BULK_SESSION_MISSING' });
    expect((rejection as Error).message).toContain('no active session');
  });
});

describe('Scenario: a11y — show refuses a record it cannot trust', () => {
  it('when no record is stored, should refuse with BULK_RECORD_NOT_FOUND', async () => {
    // given: a project with no stored record for the rid
    // when: show reads it
    // then: the refusal names the rid and exits 2
    const root = tempProject();

    const rejection = await run(mount({}), showArgv(root, [], 'rid-404'));

    expect(rejection).toMatchObject({ exitCode: 2, code: 'BULK_RECORD_NOT_FOUND' });
    expect((rejection as Error).message).toContain('no bulk evidence record for rid "rid-404"');
  });

  it('when the stored document is not JSON, should treat it as missing', async () => {
    // given: a record slot containing unparseable text
    // when: show reads it
    // then: the fail-closed read refuses with BULK_RECORD_NOT_FOUND
    const root = tempProject();
    const file = recordFile(root);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '{not json', 'utf8');

    expect(await run(mount({}), showArgv(root))).toMatchObject({
      exitCode: 2,
      code: 'BULK_RECORD_NOT_FOUND'
    });
  });

  it('when the stored document does not validate, should treat it as missing', async () => {
    // given: a record slot containing JSON without the evidence fields
    // when: show reads it
    // then: the fail-closed read refuses with BULK_RECORD_NOT_FOUND
    const root = tempProject();
    const file = recordFile(root);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ rid: RID }), 'utf8');

    expect(await run(mount({}), showArgv(root))).toMatchObject({
      exitCode: 2,
      code: 'BULK_RECORD_NOT_FOUND'
    });
  });

  it('when show is given an unsafe rid, should refuse with INVALID_BULK_RID', async () => {
    // given: a show run whose rid is a traversal segment
    // when: show builds the record path
    // then: the unsafe rid is refused and exits 2
    const root = tempProject();

    expect(await run(mount({}), showArgv(root, [], '..'))).toMatchObject({
      exitCode: 2,
      code: 'INVALID_BULK_RID'
    });
  });
});

describe('Scenario: render — the bulk group mounts under peaks code control', () => {
  it('when the whole control group is registered, should expose bulk with record and show', () => {
    // given: a program with the control group registered
    // when: the command tree is inspected
    // then: bulk hangs under code control and both subcommands declare their options
    const program = makeWholeGroupProgram();
    const code = program.commands.find((command) => command.name() === 'code');
    const control = code?.commands.find((command) => command.name() === 'control');
    const bulk = control?.commands.find((command) => command.name() === 'bulk');
    const record = bulk?.commands.find((command) => command.name() === 'record');
    const show = bulk?.commands.find((command) => command.name() === 'show');
    const declaredOptions = (command: Command | undefined): unknown[] =>
      (command?.options ?? [])
        .filter((option) => option.flags.startsWith('--'))
        .map((option) => [option.flags, option.required, option.description]);

    expect(bulk?.description()).toBe('Record and read bulk-transform evidence');
    expect(bulk?.parent?.name()).toBe('control');
    expect(control?.parent?.name()).toBe('code');
    expect(record?.description()).toBe(
      'Validate bulk-transform evidence, check the script, and store the record'
    );
    expect(show?.description()).toBe('Print the bulk-transform evidence stored for a rid');
    expect(declaredOptions(record)).toEqual([
      ['--rid <rid>', true, 'slice request id'],
      ['--input <path>', true, 'path to the bulk evidence JSON file'],
      ['--project <path>', true, 'project root'],
      ['--session-id <sid>', true, 'override session id (default: read from active presence)'],
      ['--json', false, 'emit machine-readable JSON']
    ]);
    expect(declaredOptions(show)).toEqual([
      ['--rid <rid>', true, 'slice request id'],
      ['--project <path>', true, 'project root'],
      ['--session-id <sid>', true, 'override session id (default: read from active presence)'],
      ['--json', false, 'print the evidence JSON']
    ]);
  });
});
