// tests/unit/services/config/config-global-loader.test.ts
//
// Slim 2.0 `~/.peaks/config.json` loader and one-shot legacy promotion.
// Covers absent/slim/legacy reads, provider/proxy/workspace sidecar promotion,
// slim rewrite, and the defensive re-read fallbacks.
// The user home is redirected to a temp directory via a mocked homedir so the
// real user home and real repo are never touched.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render (returns structured config objects, no rendered output).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ home: '' }));
const fsControl = vi.hoisted(() => ({
  targetPath: '',
  hideOnCall: 0,
  count: 0
}));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) => {
      if (typeof path === 'string' && path === fsControl.targetPath) {
        fsControl.count += 1;
        if (fsControl.hideOnCall === fsControl.count) return false;
      }
      return actual.existsSync(path);
    }
  };
});

import { loadGlobalConfig } from '../../../../src/services/config/config-global-loader.js';

declareDimensions(
  'tests/unit/services/config/config-global-loader.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns structured config objects, no rendered output' }]
);

let home: string;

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
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
}

function writeRaw(path: string, content: string): void {
  writeFileSync(path, content, 'utf8');
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'peaks-global-loader-'));
  sandbox.home = home;
  mkdirSync(peaksDir(), { recursive: true });
  fsControl.targetPath = configPath();
  fsControl.hideOnCall = 0;
  fsControl.count = 0;
});

afterEach(() => {
  if (existsSync(home)) rmSync(home, { recursive: true, force: true });
});

describe('behavior — absent, slim and legacy global config reads', () => {
  it('when the global config file is absent, should return null', () => {
    // given: a fresh temp home with no ~/.peaks/config.json
    // when: loadGlobalConfig runs
    // then: null signals a first-run install
    expect(loadGlobalConfig()).toBeNull();
  });

  it('when the config is already slim v2, should return it without creating sidecars', () => {
    // given: a v2 config containing only version and an ocr record
    // when: loadGlobalConfig runs
    // then: the parsed object is returned unchanged and no sidecars are written
    writeJson(configPath(), { version: '2.0.0', ocr: { llm: { model: 'vision' } } });

    const loaded = loadGlobalConfig();

    expect(loaded).toEqual({ version: '2.0.0', ocr: { llm: { model: 'vision' } } });
    expect(existsSync(sidecarPath('providers.json'))).toBe(false);
    expect(existsSync(sidecarPath('proxy.json'))).toBe(false);
    expect(existsSync(sidecarPath('workspaces.json'))).toBe(false);
  });
});

describe('a11y — unreadable and legacy config refusals', () => {
  it('when the config carries a 1.x version string, should throw the migration error', () => {
    // given: a legacy config file at version 1.4.0
    // when: loadGlobalConfig runs
    // then: the CONFIG_LEGACY_VERSION error names the detected version and command
    writeJson(configPath(), { version: '1.4.0', providers: { anthropic: { model: 'x' } } });

    expect(() => loadGlobalConfig()).toThrow(
      'CONFIG_LEGACY_VERSION: ~/.peaks/config.json is at version "1.4.0", expected 2.0.0. Run `peaks config migrate --apply`.'
    );
  });

  it('when the config version is not a string, should report the version as unknown', () => {
    // given: a config file whose version is a number
    // when: loadGlobalConfig runs
    // then: the migration error reports an unknown version
    writeJson(configPath(), { version: 7 });

    expect(() => loadGlobalConfig()).toThrow(
      'CONFIG_LEGACY_VERSION: ~/.peaks/config.json is at version "unknown", expected 2.0.0. Run `peaks config migrate --apply`.'
    );
  });

  it('when the config file contains malformed JSON, should throw a parse error', () => {
    // given: a config file containing broken JSON
    // when: loadGlobalConfig runs
    // then: the JSON parse failure propagates instead of returning null
    writeRaw(configPath(), '{broken');

    expect(() => loadGlobalConfig()).toThrow(SyntaxError);
  });
});

describe('integration — legacy sidecar promotion and slim rewrite', () => {
  it('when legacy providers exist beside an existing sidecar, should merge and slim the config', () => {
    // given: an existing providers sidecar and a v2 config with providers + ocr + legacy field
    // when: loadGlobalConfig runs
    // then: providers merge with legacy values winning, ocr survives, and config becomes slim
    writeJson(sidecarPath('providers.json'), {
      version: '2.0.0',
      providers: { existing: { model: 'old-existing' }, shared: { model: 'old-shared' } }
    });
    writeJson(configPath(), {
      version: '2.0.0',
      providers: { shared: { model: 'new-shared' }, added: { model: 'new-added' } },
      ocr: { llm: { model: 'vision' } },
      language: 'zh-CN'
    });

    const loaded = loadGlobalConfig();

    expect(loaded).toEqual({ version: '2.0.0', ocr: { llm: { model: 'vision' } } });
    expect(readJson(configPath())).toEqual({
      version: '2.0.0',
      ocr: { llm: { model: 'vision' } }
    });
    expect(readJson(sidecarPath('providers.json'))).toEqual({
      version: '2.0.0',
      providers: {
        existing: { model: 'old-existing' },
        shared: { model: 'new-shared' },
        added: { model: 'new-added' }
      }
    });
  });

  it('when legacy providers exist without a sidecar, should write the fallback sidecar and drop ocr', () => {
    // given: a v2 config with providers and no ocr field or providers sidecar
    // when: loadGlobalConfig runs
    // then: the sidecar receives the providers and the slim config has only version
    writeJson(configPath(), {
      version: '2.0.0',
      providers: { anthropic: { model: 'claude' } },
      language: 'en'
    });

    const loaded = loadGlobalConfig();

    expect(loaded).toEqual({ version: '2.0.0' });
    expect(readJson(configPath())).toEqual({ version: '2.0.0' });
    expect(readJson(sidecarPath('providers.json'))).toEqual({
      version: '2.0.0',
      providers: { anthropic: { model: 'claude' } }
    });
  });

  it('when the existing providers sidecar lacks a providers map, should merge over an empty map', () => {
    // given: an existing sidecar with only a version and a config declaring providers
    // when: loadGlobalConfig runs
    // then: the merged sidecar contains only the legacy providers
    writeJson(sidecarPath('providers.json'), { version: '2.0.0' });
    writeJson(configPath(), { version: '2.0.0', providers: { p: { model: 'm' } } });

    loadGlobalConfig();

    expect(readJson(sidecarPath('providers.json'))).toEqual({
      version: '2.0.0',
      providers: { p: { model: 'm' } }
    });
  });

  it('when legacy proxy exists without a sidecar, should write the httpProxy sidecar', () => {
    // given: a v2 config with a proxy record holding httpProxy and an extra field
    // when: loadGlobalConfig runs
    // then: the proxy sidecar is written with the version and httpProxy only
    writeJson(configPath(), {
      version: '2.0.0',
      proxy: { httpProxy: 'https://proxy.local', ignored: 'x' },
      language: 'en'
    });

    loadGlobalConfig();

    expect(readJson(sidecarPath('proxy.json'))).toEqual({
      version: '2.0.0',
      httpProxy: 'https://proxy.local'
    });
  });

  it('when a proxy sidecar already exists, should preserve it instead of overwriting', () => {
    // given: an existing proxy sidecar and a v2 config with a different legacy proxy
    // when: loadGlobalConfig runs
    // then: the existing sidecar value is kept
    writeJson(sidecarPath('proxy.json'), {
      version: '2.0.0',
      httpProxy: 'https://existing.local'
    });
    writeJson(configPath(), { version: '2.0.0', proxy: { httpProxy: 'https://new.local' } });

    loadGlobalConfig();

    expect(readJson(sidecarPath('proxy.json'))).toEqual({
      version: '2.0.0',
      httpProxy: 'https://existing.local'
    });
  });

  it('when legacy proxy or providers fields have invalid shapes, should ignore them', () => {
    // given: a config whose proxy/provider/workspace legacy fields are mis-typed
    // when: loadGlobalConfig runs
    // then: no sidecar is created and the slim config loses the legacy fields
    writeJson(configPath(), {
      version: '2.0.0',
      proxy: [],
      providers: 'not-a-record',
      workspaces: 'not-an-array',
      language: 'en'
    });

    const first = loadGlobalConfig();
    expect(first).toEqual({ version: '2.0.0' });
    expect(existsSync(sidecarPath('proxy.json'))).toBe(false);
    expect(existsSync(sidecarPath('providers.json'))).toBe(false);
    expect(existsSync(sidecarPath('workspaces.json'))).toBe(false);

    writeJson(configPath(), {
      version: '2.0.0',
      proxy: { httpProxy: 123 },
      language: 'en'
    });
    const second = loadGlobalConfig();
    expect(second).toEqual({ version: '2.0.0' });
    expect(existsSync(sidecarPath('proxy.json'))).toBe(false);
  });

  it('when legacy workspaces and currentWorkspace exist, should write both sidecar fields', () => {
    // given: a v2 config with a workspaces array and a currentWorkspace string
    // when: loadGlobalConfig runs
    // then: the workspaces sidecar receives both values
    writeJson(configPath(), {
      version: '2.0.0',
      workspaces: [{ workspaceId: 'w1' }],
      currentWorkspace: 'w1',
      language: 'en'
    });

    loadGlobalConfig();

    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [{ workspaceId: 'w1' }],
      currentWorkspace: 'w1'
    });
  });

  it('when only currentWorkspace is a string, should write an empty workspace list', () => {
    // given: a v2 config with currentWorkspace but no workspaces array
    // when: loadGlobalConfig runs
    // then: the sidecar carries an empty list plus the pointer
    writeJson(configPath(), {
      version: '2.0.0',
      currentWorkspace: 'w2',
      language: 'en'
    });

    loadGlobalConfig();

    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [],
      currentWorkspace: 'w2'
    });
  });

  it('when only workspaces is an array, should write a null currentWorkspace', () => {
    // given: a v2 config with a workspaces array but no string currentWorkspace
    // when: loadGlobalConfig runs
    // then: the sidecar carries the list and a null pointer
    writeJson(configPath(), {
      version: '2.0.0',
      workspaces: [{ workspaceId: 'w3' }],
      language: 'en'
    });

    loadGlobalConfig();

    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [{ workspaceId: 'w3' }],
      currentWorkspace: null
    });
  });

  it('when a workspaces sidecar already exists, should preserve it', () => {
    // given: an existing workspaces sidecar and a v2 config with different legacy values
    // when: loadGlobalConfig runs
    // then: the existing sidecar is left untouched
    writeJson(sidecarPath('workspaces.json'), {
      version: '2.0.0',
      workspaces: [{ workspaceId: 'keep' }],
      currentWorkspace: 'keep'
    });
    writeJson(configPath(), {
      version: '2.0.0',
      workspaces: [],
      currentWorkspace: 'new',
      language: 'en'
    });

    loadGlobalConfig();

    expect(readJson(sidecarPath('workspaces.json'))).toEqual({
      version: '2.0.0',
      workspaces: [{ workspaceId: 'keep' }],
      currentWorkspace: 'keep'
    });
  });

  it('when the config vanishes before OCR is read, should rewrite the slim config without ocr', () => {
    // given: a legacy v2 config with ocr where the OCR existence check fails
    // when: loadGlobalConfig runs the promotion path
    // then: the rewritten slim config drops ocr while still returning version 2.0.0
    writeJson(configPath(), {
      version: '2.0.0',
      ocr: { llm: { model: 'vision' } },
      language: 'en'
    });
    fsControl.hideOnCall = 2;

    const loaded = loadGlobalConfig();

    expect(loaded).toEqual({ version: '2.0.0' });
    expect(readJson(configPath())).toEqual({ version: '2.0.0' });
  });

  it('when the config vanishes before the final slim re-read, should return a version-only fallback', () => {
    // given: a legacy v2 config with ocr where the final existence check fails
    // when: loadGlobalConfig runs the promotion path
    // then: the returned config falls back to version-only while the file keeps ocr
    writeJson(configPath(), {
      version: '2.0.0',
      ocr: { llm: { model: 'vision' } },
      language: 'en'
    });
    fsControl.hideOnCall = 3;

    const loaded = loadGlobalConfig();

    expect(loaded).toEqual({ version: '2.0.0' });
    expect(readJson(configPath())).toEqual({
      version: '2.0.0',
      ocr: { llm: { model: 'vision' } }
    });
  });
});
