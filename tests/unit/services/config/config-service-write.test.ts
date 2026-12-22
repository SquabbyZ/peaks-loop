// tests/unit/services/config/config-service-write.test.ts
//
// Write-path coverage for config-service.ts writeConfig: layer validation,
// project-layer secret refusal, provider/proxy validation, workspace/pointer
// sanitization, and merge-on-write for both user and project layers.
// All home and cwd paths live under os.tmpdir() via a mocked homedir; the
// real user home and real repo are never touched.
//
// Dimensions covered: behavior (refusals, merging, sanitization),
// integration (real temp config files), a11y (error message text).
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

import { writeConfig } from '../../../../src/services/config/config-service.js';
import type { ConfigLayer, PeaksConfig } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/config/config-service-write.test.ts',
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
  home = makeDir('peaks-cfgwrite-home-');
  sandbox.home = home;
  mkdirSync(join(home, '.peaks'), { recursive: true });
  projectDir = makeDir('peaks-cfgwrite-proj-');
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

describe('a11y — writeConfig validation refusals', () => {
  it('when the layer is invalid, should throw an invalid-layer error', () => {
    // given: an unsupported layer name cast to the config layer type
    // when: writeConfig is called
    // then: the invalid layer is rejected before any file access
    expect(() => writeConfig({ version: '1.0.0' }, 'global' as ConfigLayer)).toThrow(
      'Invalid config layer'
    );
  });

  it('when the project layer is given providers, should refuse as sensitive', () => {
    // given: a project-layer write carrying providers
    // when: writeConfig is called
    // then: the sensitive-key refusal is thrown
    expect(() =>
      writeConfig({ providers: { anthropic: { baseUrl: 'https://api.example.com' } } }, 'project')
    ).toThrow('Sensitive config keys must be stored in the user config layer');
  });

  it('when the project layer is given a proxy, should refuse as sensitive', () => {
    // given: a project-layer write carrying a proxy
    // when: writeConfig is called
    // then: the sensitive-key refusal is thrown
    expect(() =>
      writeConfig({ proxy: { httpProxy: 'http://proxy.local:8080' } }, 'project')
    ).toThrow('Sensitive config keys must be stored in the user config layer');
  });

  it('when the project layer carries a sensitive value such as tokens, should refuse it', () => {
    // given: a project-layer write carrying tokens
    // when: writeConfig is called
    // then: nested sensitive detection refuses the write
    expect(() => writeConfig({ tokens: { GitHubToken: { env: 'GH_TOKEN' } } }, 'project')).toThrow(
      'Sensitive config keys must be stored in the user config layer'
    );
  });

  it('when a provider base URL is insecure, should throw the provider URL error', () => {
    // given: a user-layer write with an http provider base URL
    // when: writeConfig is called
    // then: provider validation rejects the insecure URL
    expect(() =>
      writeConfig({
        providers: { anthropic: { baseUrl: 'http://insecure.example.com' } }
      })
    ).toThrow('Provider base URL must be HTTPS without embedded credentials, query, or fragment');
  });

  it('when a proxy URL is not http or https, should throw the proxy URL error', () => {
    // given: a user-layer write with an ftp proxy URL
    // when: writeConfig is called
    // then: proxy validation rejects the URL
    expect(() => writeConfig({ proxy: { httpProxy: 'ftp://proxy.example.com' } })).toThrow(
      'Proxy URL must be an HTTP or HTTPS URL without embedded credentials'
    );
  });
});

describe('integration — writeConfig project layer', () => {
  it('when writing to the project layer, should merge with existing project config', () => {
    // given: an existing project config with a language
    // when: a partial write adds economyMode
    // then: both keys are present in the written project file
    writeFileSync(projectConfigPath(), JSON.stringify({ language: 'en' }), 'utf8');
    writeConfig({ economyMode: true }, 'project');
    expect(readJson(projectConfigPath())).toEqual({ language: 'en', economyMode: true });
  });

  it('when the project config is corrupt, should overwrite it with the partial config', () => {
    // given: a project config containing invalid JSON
    // when: a partial write runs
    // then: the corrupt content is replaced by the new partial
    writeFileSync(projectConfigPath(), '{corrupt', 'utf8');
    writeConfig({ version: '2.0.0' }, 'project');
    expect(readJson(projectConfigPath())).toEqual({ version: '2.0.0' });
  });

  it('when the partial carries malformed workspaces, should coerce and drop invalid entries', () => {
    // given: a partial workspace list containing one valid and two invalid entries
    // when: the partial is written to the project layer
    // then: only the valid workspace survives in the file
    const partial = {
      workspaces: [
        { workspaceId: 'ws-1', name: 'Main', rootPath: '/tmp/ws', installedCapabilityIds: ['c'] },
        { workspaceId: 'bad id', name: 'Bad', rootPath: '/r', installedCapabilityIds: [] },
        null
      ]
    } as unknown as Partial<PeaksConfig>;
    writeConfig(partial, 'project');
    expect(readJson(projectConfigPath()).workspaces).toEqual([
      { workspaceId: 'ws-1', name: 'Main', rootPath: '/tmp/ws', installedCapabilityIds: ['c'] }
    ]);
  });

  it('when currentWorkspace is a non-string value, should drop the pointer from the written file', () => {
    // given: an existing pointer overwritten by a numeric value
    // when: the partial is written to the project layer
    // then: the invalid currentWorkspace key is removed
    writeFileSync(
      projectConfigPath(),
      JSON.stringify({ currentWorkspace: 'old', version: '1.0.0' }),
      'utf8'
    );
    writeConfig({ currentWorkspace: 42 } as unknown as Partial<PeaksConfig>, 'project');
    const written = readJson(projectConfigPath());
    expect(written).toEqual({ version: '1.0.0' });
    expect('currentWorkspace' in written).toBe(false);
  });

  it('when currentWorkspace is a string or null, should preserve the pointer', () => {
    // given: partial writes with a string pointer and a null pointer
    // when: each is written to the project layer
    // then: both pointer values survive sanitization
    writeConfig({ currentWorkspace: 'ws-1' }, 'project');
    expect(readJson(projectConfigPath()).currentWorkspace).toBe('ws-1');
    writeConfig({ currentWorkspace: null }, 'project');
    expect(readJson(projectConfigPath()).currentWorkspace).toBeNull();
  });
});

describe('integration — writeConfig user layer', () => {
  it('when the user config directory is missing, should create it and write the partial', () => {
    // given: a home directory with no .peaks subdirectory
    // when: a partial is written to the user layer
    // then: the directory and config file are created
    rmSync(join(home, '.peaks'), { recursive: true, force: true });
    writeConfig({ version: '3.0.0' });
    expect(existsSync(userConfigPath())).toBe(true);
    expect(readJson(userConfigPath())).toEqual({ version: '3.0.0' });
  });

  it('when writing to an existing user config, should merge with prior keys', () => {
    // given: an existing user config
    // when: a second partial write adds language
    // then: both the old and new keys are present
    writeConfig({ version: '3.0.0' });
    writeConfig({ language: 'en' });
    expect(readJson(userConfigPath())).toEqual({ version: '3.0.0', language: 'en' });
  });

  it('when the existing user config is corrupt, should overwrite it cleanly', () => {
    // given: a user config containing invalid JSON
    // when: a partial write runs
    // then: the corrupt file is replaced by the partial
    writeFileSync(userConfigPath(), '{broken', 'utf8');
    writeConfig({ economyMode: true });
    expect(readJson(userConfigPath())).toEqual({ economyMode: true });
  });

  it('when a user partial carries sensitive providers and proxy, should write them after validation', () => {
    // given: a valid provider base URL and valid http proxy on the user layer
    // when: the partial is written
    // then: both sensitive sections are persisted
    writeConfig({
      providers: { anthropic: { model: 'claude', baseUrl: 'https://api.example.com' } },
      proxy: { httpProxy: 'http://proxy.local:8080' }
    });
    expect(readJson(userConfigPath())).toEqual({
      providers: { anthropic: { model: 'claude', baseUrl: 'https://api.example.com' } },
      proxy: { httpProxy: 'http://proxy.local:8080' }
    });
  });

  it('when a provider entry is undefined, should skip its base URL validation', () => {
    // given: a providers map whose only entry is undefined
    // when: the partial is written to the user layer
    // then: validation accepts it and the write succeeds
    const partial = {
      providers: { ghost: undefined }
    } as unknown as Partial<PeaksConfig>;
    expect(() => writeConfig(partial)).not.toThrow();
    expect(existsSync(userConfigPath())).toBe(true);
  });

  it('when the user partial has workspaces and a null pointer, should sanitize and keep the null', () => {
    // given: a user partial with only an invalid workspace entry and a null pointer
    // when: the partial is written
    // then: workspaces become an empty list and currentWorkspace stays null
    const partial = {
      workspaces: ['not-a-workspace'],
      currentWorkspace: null
    } as unknown as Partial<PeaksConfig>;
    writeConfig(partial);
    expect(readJson(userConfigPath())).toEqual({ workspaces: [], currentWorkspace: null });
  });

  it('when the user partial has no workspace keys, should leave the existing shape untouched', () => {
    // given: a plain partial with no workspaces or currentWorkspace
    // when: the partial is written
    // then: the written file contains only the supplied key
    writeConfig({ language: 'zh-CN' });
    expect(readJson(userConfigPath())).toEqual({ language: 'zh-CN' });
  });
});
