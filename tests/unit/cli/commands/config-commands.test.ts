// tests/unit/cli/commands/config-commands.test.ts
//
// `peaks config get|set|migrate|rollback|restore` through the registered
// Commander tree against temp home/project directories. The `node:os`
// homedir mock points every config path at the per-test sandbox.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const sandbox = vi.hoisted(() => ({ home: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import { registerConfigCommands } from '../../../../src/cli/commands/config-commands.js';

declareDimensions('tests/unit/cli/commands/config-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let home: string;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-config-cmd-');
  home = join(ws.path, 'home');
  mkdirSync(join(home, '.peaks'), { recursive: true });
  sandbox.home = home;
  mkdirSync(join(ws.path, '.peaks'), { recursive: true });
  writeFileSync(
    join(ws.path, '.peaks', 'config.json'),
    JSON.stringify({ version: '2.0.1' }),
    'utf8'
  );
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function userConfigPath(): string {
  return join(home, '.peaks', 'config.json');
}

function backupPath(): string {
  return join(home, '.peaks', 'config.json.1.x.bak');
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

async function run(args: readonly string[]): Promise<{
  stdout: string[];
  stderr: string[];
  exitCode: number;
  envelope: Record<string, unknown>;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerConfigCommands(program, io);
  await program.parseAsync(['config', ...args], { from: 'user' });
  const last = captured.stdout[captured.stdout.length - 1] ?? '{}';
  let envelope: Record<string, unknown> = {};
  try {
    envelope = JSON.parse(last) as Record<string, unknown>;
  } catch {
    envelope = {};
  }
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('(behavior) config get', () => {
  it('when get runs without a key, should return the redacted layered config', async () => {
    // given: a user config containing a secret provider key and a base URL with credentials
    // when: config get runs with --json and no key
    // then: the secret is masked while non-secret fields survive
    writeJson(userConfigPath(), {
      version: '2.0.1',
      ocr: { llm: { model: 'gpt' } },
      providers: { openai: { apiKey: 'sk-secret', baseUrl: 'https://u:p@example.com/v1?x=1' } }
    });
    const { envelope, exitCode } = await run(['get', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({ ok: true, command: 'config.get' });
    const data = envelope['data'] as Record<string, Record<string, unknown>>;
    expect(data['ocr']).toEqual({ llm: { model: 'gpt' } });
    expect(data['providers']).toEqual({
      openai: { apiKey: '***', baseUrl: 'https://example.com/v1' }
    });
  });

  it('when get targets a non-sensitive key, should return only that key value', async () => {
    // given: a user config with a model field
    // when: config get --key ocr.llm.model runs
    // then: the envelope data is the scalar value
    writeJson(userConfigPath(), { version: '2.0.1', ocr: { llm: { model: 'haiku' } } });
    const { envelope, exitCode } = await run(['get', '--key', 'ocr.llm.model', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toBe('haiku');
    const layered = await run(['get', '--key', 'ocr.llm.model', '--layer', 'user', '--json']);
    expect(layered.envelope['data']).toBe('haiku');
  });

  it('when get targets a sensitive key, should mask the value with stars', async () => {
    // given: a user config with a provider apiKey
    // when: config get --key providers.openai.apiKey runs
    // then: the envelope data is *** instead of the secret
    writeJson(userConfigPath(), { version: '2.0.1', providers: { openai: { apiKey: 'sk-x' } } });
    const { envelope } = await run(['get', '--key', 'providers.openai.apiKey', '--json']);
    expect(envelope['data']).toBe('***');
  });

  it('when get receives an invalid layer, should fail with INVALID_CONFIG_LAYER', async () => {
    // given: a bogus --layer value
    // when: config get runs without --json
    // then: stderr names INVALID_CONFIG_LAYER and exit code is 1
    const { stderr, exitCode } = await run(['get', '--layer', 'global']);
    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('INVALID_CONFIG_LAYER');
  });
});

describe('(behavior) config set', () => {
  it('when set receives a valid user-layer key, should persist and echo it', async () => {
    // given: a JSON string value for a non-sensitive key
    // when: config set runs on the user layer with --json
    // then: the file carries the value and the envelope echoes it
    const { envelope, exitCode } = await run([
      'set',
      '--key',
      'ocr.llm.model',
      '--value',
      '"gpt-4"',
      '--layer',
      'user',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope).toMatchObject({ ok: true, data: { key: 'ocr.llm.model', value: 'gpt-4' } });
    expect((readJson(userConfigPath())['ocr'] as { llm: { model: string } }).llm.model).toBe(
      'gpt-4'
    );
  });

  it('when set writes a sensitive user-layer key, should echo redacted stars', async () => {
    // given: a provider apiKey on the user layer
    // when: config set runs with --json
    // then: disk stores the secret while the envelope shows ***
    const { envelope } = await run([
      'set',
      '--key',
      'providers.openai.apiKey',
      '--value',
      '"sk-live"',
      '--layer',
      'user',
      '--json'
    ]);
    expect(envelope['data']).toEqual({ key: 'providers.openai.apiKey', value: '***' });
    const stored = readJson(userConfigPath())['providers'] as { openai: { apiKey: string } };
    expect(stored.openai.apiKey).toBe('sk-live');
  });

  it('when set receives invalid JSON, should fail with INVALID_JSON and exit 1', async () => {
    // given: a malformed JSON value
    // when: config set runs with --json
    // then: the envelope code is INVALID_JSON and exit code is 1
    const { envelope, exitCode } = await run([
      'set',
      '--key',
      'ocr.llm.model',
      '--value',
      '{oops',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_JSON' });
  });

  it('when set uses an invalid layer, should fail with INVALID_CONFIG_LAYER', async () => {
    // given: an invalid layer string with otherwise valid inputs
    // when: config set runs
    // then: the envelope code is INVALID_CONFIG_LAYER and exit is 1
    const { envelope, exitCode } = await run([
      'set',
      '--key',
      'ocr.llm.model',
      '--value',
      '"x"',
      '--layer',
      'nope',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_CONFIG_LAYER' });
  });

  it('when set writes a sensitive key to the project layer, should refuse with the user-layer code', async () => {
    // given: a provider apiKey with --layer project
    // when: config set runs with --json
    // then: the envelope is SECRET_CONFIG_REQUIRES_USER_LAYER and exit is 1
    const { envelope, exitCode } = await run([
      'set',
      '--key',
      'providers.openai.apiKey',
      '--value',
      '"sk-x"',
      '--layer',
      'project',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'SECRET_CONFIG_REQUIRES_USER_LAYER' });
  });

  it('when set targets the project layer without a project config, should fail with PROJECT_CONFIG_NOT_FOUND', async () => {
    // given: a cwd with no .peaks/config.json marker
    // when: config set --layer project runs with --json
    // then: the envelope reports PROJECT_CONFIG_NOT_FOUND and exit is 1
    unlinkSync(join(ws.path, '.peaks', 'config.json'));
    const { envelope, exitCode } = await run([
      'set',
      '--key',
      'ocr.llm.model',
      '--value',
      '"x"',
      '--layer',
      'project',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'PROJECT_CONFIG_NOT_FOUND' });
  });

  it('when set targets a legacy key, should report the generic CONFIG_SET_FAILED error', async () => {
    // given: the retired legacy key economyMode
    // when: config set runs with --json
    // then: the envelope code is CONFIG_SET_FAILED with the legacy hint
    const { envelope, exitCode } = await run([
      'set',
      '--key',
      'economyMode',
      '--value',
      'true',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'CONFIG_SET_FAILED' });
    expect(String(envelope['message'])).toContain('Legacy config key');
  });
});

describe('(integration) migrate and rollback', () => {
  it('when migrate runs in dry-run on a v1 config, should report the plan without writing', async () => {
    // given: a 1.x global config with per-project booleans
    // when: config migrate runs with --json and no --apply
    // then: applied is false and the legacy config file is unchanged
    writeJson(userConfigPath(), { version: '1.4.2', economyMode: true, swarmMode: false });
    const { envelope, exitCode } = await run(['migrate', '--project', ws.path, '--json']);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toMatchObject({ alreadyAtV2: false, applied: false });
    expect(readJson(userConfigPath())['version']).toBe('1.4.2');
  });

  it('when migrate runs with --apply on a v1 config, should slim config and back it up', async () => {
    // given: a 1.x global config with a per-project boolean
    // when: config migrate --apply runs with --json
    // then: applied is true, the backup exists and the config becomes v2
    writeJson(userConfigPath(), { version: '1.4.2', economyMode: false });
    const { envelope, exitCode } = await run([
      'migrate',
      '--project',
      ws.path,
      '--apply',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toMatchObject({ applied: true });
    expect(existsSync(backupPath())).toBe(true);
    expect(readJson(userConfigPath())['version']).toBe('2.0.0');
    expect(readJson(join(ws.path, '.peaks', 'preferences.json'))['economyMode']).toBe(false);
  });

  it('when migrate --apply finds no global config, should fail and exit 1', async () => {
    // given: an empty home with no config.json
    // when: config migrate --apply runs with --json
    // then: the envelope is CONFIG_MIGRATE_FAILED and exit is 1
    const { envelope, exitCode } = await run([
      'migrate',
      '--project',
      ws.path,
      '--apply',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'CONFIG_MIGRATE_FAILED' });
  });

  it('when rollback previews without a backup, should succeed with available false', async () => {
    // given: no config.json.1.x.bak file
    // when: config rollback runs without --apply
    // then: applied is false and available is false with exit 0
    const { envelope, exitCode } = await run(['rollback', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toMatchObject({ available: false, applied: false });
  });

  it('when rollback applies an existing backup, should restore the 1.x config', async () => {
    // given: a v2 config plus a 1.x backup file
    // when: config rollback --apply runs with --json
    // then: the global config is rewritten to the backed-up version
    writeJson(userConfigPath(), { version: '2.0.0' });
    writeJson(backupPath(), { version: '1.4.2', economyMode: false });
    const { envelope, exitCode } = await run(['rollback', '--apply', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toMatchObject({ applied: true, available: true });
    expect(readJson(userConfigPath())['version']).toBe('1.4.2');
  });

  it('when rollback reads a malformed backup, should fail with CONFIG_ROLLBACK_FAILED', async () => {
    // given: a backup file containing broken JSON
    // when: config rollback runs
    // then: stderr and the envelope both report CONFIG_ROLLBACK_FAILED and exit is 1
    mkdirSync(join(home, '.peaks'), { recursive: true });
    writeFileSync(backupPath(), '{bad', 'utf8');
    const { envelope, stderr, exitCode } = await run(['rollback', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'CONFIG_ROLLBACK_FAILED' });
    expect(stderr.join('\n')).toContain('CONFIG_ROLLBACK_FAILED:');
  });
});

describe('(render) restore envelopes and errors', () => {
  it('when restore runs with --list and no backup, should report an empty field list', async () => {
    // given: no backup file
    // when: config restore --list --json runs
    // then: available is false, fields is empty and applied is false
    const { envelope, exitCode } = await run(['restore', '--list', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toEqual({ available: false, fields: [], applied: false });
  });

  it('when restore omits both field and --list, should take the list branch', async () => {
    // given: a backup with language and version keys
    // when: config restore runs with neither --field nor --list
    // then: fields excludes version and available is true
    writeJson(backupPath(), { version: '1.4.2', language: 'en' });
    const { envelope, exitCode } = await run(['restore', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toEqual({ available: true, fields: ['language'], applied: false });
  });

  it('when restore previews a field without --apply, should not write a sidecar', async () => {
    // given: a backup carrying language
    // when: config restore --field language runs without --apply
    // then: applied is false and no sidecar file appears
    writeJson(backupPath(), { version: '1.4.2', language: 'en' });
    const { envelope } = await run(['restore', '--field', 'language', '--json']);
    expect(envelope['data']).toEqual({ available: true, field: 'language', applied: false });
    expect(existsSync(join(home, '.peaks', 'config.json.restore-language.json'))).toBe(false);
  });

  it('when restore applies a field, should write the sidecar payload', async () => {
    // given: a backup carrying language
    // when: config restore --field language --apply runs
    // then: applied is true and the sidecar stores the restored value
    writeJson(backupPath(), { version: '1.4.2', language: 'en' });
    const { envelope, exitCode } = await run([
      'restore',
      '--field',
      'language',
      '--apply',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(envelope['data']).toMatchObject({ available: true, field: 'language', applied: true });
    const sidecar = readJson(join(home, '.peaks', 'config.json.restore-language.json'));
    expect(sidecar).toMatchObject({ field: 'language', value: 'en' });
  });

  it('when restore targets a missing field, should fail with FIELD_NOT_FOUND', async () => {
    // given: a backup without a model key
    // when: config restore --field model runs
    // then: stderr and envelope carry FIELD_NOT_FOUND with available true
    writeJson(backupPath(), { version: '1.4.2', language: 'en' });
    const { envelope, stderr, exitCode } = await run(['restore', '--field', 'model', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'FIELD_NOT_FOUND' });
    expect((envelope['data'] as Record<string, unknown>)['available']).toBe(true);
    expect(stderr.join('\n')).toContain('FIELD_NOT_FOUND:');
  });

  it('when restore targets a guarded field, should fail with RESTORE_GUARDED', async () => {
    // given: a backup containing the guarded providers field
    // when: config restore --field providers runs
    // then: the envelope code is RESTORE_GUARDED and exit is 1
    writeJson(backupPath(), { version: '1.4.2', providers: {} });
    const { envelope, exitCode } = await run(['restore', '--field', 'providers', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'RESTORE_GUARDED' });
  });

  it('when restore reads a malformed backup without a field, should emit generic CONFIG_RESTORE_FAILED', async () => {
    // given: a malformed backup and no --field option
    // when: config restore --list runs
    // then: the generic code is used and the data omits field
    mkdirSync(join(home, '.peaks'), { recursive: true });
    writeFileSync(backupPath(), '{bad', 'utf8');
    const { envelope, exitCode } = await run(['restore', '--list', '--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'CONFIG_RESTORE_FAILED' });
    expect((envelope['data'] as Record<string, unknown>)['field']).toBeUndefined();
  });
});
