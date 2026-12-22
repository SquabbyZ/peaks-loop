// tests/unit/cli/commands/preferences-commands-run.test.ts
//
// Behaviour of the `peaks preferences` run handlers: get/set/reset/migrate
// against real temp `.peaks/preferences.json` files, including key validation,
// value normalization, corrupt-file errors and exit codes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

import {
  runPreferencesGet,
  runPreferencesMigrate,
  runPreferencesReset,
  runPreferencesSet
} from '../../../../src/cli/commands/preferences-commands-run.js';

declareDimensions('tests/unit/cli/commands/preferences-commands-run.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let stdout: string[];
let stderr: string[];
let exitCodes: number[];

beforeEach(() => {
  ws = useTmpWorkspace('peaks-prefs-run-');
  stdout = [];
  stderr = [];
  exitCodes = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    stdout.push(String(chunk));
    return true;
  }) as typeof process.stdout.write);
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    stderr.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exitCodes.push(code ?? 0);
  }) as unknown as () => never);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

function prefsPath(project: string): string {
  return join(project, '.peaks', 'preferences.json');
}

function writePrefs(project: string, value: unknown): void {
  mkdirSync(join(project, '.peaks'), { recursive: true });
  writeFileSync(prefsPath(project), JSON.stringify(value, null, 2), 'utf8');
}

function readPrefs(project: string): Record<string, unknown> {
  return JSON.parse(readFileSync(prefsPath(project), 'utf8')) as Record<string, unknown>;
}

function jsonOut(): Record<string, unknown> {
  return JSON.parse(stdout[stdout.length - 1] ?? '') as Record<string, unknown>;
}

describe('(behavior) get and set validation and envelopes', () => {
  it('when get receives an unknown key, should print the allowed-key error and exit 1', () => {
    // given: a project workspace and a bogus preference key
    // when: runPreferencesGet runs
    // then: stderr names PREFERENCES_KEY_UNKNOWN with the sorted allowed list and exit is 1
    runPreferencesGet({ key: 'nope', project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain('PREFERENCES_KEY_UNKNOWN: nope.');
    expect(stderr.join('')).toContain('Allowed keys: agentShieldPrompt, autoCompactProfile');
  });

  it('when get runs with no file, should report the default value and default source', () => {
    // given: a project without preferences.json
    // when: runPreferencesGet reads economyMode
    // then: the envelope carries the default value and source default
    runPreferencesGet({ key: 'economyMode', project: ws.path });
    expect(exitCodes).toEqual([]);
    expect(jsonOut()).toEqual({
      ok: true,
      data: { key: 'economyMode', value: true, source: 'default' }
    });
  });

  it('when get reads a key present on disk, should report override as the source', () => {
    // given: a valid preferences file overriding economyMode to false
    // when: runPreferencesGet reads economyMode
    // then: the merged value is false and source is override
    writePrefs(ws.path, { schema_version: '2.0.0', economyMode: false });
    runPreferencesGet({ key: 'economyMode', project: ws.path });
    expect(jsonOut()).toMatchObject({
      ok: true,
      data: { key: 'economyMode', value: false, source: 'override' }
    });
  });

  it('when get reads a key absent from an existing file, should report default source', () => {
    // given: a preferences file overriding swarmMode but not economyMode
    // when: runPreferencesGet reads economyMode
    // then: source stays default because hasOwnProperty is false
    writePrefs(ws.path, { schema_version: '2.0.0', swarmMode: false });
    runPreferencesGet({ key: 'economyMode', project: ws.path });
    expect(jsonOut()).toMatchObject({
      ok: true,
      data: { key: 'economyMode', value: true, source: 'default' }
    });
  });

  it('when set gets an unknown key, should error on stderr and exit 1', () => {
    // given: an unknown preference key
    // when: runPreferencesSet runs
    // then: PREFERENCES_KEY_UNKNOWN is written and exit is 1
    runPreferencesSet({ key: 'unknownKey', value: 'true', project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain('PREFERENCES_KEY_UNKNOWN: unknownKey');
  });

  it('when set receives a non-JSON string for autoCompactProfile, should store the raw string', () => {
    // given: an unquoted eager value that fails JSON.parse
    // when: runPreferencesSet runs
    // then: the raw string is accepted and persisted as eager
    runPreferencesSet({ key: 'autoCompactProfile', value: 'eager', project: ws.path });
    expect(exitCodes).toEqual([]);
    expect(jsonOut()).toMatchObject({
      ok: true,
      data: { key: 'autoCompactProfile', value: 'eager' }
    });
    expect(readPrefs(ws.path)['autoCompactProfile']).toBe('eager');
  });

  it('when set normalizes the partial alias, should persist eager as the canonical profile', () => {
    // given: the legacy alias partial wrapped as a JSON string
    // when: runPreferencesSet runs
    // then: the envelope and disk both hold eager
    runPreferencesSet({ key: 'autoCompactProfile', value: '"partial"', project: ws.path });
    expect(exitCodes).toEqual([]);
    expect(jsonOut()).toMatchObject({ ok: true, data: { value: 'eager' } });
    expect(readPrefs(ws.path)['autoCompactProfile']).toBe('eager');
  });

  it('when set writes a valid numeric border budget, should store the parsed number', () => {
    // given: JSON numbers for subtaskMaxSteps and subtaskMaxCostUsd
    // when: runPreferencesSet runs for each
    // then: both numbers are stored and echoed
    runPreferencesSet({ key: 'subtaskMaxSteps', value: '48', project: ws.path });
    expect(jsonOut()).toMatchObject({ ok: true, data: { value: 48 } });
    runPreferencesSet({ key: 'subtaskMaxCostUsd', value: '2.5', project: ws.path });
    expect(jsonOut()).toMatchObject({ ok: true, data: { value: 2.5 } });
    expect(readPrefs(ws.path)['subtaskMaxSteps']).toBe(48);
    expect(readPrefs(ws.path)['subtaskMaxCostUsd']).toBe(2.5);
  });
});

describe('(a11y) invalid preference values and corrupt files', () => {
  it('when set receives an invalid subtaskMaxSteps, should reject with the rule and default', () => {
    // given: a non-positive numeric steps budget
    // when: runPreferencesSet runs
    // then: stderr states the rule and default, exit is 1
    runPreferencesSet({ key: 'subtaskMaxSteps', value: '0', project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain(
      'PREFERENCES_VALUE_INVALID: subtaskMaxSteps must be a positive integer (default 24) (got 0).'
    );
  });

  it('when set receives an invalid subtaskMaxCostUsd string, should quote the value', () => {
    // given: a non-numeric cost budget value
    // when: runPreferencesSet runs
    // then: stderr shows the JSON-quoted value and exit is 1
    runPreferencesSet({ key: 'subtaskMaxCostUsd', value: '"free"', project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain(
      'PREFERENCES_VALUE_INVALID: subtaskMaxCostUsd must be a finite number >= 0 (default 5) (got "free").'
    );
  });

  it('when set receives an invalid autoCompactProfile, should name the legal values', () => {
    // given: a numeric profile value and an unknown string alias
    // when: runPreferencesSet runs twice
    // then: each rejects with PREFERENCES_VALUE_INVALID and lists standard | eager
    runPreferencesSet({ key: 'autoCompactProfile', value: '5', project: ws.path });
    expect(stderr.join('')).toContain(
      'PREFERENCES_VALUE_INVALID: autoCompactProfile must be one of standard | eager (got 5).'
    );
    stderr.length = 0;
    runPreferencesSet({ key: 'autoCompactProfile', value: 'turbo', project: ws.path });
    expect(stderr.join('')).toContain('got "turbo"');
    expect(exitCodes).toEqual([1, 1]);
  });

  it('when get loads a corrupt preferences file, should surface PREFERENCES_JSON_INVALID', () => {
    // given: a malformed JSON preferences file
    // when: runPreferencesGet reads the file
    // then: stderr carries the parse error and exit is 1
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    writeFileSync(prefsPath(ws.path), '{', 'utf8');
    runPreferencesGet({ key: 'economyMode', project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain('PREFERENCES_JSON_INVALID');
  });
});

describe('(integration) reset against on-disk overrides', () => {
  it('when reset runs with no override file, should report no-override-file', () => {
    // given: a project without preferences.json
    // when: runPreferencesReset runs
    // then: the envelope marks removed false with the no-override-file reason
    runPreferencesReset({ key: 'economyMode', project: ws.path });
    expect(exitCodes).toEqual([]);
    expect(jsonOut()).toEqual({
      ok: true,
      data: { key: 'economyMode', removed: false, reason: 'no-override-file' }
    });
  });

  it('when reset runs for a key not in the file, should report removed false', () => {
    // given: a preferences file that overrides swarmMode only
    // when: runPreferencesReset targets economyMode
    // then: the envelope reports removed false and the file is untouched
    writePrefs(ws.path, { schema_version: '2.0.0', swarmMode: false });
    runPreferencesReset({ key: 'economyMode', project: ws.path });
    expect(jsonOut()).toEqual({ ok: true, data: { key: 'economyMode', removed: false } });
    expect(readPrefs(ws.path)['swarmMode']).toBe(false);
  });

  it('when reset removes an override, should rewrite the file without that key', () => {
    // given: a file with economyMode and swarmMode overrides
    // when: runPreferencesReset targets economyMode
    // then: removed is true and the file retains only swarmMode
    writePrefs(ws.path, { schema_version: '2.0.0', economyMode: false, swarmMode: false });
    runPreferencesReset({ key: 'economyMode', project: ws.path });
    expect(jsonOut()).toEqual({ ok: true, data: { key: 'economyMode', removed: true } });
    const raw = readPrefs(ws.path);
    expect(raw['economyMode']).toBeUndefined();
    expect(raw['swarmMode']).toBe(false);
  });

  it('when reset encounters a corrupt file, should fail with PREFERENCES_JSON_INVALID', () => {
    // given: a malformed preferences.json
    // when: runPreferencesReset reads it
    // then: stderr reports the parse failure and exit is 1
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    writeFileSync(prefsPath(ws.path), 'not json', 'utf8');
    runPreferencesReset({ key: 'economyMode', project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain('PREFERENCES_JSON_INVALID: failed to parse');
  });

  it('when reset receives an unknown key, should exit 1 before touching the file', () => {
    // given: a valid preferences file and an unknown key
    // when: runPreferencesReset runs
    // then: stderr names the unknown key and the file is unchanged
    writePrefs(ws.path, { schema_version: '2.0.0', economyMode: false });
    runPreferencesReset({ key: 'bogus', project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain('PREFERENCES_KEY_UNKNOWN: bogus');
    expect(readPrefs(ws.path)['economyMode']).toBe(false);
  });
});

describe('(render) migrate envelopes and dry-run warnings', () => {
  it('when migrate finds no preferences file, should report no-preferences-file', () => {
    // given: a project without preferences.json
    // when: runPreferencesMigrate runs
    // then: the output envelope carries migrated false and the reason
    runPreferencesMigrate({ project: ws.path });
    expect(exitCodes).toEqual([]);
    expect(jsonOut()).toEqual({
      ok: true,
      data: { migrated: false, reason: 'no-preferences-file' }
    });
  });

  it('when migrate reads an already-current file, should write nothing and warn about dry-run', () => {
    // given: a current-version preferences file
    // when: runPreferencesMigrate runs without apply
    // then: changes is empty, written is false and a dry-run warning is attached
    writePrefs(ws.path, { schema_version: '2.0.0', economyMode: true });
    runPreferencesMigrate({ project: ws.path });
    expect(jsonOut()).toMatchObject({
      ok: true,
      data: { fromVersion: '2.0.0', toVersion: '2.0.0', changes: [], written: false },
      warnings: ['Dry-run only — re-run with --apply to write the migrated file.']
    });
  });

  it('when migrate previews a v1 file with serial fanout, should list the rewrite change', () => {
    // given: a v1 file with fanout.defaultMode serial
    // when: runPreferencesMigrate runs in dry-run mode
    // then: changes names the serial to fan-out rewrite and no file write occurs
    writePrefs(ws.path, {
      schema_version: '1.0.0',
      fanout: { defaultMode: 'serial' },
      economyMode: false
    });
    runPreferencesMigrate({ project: ws.path });
    const out = jsonOut();
    const data = out['data'] as { changes: string[]; written: boolean; migrated: unknown };
    expect(data.written).toBe(false);
    expect(data.changes[0]).toContain("rewrote 'serial' → 'fan-out'");
    expect(data.migrated).toMatchObject({
      schema_version: '2.0.0',
      fanout: { defaultMode: 'fan-out' }
    });
    expect(readPrefs(ws.path)['schema_version']).toBe('1.0.0');
  });

  it('when migrate applies a v1 file, should write the migrated file and omit the warning', () => {
    // given: a v1 file with a missing fanout block
    // when: runPreferencesMigrate runs with apply true
    // then: written is true, the warning list is empty and the file is rewritten
    writePrefs(ws.path, { schema_version: '1.0.0' });
    runPreferencesMigrate({ project: ws.path, apply: true });
    const out = jsonOut();
    expect(out['warnings']).toEqual([]);
    expect((out['data'] as { written: boolean }).written).toBe(true);
    expect(existsSync(prefsPath(ws.path))).toBe(true);
    expect(readPrefs(ws.path)['schema_version']).toBe('2.0.0');
  });

  it('when migrate reads a corrupt file, should fail on stderr and exit 1', () => {
    // given: malformed JSON in preferences.json
    // when: runPreferencesMigrate runs
    // then: stderr carries PREFERENCES_JSON_INVALID and exit is 1
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    writeFileSync(prefsPath(ws.path), '{bad', 'utf8');
    runPreferencesMigrate({ project: ws.path });
    expect(exitCodes).toEqual([1]);
    expect(stderr.join('')).toContain('PREFERENCES_JSON_INVALID');
  });
});
