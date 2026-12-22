// tests/unit/services/config/config-service-set.test.ts
//
// Write-path coverage for config-service.ts setConfig: layer and legacy-key
// refusal, project-layer secret refusal, provider/proxy value validation,
// nested-path writes, and merge-on-write for user and project layers.
// All home and cwd paths live under os.tmpdir() via a mocked homedir.
//
// Dimensions covered: behavior (refusals, nested writes), integration
// (real temp config files), a11y (error message text).
// Omitted: render (no rendered output).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ home: '', cwd: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import { setConfig } from '../../../../src/services/config/config-service.js';
import type { ConfigLayer } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/config/config-service-set.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'writes JSON config files, no rendered output' }]
);

let home: string;
let projectDir: string;
let cleanupDirs: string[];

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function userConfigPath(): string {
  return join(home, '.peaks', 'config.json');
}

function projectConfigPath(): string {
  return join(projectDir, '.peaks', 'config.json');
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

beforeEach(() => {
  cleanupDirs = [];
  home = makeDir('peaks-cfgset-home-');
  sandbox.home = home;
  mkdirSync(join(home, '.peaks'), { recursive: true });
  projectDir = makeDir('peaks-cfgset-proj-');
  mkdirSync(join(projectDir, '.peaks'), { recursive: true });
  writeFileSync(projectConfigPath(), '{}', 'utf8');
  sandbox.cwd = projectDir;
  vi.spyOn(process, 'cwd').mockImplementation(() => sandbox.cwd);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of cleanupDirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  cleanupDirs = [];
});

describe('a11y — setConfig refusals', () => {
  it('when the layer is invalid, should throw an invalid-layer error', () => {
    // given: an unsupported layer name cast to the config layer type
    // when: setConfig is called
    // then: the layer is refused immediately
    expect(() =>
      setConfig({ key: 'version', value: '1.0.0', layer: 'global' as ConfigLayer })
    ).toThrow('Invalid config layer');
  });

  it('when a legacy key is set, should refuse and point to preferences.json', () => {
    // given: legacy top-level keys, one of them nested
    // when: setConfig is called for each
    // then: each refusal names the key and the preferences.json destination
    expect(() => setConfig({ key: 'language', value: 'en' })).toThrow(
      'Legacy config key "language" is no longer stored in ~/.peaks/config.json'
    );
    expect(() => setConfig({ key: 'model.preferred', value: 'opus' })).toThrow(
      'peaks preferences set --key <key> --value <value>'
    );
    expect(() => setConfig({ key: 'swarmMode', value: true })).toThrow(
      'Legacy config key "swarmMode"'
    );
  });

  it('when the project layer targets a provider path, should refuse as sensitive', () => {
    // given: a project-layer write to providers and a nested provider key
    // when: setConfig is called
    // then: both provider paths are refused as sensitive
    expect(() => setConfig({ key: 'providers', value: {}, layer: 'project' })).toThrow(
      'Sensitive config keys must be stored in the user config layer'
    );
    expect(() =>
      setConfig({
        key: 'providers.anthropic.model',
        value: 'claude',
        layer: 'project'
      })
    ).toThrow('Sensitive config keys must be stored in the user config layer');
  });

  it('when the project layer targets a proxy path, should refuse as sensitive', () => {
    // given: a project-layer write to proxy.httpProxy
    // when: setConfig is called
    // then: the proxy path is refused as sensitive
    expect(() =>
      setConfig({ key: 'proxy.httpProxy', value: 'http://proxy.local:8080', layer: 'project' })
    ).toThrow('Sensitive config keys must be stored in the user config layer');
  });

  it('when the project layer targets a sensitive key path, should refuse as sensitive', () => {
    // given: a project-layer write to an auth-token-shaped key
    // when: setConfig is called
    // then: the key path is refused as sensitive
    expect(() => setConfig({ key: 'custom.authToken', value: 'abc', layer: 'project' })).toThrow(
      'Sensitive config keys must be stored in the user config layer'
    );
  });

  it('when the project layer carries a sensitive value, should refuse as sensitive', () => {
    // given: a project-layer write with a nested secret value
    // when: setConfig is called
    // then: the value scan refuses the write
    expect(() => setConfig({ key: 'ocr', value: { apiKey: 'secret' }, layer: 'project' })).toThrow(
      'Sensitive config keys must be stored in the user config layer'
    );
  });
});

describe('behavior — provider and proxy validation', () => {
  it('when setting the providers collection, should validate every provider base URL', () => {
    // given: valid and insecure provider maps
    // when: setConfig writes providers
    // then: the valid map is written and the insecure one throws
    setConfig({
      key: 'providers',
      value: { anthropic: { model: 'claude', baseUrl: 'https://api.example.com' } }
    });
    expect(readJson(userConfigPath()).providers).toEqual({
      anthropic: { model: 'claude', baseUrl: 'https://api.example.com' }
    });
    expect(() =>
      setConfig({
        key: 'providers',
        value: { anthropic: { baseUrl: 'http://insecure.example.com' } }
      })
    ).toThrow('Provider base URL must be HTTPS');
  });

  it('when setting an exact provider id, should validate its base URL', () => {
    // given: valid and insecure provider objects addressed by exact id
    // when: setConfig writes providers.anthropic
    // then: the valid object is written and the insecure one throws
    setConfig({
      key: 'providers.anthropic',
      value: { model: 'claude', baseUrl: 'https://api.example.com' }
    });
    expect(readJson(userConfigPath()).providers).toEqual({
      anthropic: { model: 'claude', baseUrl: 'https://api.example.com' }
    });
    expect(() => setConfig({ key: 'providers.openai', value: { baseUrl: 'not-a-url' } })).toThrow(
      'Provider base URL must be HTTPS'
    );
  });

  it('when setting a provider baseUrl path directly, should validate the URL string', () => {
    // given: a valid https URL and an http URL
    // when: setConfig writes providers.anthropic.baseUrl
    // then: the valid URL is written and the insecure one throws
    setConfig({
      key: 'providers.anthropic.baseUrl',
      value: 'https://api.example.com'
    });
    expect(readJson(userConfigPath())).toEqual({
      providers: { anthropic: { baseUrl: 'https://api.example.com' } }
    });
    expect(() =>
      setConfig({ key: 'providers.anthropic.baseUrl', value: 'http://insecure.example.com' })
    ).toThrow('Provider base URL must be HTTPS');
    expect(() => setConfig({ key: 'providers.anthropic.baseUrl', value: 42 })).toThrow(
      'Provider base URL must be HTTPS'
    );
  });

  it('when setting another provider field, should write it without base URL validation', () => {
    // given: a provider model field addressed below the baseUrl level
    // when: setConfig writes providers.anthropic.model
    // then: the nested value is written without provider URL validation
    setConfig({ key: 'providers.anthropic.model', value: 'claude-sonnet' });
    expect(readJson(userConfigPath())).toEqual({
      providers: { anthropic: { model: 'claude-sonnet' } }
    });
  });

  it('when setting proxy.httpProxy, should validate the proxy URL', () => {
    // given: a valid proxy URL and an invalid ftp URL
    // when: setConfig writes proxy.httpProxy
    // then: the valid URL is written and the invalid one throws
    setConfig({ key: 'proxy.httpProxy', value: 'http://proxy.local:8080' });
    expect(readJson(userConfigPath())).toEqual({ proxy: { httpProxy: 'http://proxy.local:8080' } });
    expect(() => setConfig({ key: 'proxy.httpProxy', value: 'ftp://proxy.local' })).toThrow(
      'Proxy URL must be an HTTP or HTTPS URL without embedded credentials'
    );
    expect(() => setConfig({ key: 'proxy.httpProxy', value: 8080 })).toThrow(
      'Proxy URL must be an HTTP or HTTPS URL without embedded credentials'
    );
  });

  it('when setting the proxy object, should validate an embedded httpProxy value', () => {
    // given: a proxy object with a valid URL and one with embedded credentials
    // when: setConfig writes proxy
    // then: the valid object is written and the credentialed URL throws
    setConfig({ key: 'proxy', value: { httpProxy: 'https://proxy.local' } });
    expect(readJson(userConfigPath())).toEqual({ proxy: { httpProxy: 'https://proxy.local' } });
    expect(() =>
      setConfig({ key: 'proxy', value: { httpProxy: 'http://user:pass@proxy.local' } })
    ).toThrow('Proxy URL must be an HTTP or HTTPS URL without embedded credentials');
  });

  it('when setting proxy to a non-record value, should skip proxy URL validation', () => {
    // given: a proxy value that is not an object
    // when: setConfig writes proxy
    // then: no proxy URL candidate exists and the value is written as-is
    expect(() => setConfig({ key: 'proxy', value: 'disabled' })).not.toThrow();
    expect(readJson(userConfigPath())).toEqual({ proxy: 'disabled' });
  });
});

describe('integration — nested writes and merge behavior', () => {
  it('when setting a nested user key, should create intermediate objects and merge with existing config', () => {
    // given: an empty user config
    // when: a nested context key and then a top-level key are set
    // then: both writes persist without clobbering each other
    setConfig({ key: 'context.windowTokens', value: 500_000 });
    expect(readJson(userConfigPath())).toEqual({ context: { windowTokens: 500_000 } });
    setConfig({ key: 'version', value: '1.2.3' });
    expect(readJson(userConfigPath())).toEqual({
      context: { windowTokens: 500_000 },
      version: '1.2.3'
    });
  });

  it('when existing nested objects are non-objects, should replace them with an object', () => {
    // given: a user config where context is a string
    // when: a nested context key is set
    // then: setNestedValue replaces the scalar with an object holding the new key
    writeFileSync(userConfigPath(), JSON.stringify({ context: 'oops' }), 'utf8');
    setConfig({ key: 'context.windowTokens', value: 123 });
    expect(readJson(userConfigPath())).toEqual({ context: { windowTokens: 123 } });
  });

  it('when setting on the project layer, should merge with the existing project config', () => {
    // given: an existing project config with a language
    // when: setConfig writes version to the project layer
    // then: both keys are present in the project file
    writeFileSync(projectConfigPath(), JSON.stringify({ language: 'en' }), 'utf8');
    setConfig({ key: 'version', value: '4.0.0', layer: 'project' });
    expect(readJson(projectConfigPath())).toEqual({ language: 'en', version: '4.0.0' });
  });

  it('when the project config is corrupt, should replace it with the nested write', () => {
    // given: a project config containing invalid JSON
    // when: setConfig writes a nested key to the project layer
    // then: the corrupt file is replaced by the new object
    writeFileSync(projectConfigPath(), '{broken', 'utf8');
    setConfig({ key: 'ocr.enabled', value: true, layer: 'project' });
    expect(readJson(projectConfigPath())).toEqual({ ocr: { enabled: true } });
  });

  it('when the project config path is missing a marker, should refuse the project write', () => {
    // given: a cwd that is not a project with a valid config marker
    // when: setConfig targets the project layer
    // then: the write is refused as project config not found
    const bare = makeDir('peaks-cfgset-bare-');
    sandbox.cwd = bare;
    expect(() => setConfig({ key: 'version', value: '1.0.0', layer: 'project' })).toThrow(
      'Project config not found'
    );
  });
});

describe('a11y — unsafe nested paths', () => {
  it('when a key contains a prototype-pollution segment, should throw an unsafe path error', () => {
    // given: keys targeting __proto__, constructor, or prototype segments
    // when: setConfig is called
    // then: each path is refused with the unsafe path error
    expect(() => setConfig({ key: '__proto__.polluted', value: true })).toThrow(
      'Unsafe config path'
    );
    expect(() => setConfig({ key: 'constructor.prototype.x', value: 1 })).toThrow(
      'Unsafe config path'
    );
    expect(() => setConfig({ key: 'safe.__proto__', value: 1 })).toThrow('Unsafe config path');
  });

  it('when the key is empty, should throw an unsafe path error', () => {
    // given: an empty config key
    // when: setConfig is called
    // then: the empty path is refused
    expect(() => setConfig({ key: '', value: 'x' })).toThrow('Unsafe config path');
  });
});
