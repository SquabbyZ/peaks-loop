// tests/unit/cli/commands/bee-commands.test.ts
//
// `peaks bee export`: success envelope, real tarball write, every writer
// error branch, invalid ids, project-root fallbacks and parent registration.
// Import coverage lives in bee-commands-import.test.ts.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerBeeCommands } from '../../../../src/cli/commands/bee-commands.js';
import { seedBee, runBee } from './_bee-commands-fixture.js';

declareDimensions('tests/unit/cli/commands/bee-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-bee-export-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('Scenario: behavior — bee export', () => {
  it('when the bee is shareable, should write a bundle and report the candidate landing note', async () => {
    // given: a shareable bee_release row and an output path
    // when: bee export runs with --json
    // then: the output tarball exists and the envelope reports kind bee and candidate
    seedBee(ws.path, 1, 1);
    const out = join(ws.path, 'exported.tar.gz');
    const { exitCode, envelope } = await runBee([
      'export',
      '--bee',
      '1',
      '--out',
      out,
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('bee.export');
    expect(envelope.data).toMatchObject({
      outPath: out,
      kind: 'bee',
      assetId: 1,
      importedAs: 'candidate'
    });
    expect(existsSync(out)).toBe(true);
    expect(envelope.nextActions?.[0]).toContain('peaks bee import --in');
  });

  it('when the bee id is missing from the store, should fail BUNDLE_ASSET_NOT_FOUND', async () => {
    // given: a workspace with no bee_release rows
    // when: bee export requests id 999 with --json
    // then: the failure envelope names the missing asset and exit code is 1
    const { exitCode, envelope } = await runBee([
      'export',
      '--bee',
      '999',
      '--out',
      join(ws.path, 'none.tar.gz'),
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'BUNDLE_ASSET_NOT_FOUND',
      data: { bee: '999' }
    });
    expect(envelope.nextActions?.[0]).toContain('peaks asset status');
  });

  it('when the bee is not shareable, should fail SHARE_BUNDLE_NOT_SHAREABLE', async () => {
    // given: a bee_release row with shareable=0
    // when: bee export runs with --json
    // then: the failure envelope carries the not-shareable code and exit 1
    seedBee(ws.path, 2, 0);
    const { exitCode, envelope } = await runBee([
      'export',
      '--bee',
      '2',
      '--out',
      join(ws.path, 'blocked.tar.gz'),
      '--project',
      ws.path,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'SHARE_BUNDLE_NOT_SHAREABLE' });
    expect(envelope.nextActions?.[0]).toContain('shareable=true');
  });

  it('when --project points at a file, should report the generic BEE_EXPORT_FAILED failure', async () => {
    // given: --project pointing at a regular file
    // when: bee export runs with --json
    // then: the export catches the filesystem error as BEE_EXPORT_FAILED
    const file = join(ws.path, 'not-a-dir');
    writeFileSync(file, 'file', 'utf8');
    const { exitCode, envelope } = await runBee([
      'export',
      '--bee',
      '1',
      '--out',
      join(ws.path, 'x.tar.gz'),
      '--project',
      file,
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'BEE_EXPORT_FAILED' });
  });

  it('when --bee is zero or non-numeric, should fail INVALID_BEE_ID with exit 1', async () => {
    // given: --bee 0 with --json and --bee abc without --json
    // when: bee export runs for each
    // then: each refuses INVALID_BEE_ID and reports exit code 1
    const zero = await runBee([
      'export',
      '--bee',
      '0',
      '--out',
      join(ws.path, 'z.tar.gz'),
      '--json'
    ]);
    expect(zero.exitCode).toBe(1);
    expect(zero.envelope).toMatchObject({
      ok: false,
      code: 'INVALID_BEE_ID',
      data: { bee: '0' }
    });
    process.exitCode = 0;
    const text = await runBee(['export', '--bee', 'abc', '--out', join(ws.path, 'a.tar.gz')]);
    expect(text.exitCode).toBe(1);
    expect(text.stdout).toEqual([]);
    expect(text.stderr.join('\n')).toContain('INVALID_BEE_ID');
  });

  it('when --project is omitted without a marker, should fall back to process.cwd()', async () => {
    // given: a shareable bee in the cwd temp workspace and no project marker
    // when: bee export runs without --project
    // then: the export resolves cwd and succeeds
    seedBee(ws.path, 1, 1);
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    const out = join(ws.path, 'cwd.tar.gz');
    const { exitCode, envelope } = await runBee(['export', '--bee', '1', '--out', out, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ outPath: out, kind: 'bee' });
  });

  it('when --project is omitted inside a git root, should resolve through findProjectRoot', async () => {
    // given: a git marker in the cwd workspace plus a seeded shareable bee
    // when: bee export runs without --project
    // then: findProjectRoot supplies the project root and the export succeeds
    mkdirSync(join(ws.path, '.git'));
    seedBee(ws.path, 1, 1);
    const out = join(ws.path, 'git.tar.gz');
    const { exitCode, envelope } = await runBee(['export', '--bee', '1', '--out', out, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ outPath: out, kind: 'bee' });
  });
});

describe('Scenario: integration — registration surface', () => {
  it('when a bee parent already exists, should attach export and import to it', () => {
    // given: a commander program that already has a bee group
    // when: registerBeeCommands runs
    // then: the existing group owns export and import with their options
    const { io } = makeCapturedIo();
    const program = new Command();
    const existing = program.command('bee');
    registerBeeCommands(program, io);
    expect(program.commands.filter((candidate) => candidate.name() === 'bee')).toHaveLength(1);
    expect(existing.commands.map((candidate) => candidate.name())).toEqual(['export', 'import']);
    const exportCmd = existing.commands.find((candidate) => candidate.name() === 'export');
    expect(exportCmd?.options.map((option) => option.long)).toEqual(
      expect.arrayContaining(['--bee', '--out', '--project', '--json'])
    );
  });

  it('when a fresh program registers bee commands, should create the bee parent group', () => {
    // given: a bare commander program with no bee group
    // when: registerBeeCommands runs
    // then: a top-level bee group with export and import is created
    const { io } = makeCapturedIo();
    const program = new Command();
    registerBeeCommands(program, io);
    const bee = program.commands.find((candidate) => candidate.name() === 'bee');
    expect(bee).toBeDefined();
    expect(bee?.commands.map((candidate) => candidate.name())).toEqual(['export', 'import']);
  });
});

describe('Scenario: render — export without --json', () => {
  it('when export succeeds without --json, should print data JSON and the next-action line', async () => {
    // given: a shareable bee and no --json flag
    // when: bee export runs
    // then: stdout carries the data object and the import next action
    seedBee(ws.path, 1, 1);
    const out = join(ws.path, 'plain.tar.gz');
    const { stdout, stderr, exitCode } = await runBee([
      'export',
      '--bee',
      '1',
      '--out',
      out,
      '--project',
      ws.path
    ]);
    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    const text = stdout.join('\n');
    expect(text).toContain('"kind": "bee"');
    expect(text).toContain('next: Receiver must run');
  });
});
