// tests/unit/services/config/config-migration.test.ts
//
// Slim 2.0 config migration: v2 detection, migration planning, dry-run vs apply,
// backup creation, per-project preference forwarding, runtime sidecar forwarding,
// and the slim config rewrite. The user home is redirected to a temp directory
// via a mocked homedir so real user state and the real repo are never touched.
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ home: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import {
  CONFIG_SCHEMA_VERSION_V2,
  backupConfigPath,
  executeMigration,
  globalConfigPath,
  isConfigV2,
  planMigration
} from '../../../../src/services/config/config-migration.js';

declareDimensions('tests/unit/services/config/config-migration.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let home: string;
let projectRoot: string;
const roots: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function peaksDir(): string {
  return join(home, '.peaks');
}

function configPath(): string {
  return join(peaksDir(), 'config.json');
}

function sidecarPath(name: string): string {
  return join(peaksDir(), name);
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function writeConfig(value: unknown): void {
  writeJson(configPath(), value);
}

beforeEach(() => {
  home = tempDir('peaks-config-migration-home-');
  projectRoot = tempDir('peaks-config-migration-project-');
  sandbox.home = home;
  mkdirSync(peaksDir(), { recursive: true });
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — v2 detection and path helpers', () => {
  it('when isConfigV2 receives matching and non-matching values, should accept only objects with the v2 version', () => {
    // given: primitive, null, array and object values with various versions
    // when: isConfigV2 runs for each
    // then: only an object whose version is exactly 2.0.0 is a ConfigV2
    expect(isConfigV2({ version: CONFIG_SCHEMA_VERSION_V2 })).toBe(true);
    expect(isConfigV2({ version: '2.0.0', extra: true })).toBe(true);
    expect(isConfigV2({ version: '2.0.1' })).toBe(false);
    expect(isConfigV2({ version: 2 })).toBe(false);
    expect(isConfigV2({})).toBe(false);
    expect(isConfigV2(null)).toBe(false);
    expect(isConfigV2('2.0.0')).toBe(false);
    expect(isConfigV2([])).toBe(false);
  });

  it('when the path helpers run, should place config and backup under the redirected home peaks directory', () => {
    // given: a temp home directory
    // when: globalConfigPath and backupConfigPath run
    // then: both paths sit under <home>/.peaks with the documented file names
    expect(globalConfigPath()).toBe(join(home, '.peaks', 'config.json'));
    expect(backupConfigPath()).toBe(join(home, '.peaks', 'config.json.1.x.bak'));
  });
});

describe('behavior — migration planning', () => {
  it('when no global config exists, should report a fresh plan with no detected version or fields', () => {
    // given: a temp home without config.json
    // when: planMigration runs
    // then: it reports not-at-v2, null detected version and no migratable fields
    expect(planMigration({ currentProjectRoot: projectRoot })).toEqual({
      alreadyAtV2: false,
      detectedSchemaVersion: null,
      newConfigSchemaVersion: CONFIG_SCHEMA_VERSION_V2,
      willMigrateFields: []
    });
  });

  it('when a 1.x config carries boolean per-project fields, should detect the version and list only boolean fields', () => {
    // given: a legacy config with boolean economyMode/swarmMode, a string economyMode-like
    //        extra and a non-boolean swarmMode value in a second config
    // when: planMigration runs for each
    // then: only valid boolean per-project fields are listed
    writeConfig({ version: '1.4.0', economyMode: false, swarmMode: true, language: 'zh-CN' });
    expect(planMigration({ currentProjectRoot: projectRoot })).toEqual({
      alreadyAtV2: false,
      detectedSchemaVersion: '1.4.0',
      newConfigSchemaVersion: CONFIG_SCHEMA_VERSION_V2,
      willMigrateFields: ['economyMode', 'swarmMode']
    });

    writeConfig({ version: '1.4.1', economyMode: 'yes', swarmMode: 1 });
    expect(planMigration({ currentProjectRoot: projectRoot }).willMigrateFields).toEqual([]);
  });

  it('when the config has no version field, should detect null but still discover boolean fields', () => {
    // given: a legacy config missing the version key with one boolean field
    // when: planMigration runs
    // then: detectedSchemaVersion is null and the boolean field is planned
    writeConfig({ swarmMode: false });

    expect(planMigration({ currentProjectRoot: projectRoot })).toEqual({
      alreadyAtV2: false,
      detectedSchemaVersion: null,
      newConfigSchemaVersion: '2.0.0',
      willMigrateFields: ['swarmMode']
    });
  });

  it('when the config is already v2, should report alreadyAtV2 and suppress migratable fields', () => {
    // given: a v2 config that still contains boolean legacy fields
    // when: planMigration runs
    // then: it short-circuits to alreadyAtV2 with an empty migration field list
    writeConfig({ version: '2.0.0', economyMode: false, swarmMode: true });

    expect(planMigration({ currentProjectRoot: projectRoot })).toEqual({
      alreadyAtV2: true,
      detectedSchemaVersion: '2.0.0',
      newConfigSchemaVersion: '2.0.0',
      willMigrateFields: []
    });
  });
});

describe('a11y — executeMigration refusals', () => {
  it('when the global config is missing, should throw the NO_CONFIG error and create nothing', () => {
    // given: a temp home without config.json
    // when: executeMigration runs with apply true
    // then: it throws the documented NO_CONFIG message and writes no backup
    expect(() => executeMigration({ currentProjectRoot: projectRoot, apply: true })).toThrow(
      'NO_CONFIG: ~/.peaks/config.json not found'
    );
    expect(existsSync(backupConfigPath())).toBe(false);
  });

  it('when the config is already v2, should return applied false without writing a backup', () => {
    // given: a v2 config file
    // when: executeMigration runs with apply true
    // then: it reports alreadyAtV2, applied false and leaves no backup file
    writeConfig({ version: '2.0.0', ocr: { llm: { model: 'keep' } } });

    const result = executeMigration({ currentProjectRoot: projectRoot, apply: true });

    expect(result).toEqual({
      alreadyAtV2: true,
      detectedSchemaVersion: '2.0.0',
      newConfigSchemaVersion: '2.0.0',
      willMigrateFields: [],
      applied: false
    });
    expect(existsSync(backupConfigPath())).toBe(false);
    expect(readJson(configPath())).toEqual({ version: '2.0.0', ocr: { llm: { model: 'keep' } } });
  });

  it('when apply is false on a legacy config, should plan without mutating config or writing files', () => {
    // given: a legacy config with fields and sidecar data
    // when: executeMigration runs with apply false
    // then: the plan is returned with applied false and nothing on disk changes
    const legacy = {
      version: '1.4.0',
      economyMode: false,
      providers: { anthropic: { model: 'claude' } },
      proxy: { httpProxy: 'https://proxy.local' }
    };
    writeConfig(legacy);

    const result = executeMigration({ currentProjectRoot: projectRoot, apply: false });

    expect(result).toEqual({
      alreadyAtV2: false,
      detectedSchemaVersion: '1.4.0',
      newConfigSchemaVersion: '2.0.0',
      willMigrateFields: ['economyMode'],
      applied: false
    });
    expect(readJson(configPath())).toEqual(legacy);
    expect(existsSync(backupConfigPath())).toBe(false);
    expect(existsSync(sidecarPath('providers.json'))).toBe(false);
    expect(existsSync(join(projectRoot, '.peaks', 'preferences.json'))).toBe(false);
  });

  it('when the legacy config is malformed JSON, should throw a parse error before writing a backup', () => {
    // given: a config.json containing broken JSON
    // when: executeMigration runs with apply true
    // then: JSON parsing throws and no backup is created
    writeFileSync(configPath(), '{broken', 'utf8');

    expect(() => executeMigration({ currentProjectRoot: projectRoot, apply: true })).toThrow(
      SyntaxError
    );
    expect(existsSync(backupConfigPath())).toBe(false);
  });
});

describe('integration — apply migration forwarding and slim rewrite', () => {
  it('when apply is true on a full legacy config, should backup, forward preferences and sidecars, and write the slim config', () => {
    // given: a legacy config with per-project booleans and all three runtime sections
    // when: executeMigration runs with apply true
    // then: the backup matches the original, preferences/sidecars receive legacy data and config is slim
    const legacy = {
      version: '1.4.0',
      economyMode: false,
      swarmMode: false,
      language: 'zh-CN',
      providers: { anthropic: { model: 'claude-x' } },
      proxy: { httpProxy: 'https://proxy.local', ignored: 'x' },
      workspaces: [{ workspaceId: 'w1' }],
      currentWorkspace: 'w1'
    };
    writeConfig(legacy);

    const result = executeMigration({ currentProjectRoot: projectRoot, apply: true });

    expect(result.applied).toBe(true);
    expect(result.backupPath).toBe(backupConfigPath());
    expect(result.newConfigPath).toBe(configPath());
    expect(result.detectedSchemaVersion).toBe('1.4.0');
    expect(result.willMigrateFields).toEqual(['economyMode', 'swarmMode']);

    expect(readJson(backupConfigPath())).toEqual(legacy);

    const prefs = readJson(join(projectRoot, '.peaks', 'preferences.json'));
    expect(prefs.schema_version).toBe('2.0.0');
    expect(prefs.economyMode).toBe(false);
    expect(prefs.swarmMode).toBe(false);

    expect(readJson(sidecarPath('providers.json'))).toEqual({
      version: '2.0.0',
      providers: { anthropic: { model: 'claude-x' } }
    });
    expect(readJson(sidecarPath('proxy.json'))).toEqual({
      version: '2.0.0',
      httpProxy: 'https://proxy.local'
    });
    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [{ workspaceId: 'w1' }],
      currentWorkspace: 'w1'
    });

    expect(readJson(configPath())).toEqual({
      version: '2.0.0',
      ocr: {
        llm: {
          url: '',
          authToken: '',
          model: '',
          useAnthropic: false,
          authHeader: 'authorization'
        }
      }
    });
    expect(readFileSync(configPath(), 'utf8').endsWith('\n')).toBe(true);
  });

  it('when no boolean per-project fields exist, should not create a preferences file', () => {
    // given: a legacy config with only non-boolean per-project values
    // when: executeMigration runs with apply true
    // then: no preferences file is written while the config still becomes slim v2
    writeConfig({ version: '1.0.0', economyMode: 'yes', swarmMode: null });

    const result = executeMigration({ currentProjectRoot: projectRoot, apply: true });

    expect(result.applied).toBe(true);
    expect(result.willMigrateFields).toEqual([]);
    expect(existsSync(join(projectRoot, '.peaks', 'preferences.json'))).toBe(false);
    expect(readJson(configPath()).version).toBe('2.0.0');
  });

  it('when only one per-project boolean exists, should forward only that field value', () => {
    // given: a legacy config with economyMode false and no swarmMode
    // when: executeMigration runs with apply true
    // then: the preferences file records economyMode false and keeps the default swarmMode
    writeConfig({ version: '1.0.0', economyMode: false });

    executeMigration({ currentProjectRoot: projectRoot, apply: true });

    const prefs = readJson(join(projectRoot, '.peaks', 'preferences.json'));
    expect(prefs.economyMode).toBe(false);
    expect(prefs.swarmMode).toBe(true);
  });

  it('when runtime sidecars already exist, should preserve their contents instead of overwriting', () => {
    // given: existing providers, proxy and workspaces sidecars and a legacy config with new values
    // when: executeMigration runs with apply true
    // then: all three pre-existing sidecars remain unchanged
    writeJson(sidecarPath('providers.json'), { version: '2.0.0', providers: { keep: true } });
    writeJson(sidecarPath('proxy.json'), { version: '2.0.0', httpProxy: 'https://keep.local' });
    writeJson(sidecarPath('workspaces.json'), {
      version: '2.0.0',
      workspaces: [{ workspaceId: 'keep' }],
      currentWorkspace: 'keep'
    });
    writeConfig({
      version: '1.0.0',
      providers: { new: true },
      proxy: { httpProxy: 'https://new.local' },
      workspaces: [{ workspaceId: 'new' }],
      currentWorkspace: 'new'
    });

    executeMigration({ currentProjectRoot: projectRoot, apply: true });

    expect(readJson(sidecarPath('providers.json'))).toEqual({
      version: '2.0.0',
      providers: { keep: true }
    });
    expect(readJson(sidecarPath('proxy.json'))).toEqual({
      version: '2.0.0',
      httpProxy: 'https://keep.local'
    });
    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [{ workspaceId: 'keep' }],
      currentWorkspace: 'keep'
    });
  });

  it('when workspaces are represented by only one legacy signal, should write the complementary default', () => {
    // given: one config with only currentWorkspace and one with only workspaces
    // when: executeMigration runs with apply true for each
    // then: currentWorkspace-only yields an empty list and workspaces-only yields a null pointer
    writeConfig({ version: '1.0.0', currentWorkspace: 'only-current' });
    executeMigration({ currentProjectRoot: projectRoot, apply: true });
    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [],
      currentWorkspace: 'only-current'
    });

    const secondRoot = tempDir('peaks-config-migration-project-');
    rmSync(sidecarPath('workspaces.json'), { force: true });
    writeConfig({ version: '1.0.0', workspaces: [{ workspaceId: 'only-list' }] });
    executeMigration({ currentProjectRoot: secondRoot, apply: true });
    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [{ workspaceId: 'only-list' }],
      currentWorkspace: null
    });
  });

  it('when legacy runtime fields have invalid shapes, should ignore them and write no sidecars', () => {
    // given: a legacy config whose providers/proxy/workspaces shapes are all invalid
    // when: executeMigration runs with apply true
    // then: no sidecar is created and the config still becomes slim v2
    writeConfig({
      version: '1.0.0',
      providers: ['not-a-record'],
      proxy: [],
      workspaces: 'not-an-array',
      currentWorkspace: 7
    });

    executeMigration({ currentProjectRoot: projectRoot, apply: true });

    expect(existsSync(sidecarPath('providers.json'))).toBe(false);
    expect(existsSync(sidecarPath('proxy.json'))).toBe(false);
    expect(existsSync(sidecarPath('workspaces.json'))).toBe(false);
    expect(readJson(configPath()).version).toBe('2.0.0');
  });

  it('when a proxy record lacks a string httpProxy, should not create a proxy sidecar', () => {
    // given: a legacy proxy object whose httpProxy is a number
    // when: executeMigration runs with apply true
    // then: the proxy sidecar is not written
    writeConfig({ version: '1.0.0', proxy: { httpProxy: 123 } });

    executeMigration({ currentProjectRoot: projectRoot, apply: true });

    expect(existsSync(sidecarPath('proxy.json'))).toBe(false);
  });
});
