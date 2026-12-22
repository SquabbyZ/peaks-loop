// tests/unit/cli/commands/smoke-commands-define.test.ts
//
// Branch coverage for `peaks smoke define`: missing-input refusal, --paths
// parsing and dedupe, --from-file validation and source/category mapping,
// file parse/read failures, project-root resolution and human/JSON rendering.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/smoke-commands-define.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import { registerSmokeDefine } from '../../../../src/cli/commands/smoke-commands-define.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type StoredPath = {
  id: string;
  name: string;
  source: string;
  category?: string;
  status: string;
  history: unknown[];
  registeredAt: string;
};

type StoredState = { version: number; paths: StoredPath[] };

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function stateFile(root: string): string {
  return join(root, '.peaks', 'smoke-paths.json');
}

function readState(root: string): StoredState {
  return JSON.parse(readFileSync(stateFile(root), 'utf8')) as StoredState;
}

function writeState(root: string, paths: StoredPath[]): void {
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(stateFile(root), JSON.stringify({ version: 1, paths }, null, 2), 'utf8');
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

async function runDefine(
  args: readonly string[]
): Promise<{ captured: CapturedIo; exitCode: string | number | null | undefined }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const smoke = program.command('smoke');
  registerSmokeDefine(smoke, io);
  process.exitCode = 0;
  await program.parseAsync(['smoke', 'define', ...args], { from: 'user' });
  return { captured, exitCode: process.exitCode };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  ws = useTmpWorkspace('peaks-smoke-define-');
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) input validation and --paths mode', () => {
  it('when neither --paths nor --from-file is given, should fail INVALID_INPUT', async () => {
    // given: a define invocation with no path source
    // when: smoke define runs in JSON mode
    // then: INVALID_INPUT is printed and no state file is written
    const { captured } = await runDefine(['--project', ws.path, '--json']);

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'smoke.define',
      code: 'INVALID_INPUT',
      message: 'provide --paths or --from-file',
      data: {},
      nextActions: []
    });
    expect(existsSync(stateFile(ws.path))).toBe(false);
  });

  it('when --paths lists names with blanks and duplicates, should trim, skip blanks and dedupe by id', async () => {
    // given: a comma list with whitespace, empty entries and two spellings of one id
    // when: smoke define runs in JSON mode
    // then: registered counts all non-empty entries while state stores unique ids
    const { captured, exitCode } = await runDefine([
      '--project',
      ws.path,
      '--paths',
      ' Login flow , ,Logout , login flow ',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('smoke.define');
    expect(envelope.data).toMatchObject({
      projectRoot: ws.path,
      registered: 3,
      total: 2
    });
    expect(envelope.nextActions).toEqual([
      'Run `peaks smoke run` to record the next regression run.'
    ]);
    const state = readState(ws.path);
    expect(state.paths.map((p) => p.id)).toEqual(['logout', 'login-flow']);
    for (const path of state.paths) {
      expect(path).toMatchObject({ source: 'manual', status: 'pending', history: [] });
      expect(Number.isNaN(Date.parse(path.registeredAt))).toBe(false);
    }
    expect(exitCode).toBe(0);
  });

  it('when smoke state already has paths, should keep them and append new ones', async () => {
    // given: an existing state file holding one path
    // when: smoke define adds a different path by --paths
    // then: the existing path survives and total includes both
    writeState(ws.path, [
      {
        id: 'existing',
        name: 'Existing',
        source: 'manual',
        status: 'pending',
        history: [],
        registeredAt: '2026-01-01T00:00:00.000Z'
      }
    ]);

    const { captured } = await runDefine(['--project', ws.path, '--paths', 'New path', '--json']);

    expect(envelopeOf(captured).data).toMatchObject({
      projectRoot: ws.path,
      registered: 1,
      total: 2
    });
    expect(readState(ws.path).paths.map((p) => p.id)).toEqual(['existing', 'new-path']);
  });

  it('when both --paths and --from-file are provided, should use the paths list', async () => {
    // given: both a valid paths list and a nonexistent from-file argument
    // when: smoke define runs
    // then: the paths list wins and the missing file is never read
    const { captured } = await runDefine([
      '--project',
      ws.path,
      '--paths',
      'List path',
      '--from-file',
      join(ws.path, 'missing.json'),
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ registered: 1, total: 1 });
    expect(readState(ws.path).paths[0]?.name).toBe('List path');
  });
});

describe('(integration) --from-file mode and parse failures', () => {
  it('when --from-file has valid, invalid and missing sources, should map each to a critical path', async () => {
    // given: a JSON file with a valid source, an invalid source and no source/category fields
    // when: smoke define imports the file in JSON mode
    // then: valid sources survive, invalid or missing ones become manual, and categories are optional
    const file = join(ws.path, 'paths.json');
    writeFileSync(
      file,
      JSON.stringify([
        { name: 'Boss flow', source: 'boss-stated', category: 'login' },
        { name: 'Bad source', source: 'bogus' },
        { name: 'Missing source', category: 'misc' }
      ]),
      'utf8'
    );

    const { captured } = await runDefine(['--project', ws.path, '--from-file', file, '--json']);

    expect(envelopeOf(captured).data).toMatchObject({
      projectRoot: ws.path,
      registered: 3,
      total: 3
    });
    const paths = readState(ws.path).paths;
    expect(paths.map((p) => p.id)).toEqual(['boss-flow', 'bad-source', 'missing-source']);
    expect(paths[0]).toMatchObject({ source: 'boss-stated', category: 'login' });
    expect(paths[1]).toMatchObject({ source: 'manual' });
    expect(paths[1]?.category).toBeUndefined();
    expect(paths[2]).toMatchObject({ source: 'manual', category: 'misc' });
    for (const path of paths) {
      expect(path).toMatchObject({ status: 'pending', history: [] });
    }
  });

  it('when --from-file does not exist, should fail INVALID_FILE and write nothing', async () => {
    // given: a missing JSON path
    // when: smoke define runs in JSON mode
    // then: INVALID_FILE names the project root and no state file exists
    const missing = join(ws.path, 'does-not-exist.json');
    const { captured } = await runDefine(['--project', ws.path, '--from-file', missing, '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'smoke.define',
      code: 'INVALID_FILE',
      data: { projectRoot: ws.path }
    });
    expect(envelope.message).toContain('failed to load --from-file:');
    expect(existsSync(stateFile(ws.path))).toBe(false);
  });

  it('when --from-file is not valid JSON, should fail INVALID_FILE without writing state', async () => {
    // given: a file holding malformed JSON
    // when: smoke define imports it in JSON mode
    // then: INVALID_FILE is emitted and the json parse error is reported
    const bad = join(ws.path, 'bad.json');
    writeFileSync(bad, '{ not json', 'utf8');
    const { captured } = await runDefine(['--project', ws.path, '--from-file', bad, '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_FILE');
    expect(envelope.message).toContain('failed to load --from-file:');
    expect(existsSync(stateFile(ws.path))).toBe(false);
  });
});

describe('(integration) project root resolution', () => {
  it('when --project is omitted inside a git root, should resolve the project root', async () => {
    // given: a git-marked root and a nested cwd inside it
    // when: smoke define runs without --project from the nested directory
    // then: the resolved project root is the git root and its state file is written
    mkdirSync(join(ws.path, '.git'), { recursive: true });
    mkdirSync(join(ws.path, 'nested'), { recursive: true });
    process.chdir(join(ws.path, 'nested'));

    const { captured } = await runDefine(['--paths', 'Rooted path', '--json']);

    const envelope = envelopeOf(captured);
    expect(String(envelope.data['projectRoot']).toLowerCase()).toBe(ws.path.toLowerCase());
    expect(readState(ws.path).paths[0]?.id).toBe('rooted-path');
  });

  it('when --project is omitted without any marker, should fall back to cwd', async () => {
    // given: a workspace with no git or config marker
    // when: smoke define runs without --project
    // then: process.cwd() is used as the project root and receives the state
    const { captured } = await runDefine(['--paths', 'Cwd path', '--json']);

    const envelope = envelopeOf(captured);
    expect(String(envelope.data['projectRoot']).toLowerCase()).toBe(ws.path.toLowerCase());
    expect(existsSync(stateFile(ws.path))).toBe(true);
  });
});

describe('(render) human-readable success output', () => {
  it('when define succeeds without --json, should print the data followed by the next action', async () => {
    // given: a fresh project root and a paths list
    // when: smoke define runs without --json
    // then: stdout carries the data JSON and the next action line
    const { captured, exitCode } = await runDefine(['--project', ws.path, '--paths', 'Human path']);

    expect(JSON.parse(captured.stdout[0] ?? '{}')).toMatchObject({
      projectRoot: ws.path,
      registered: 1,
      total: 1
    });
    expect(captured.stdout[1]).toBe(
      'next: Run `peaks smoke run` to record the next regression run.'
    );
    expect(exitCode).toBe(0);
  });
});

describe('(a11y) failure messages', () => {
  it('when no source flag is given without --json, should explain INVALID_INPUT on stderr', async () => {
    // given: a define invocation with no flags
    // when: smoke define runs without --json
    // then: stdout stays empty and stderr names INVALID_INPUT and the missing input
    const { captured } = await runDefine(['--project', ws.path]);

    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain('INVALID_INPUT: provide --paths or --from-file');
  });

  it('when --from-file is missing without --json, should print INVALID_FILE on stderr', async () => {
    // given: a nonexistent from-file path
    // when: smoke define runs without --json
    // then: stderr names INVALID_FILE and the from-file load failure
    const { captured } = await runDefine([
      '--project',
      ws.path,
      '--from-file',
      join(ws.path, 'missing.json')
    ]);

    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain('INVALID_FILE: failed to load --from-file:');
  });
});
