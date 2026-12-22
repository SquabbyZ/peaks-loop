// tests/unit/services/config/config-service-read.test.ts
//
// Read-path coverage for config-service.ts: layer predicate, user config path,
// context-window override lookup, project language bootstrap, and layered
// readConfig merging with sensitive-key stripping.
// All home directories are redirected to os.tmpdir() via a mocked homedir;
// process.cwd is stubbed to temp project roots so the real repo is untouched.
//
// Dimensions covered: behavior (merging, bootstrap, overrides), integration
// (real temp config files and markers), a11y (validation error text).
// Omitted: render (returns structured config objects, no rendered output).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ home: '', cwd: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import {
  CONTEXT_WINDOW_TOKENS_CONFIG_KEY,
  bootstrapProjectLanguageConfig,
  getUserConfigPath,
  globalConfigPath,
  isConfigLayer,
  readConfig,
  readContextWindowTokensOverride
} from '../../../../src/services/config/config-service.js';
import { CLI_VERSION } from 'peaks-loop-shared/version';

declareDimensions(
  'tests/unit/services/config/config-service-read.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns structured config values, no rendered output' }]
);

let home: string;
let cleanupDirs: string[];

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function makeProject(withMarker = true): string {
  const dir = makeDir('peaks-cfgread-proj-');
  if (withMarker) {
    mkdirSync(join(dir, '.peaks'), { recursive: true });
    writeFileSync(join(dir, '.peaks', 'config.json'), '{}', 'utf8');
  }
  return dir;
}

function writeJson(path: string, data: unknown): void {
  writeFileSync(path, JSON.stringify(data, null, 2), 'utf8');
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function userConfigPath(): string {
  return join(home, '.peaks', 'config.json');
}

function projectConfigPath(projectDir: string): string {
  return join(projectDir, '.peaks', 'config.json');
}

beforeEach(() => {
  cleanupDirs = [];
  home = makeDir('peaks-cfgread-home-');
  sandbox.home = home;
  mkdirSync(join(home, '.peaks'), { recursive: true });
  sandbox.cwd = home;
  vi.spyOn(process, 'cwd').mockImplementation(() => sandbox.cwd);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of cleanupDirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  cleanupDirs = [];
});

describe('behavior — layer predicate and config paths', () => {
  it('when given user or project, should recognize only valid config layers', () => {
    // given: the two supported layer names and invalid alternatives
    // when: the layer predicate runs
    // then: only user and project are accepted
    expect(isConfigLayer('user')).toBe(true);
    expect(isConfigLayer('project')).toBe(true);
    expect(isConfigLayer('global')).toBe(false);
    expect(isConfigLayer('')).toBe(false);
  });

  it('when resolving config paths, should pin them under the mocked home directory', () => {
    // given: a temp home directory
    // when: user and global config paths are resolved
    // then: both point inside the temp home, never the real user home
    expect(getUserConfigPath()).toBe(resolve(home, '.peaks', 'config.json'));
    expect(globalConfigPath()).toBe(join(home, '.peaks', 'config.json'));
    expect(CONTEXT_WINDOW_TOKENS_CONFIG_KEY).toBe('context.windowTokens');
  });
});

describe('integration — readContextWindowTokensOverride', () => {
  it('when the project config declares the override, should prefer it over the user layer', () => {
    // given: user and project configs both declaring context.windowTokens
    // when: the override is read for the project root
    // then: the project value wins
    writeJson(userConfigPath(), { context: { windowTokens: 111 } });
    const projectDir = makeProject();
    writeJson(projectConfigPath(projectDir), { context: { windowTokens: 222 } });
    expect(readContextWindowTokensOverride(projectDir)).toBe(222);
  });

  it('when the project config lacks the key, should fall back to the user layer', () => {
    // given: user override present and a project config without the key
    // when: the override is read
    // then: the user value is returned
    writeJson(userConfigPath(), { context: { windowTokens: 333 } });
    const projectDir = makeProject();
    expect(readContextWindowTokensOverride(projectDir)).toBe(333);
  });

  it('when no project root is supplied, should read only the user layer', () => {
    // given: a user override and a null project root
    // when: the override is read
    // then: the user value is returned
    writeJson(userConfigPath(), { context: { windowTokens: 444 } });
    expect(readContextWindowTokensOverride(null)).toBe(444);
    expect(readContextWindowTokensOverride()).toBe(444);
  });

  it('when neither layer has a record config, should return undefined', () => {
    // given: no user config file and a project root without config
    // when: the override is read
    // then: undefined is returned
    const bareDir = makeDir('peaks-cfgread-bare-');
    expect(readContextWindowTokensOverride(bareDir)).toBeUndefined();
  });

  it('when a config layer is a JSON array and the other is missing, should return undefined', () => {
    // given: a user config that parses as an array
    // when: the override is read
    // then: the non-record JSON is ignored
    writeFileSync(userConfigPath(), '[]', 'utf8');
    expect(readContextWindowTokensOverride(null)).toBeUndefined();
  });

  it('when the project config is a JSON array, should fall through to the user layer', () => {
    // given: a project config that parses as an array and a valid user override
    // when: the override is read
    // then: the project array is skipped and the user value is returned
    writeJson(userConfigPath(), { context: { windowTokens: 555 } });
    const projectDir = makeProject();
    writeFileSync(projectConfigPath(projectDir), '[]', 'utf8');
    expect(readContextWindowTokensOverride(projectDir)).toBe(555);
  });

  it('when a config path is a directory, should swallow the validation error and return undefined', () => {
    // given: a directory occupying the user config path
    // when: the override is read
    // then: the failure degrades to undefined instead of throwing
    rmSync(userConfigPath(), { force: true });
    mkdirSync(userConfigPath(), { recursive: true });
    expect(readContextWindowTokensOverride(null)).toBeUndefined();
  });
});

describe('integration — bootstrapProjectLanguageConfig', () => {
  it('when the project has no config yet, should create it with the inferred language', () => {
    // given: an empty project root with no .peaks directory
    // when: the project language is bootstrapped with zh
    // then: a config file is written with the inferred zh-CN language
    const projectDir = makeDir('peaks-cfgread-boot-');
    bootstrapProjectLanguageConfig(projectDir, 'zh');
    expect(existsSync(projectConfigPath(projectDir))).toBe(true);
    expect(readJson(projectConfigPath(projectDir))).toEqual({ language: 'zh-CN' });
  });

  it('when the project already carries a non-empty language, should leave it unchanged', () => {
    // given: an existing project config with a language
    // when: the language is bootstrapped with a different value
    // then: the original file content is preserved
    const projectDir = makeProject();
    writeJson(projectConfigPath(projectDir), { version: '1.0.0', language: 'fr' });
    bootstrapProjectLanguageConfig(projectDir, 'en');
    expect(readJson(projectConfigPath(projectDir))).toEqual({
      version: '1.0.0',
      language: 'fr'
    });
  });

  it('when the existing language is whitespace or non-string, should overwrite it and preserve other keys', () => {
    // given: configs with a whitespace language and a numeric language
    // when: the language is bootstrapped with Chinese text
    // then: language becomes zh-CN while other keys survive
    const whitespaceProject = makeProject();
    writeJson(projectConfigPath(whitespaceProject), { version: '5', language: '   ' });
    bootstrapProjectLanguageConfig(whitespaceProject, 'en');
    expect(readJson(projectConfigPath(whitespaceProject))).toEqual({
      version: '5',
      language: 'en'
    });

    const numericProject = makeProject();
    writeJson(projectConfigPath(numericProject), { version: '5', language: 42 });
    bootstrapProjectLanguageConfig(numericProject, '中文');
    expect(readJson(projectConfigPath(numericProject))).toEqual({
      version: '5',
      language: 'zh-CN'
    });
  });

  it('when the existing project config is invalid JSON, should throw the readable parse error', () => {
    // given: a project config containing broken JSON
    // when: the language is bootstrapped
    // then: the bootstrap refuses with the documented error message
    const projectDir = makeProject();
    writeFileSync(projectConfigPath(projectDir), '{bad-json', 'utf8');
    expect(() => bootstrapProjectLanguageConfig(projectDir, 'en')).toThrow(
      'Project config must contain valid JSON'
    );
  });

  it('when the language argument is blank, should propagate the inference error', () => {
    // given: a blank language value
    // when: the language is bootstrapped
    // then: the non-empty language error is thrown before any write
    const projectDir = makeProject();
    expect(() => bootstrapProjectLanguageConfig(projectDir, '   ')).toThrow(
      'Language must be non-empty'
    );
  });
});

describe('behavior — readConfig layered merge', () => {
  it('when both layers exist, should merge them with project winning and project secrets stripped', () => {
    // given: user config with proxy/providers and project config with sensitive keys
    // when: readConfig discovers the project from cwd
    // then: project scalars win, but project providers/proxy/tokens are stripped while user proxy survives
    const projectDir = makeProject();
    writeJson(userConfigPath(), {
      version: '1.0.0-user',
      language: 'zh-CN',
      economyMode: true,
      proxy: { httpProxy: 'https://user-proxy.local' },
      providers: { anthropic: { model: 'claude', baseUrl: 'https://api.example.com' } }
    });
    writeJson(projectConfigPath(projectDir), {
      version: '2.0.0-project',
      language: 'en',
      economyMode: false,
      tokens: { GitHubToken: { env: 'GH_TOKEN' } },
      providers: { openai: { model: 'gpt', baseUrl: 'https://openai.example.com' } },
      proxy: { httpProxy: 'https://project-proxy.local' }
    });
    sandbox.cwd = projectDir;
    const result = readConfig();
    expect(result.version).toBe('2.0.0-project');
    expect(result.language).toBe('en');
    expect(result.economyMode).toBe(false);
    expect(result.proxy).toEqual({ httpProxy: 'https://user-proxy.local' });
    expect(result.providers).toEqual({
      anthropic: { model: 'claude', baseUrl: 'https://api.example.com' }
    });
    expect(result.tokens).toBeUndefined();
  });

  it('when only the user layer exists, should return user fields over defaults', () => {
    // given: a user config and an explicit project root with no marker
    // when: readConfig is called with that root
    // then: user values are applied on top of the default version
    const bare = makeDir('peaks-cfgread-nomarker-');
    writeJson(userConfigPath(), { version: '9.9.9', language: 'en' });
    const result = readConfig(bare);
    expect(result.version).toBe('9.9.9');
    expect(result.language).toBe('en');
  });

  it('when neither layer exists, should return the default config', () => {
    // given: no user config and no project marker
    // when: readConfig is called with a bare directory
    // then: the version falls back to the CLI default
    const bare = makeDir('peaks-cfgread-default-');
    const result = readConfig(bare);
    expect(result).toEqual({ version: CLI_VERSION });
  });

  it('when the project config is invalid JSON, should ignore the corrupt project layer', () => {
    // given: valid user config and a corrupt project config
    // when: readConfig is called with the project root
    // then: user values remain and project corruption is ignored
    writeJson(userConfigPath(), { version: 'user-version', language: 'zh-CN' });
    const projectDir = makeProject();
    writeFileSync(projectConfigPath(projectDir), '{corrupt', 'utf8');
    const result = readConfig(projectDir);
    expect(result.version).toBe('user-version');
    expect(result.language).toBe('zh-CN');
  });

  it('when the user config is a non-record JSON value, should ignore it', () => {
    // given: a user config that is a JSON array and a project config with a language
    // when: readConfig is called
    // then: the array is ignored and project fields remain
    writeFileSync(userConfigPath(), '["not","record"]', 'utf8');
    const projectDir = makeProject();
    writeJson(projectConfigPath(projectDir), { language: 'en' });
    const result = readConfig(projectDir);
    expect(result.language).toBe('en');
    expect(result.version).toBe(CLI_VERSION);
  });

  it('when projectRoot is explicitly null, should discover the project from cwd', () => {
    // given: cwd inside a project with a project config language
    // when: readConfig is called with null
    // then: the discovered project language is used
    const projectDir = makeProject();
    writeJson(projectConfigPath(projectDir), { language: 'zh-CN' });
    sandbox.cwd = projectDir;
    expect(readConfig(null).language).toBe('zh-CN');
  });
});
