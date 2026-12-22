// tests/unit/services/config/config-coercion.test.ts
//
// Behavior coverage for coercion of untrusted JSON into typed config shapes.
// Exercises every exported coercer, its drop/invalid branches, and the
// language inference error message.
//
// Dimensions covered: behavior, a11y (human-readable error message surface).
// Omitted: render (no formatted output), integration (pure functions with no
// fs, subprocess, or network boundary).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  inferHumanLanguage,
  toModelProviderConfig,
  toPeaksConfig,
  toProviderModelConfig,
  toTokenConfig,
  toWorkspaceConfigs
} from '../../../../src/services/config/config-coercion.js';

declareDimensions(
  'tests/unit/services/config/config-coercion.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'coercers return typed objects, not rendered output' },
    { dim: 'integration', reason: 'pure coercion with no fs, subprocess, or network boundary' }
  ]
);

describe('behavior — workspace config coercion', () => {
  it('when the input is not an array, should return an empty workspace list', () => {
    // given: non-array values including null, strings, numbers, and objects
    // when: workspace configs are coerced
    // then: every non-array input yields an empty list
    for (const input of [null, undefined, 'x', 42, {}, { workspaceId: 'w' }]) {
      expect(toWorkspaceConfigs(input)).toEqual([]);
    }
  });

  it('when a workspace entry is complete, should keep its fields and omit absent artifact sections', () => {
    // given: a valid workspace with no artifact repo or storage
    // when: workspace configs are coerced
    // then: the entry is kept and neither optional artifact key is present
    const result = toWorkspaceConfigs([
      {
        workspaceId: 'team_1.sub-2',
        name: 'Main',
        rootPath: '/tmp/ws',
        installedCapabilityIds: ['cap-a', 'cap-b'],
        ignoredExtra: 'dropped'
      }
    ]);

    expect(result).toEqual([
      {
        workspaceId: 'team_1.sub-2',
        name: 'Main',
        rootPath: '/tmp/ws',
        installedCapabilityIds: ['cap-a', 'cap-b']
      }
    ]);
    expect(result[0]).not.toHaveProperty('artifactRepo');
    expect(result[0]).not.toHaveProperty('artifactStorage');
  });

  it('when an entry carries a valid github or gitlab artifact remote, should keep the remote', () => {
    // given: workspaces declaring providers github and gitlab
    // when: workspace configs are coerced
    // then: both providers survive with owner and name intact
    for (const provider of ['github', 'gitlab'] as const) {
      const result = toWorkspaceConfigs([
        {
          workspaceId: 'ws-1',
          name: 'Main',
          rootPath: '/tmp/ws',
          installedCapabilityIds: [],
          artifactRepo: { provider, owner: 'org', name: 'repo' }
        }
      ]);
      expect(result[0]?.artifactRepo).toEqual({ provider, owner: 'org', name: 'repo' });
    }
  });

  it('when an artifact remote is invalid, should drop the remote but keep the workspace', () => {
    // given: remotes with bad provider, non-string fields, or unsafe path segments
    // when: workspace configs are coerced
    // then: the workspace survives and no artifactRepo is attached
    const badRemotes: unknown[] = [
      'org/repo',
      null,
      { provider: 'bitbucket', owner: 'org', name: 'repo' },
      { provider: 'github', owner: 42, name: 'repo' },
      { provider: 'github', owner: 'org', name: null },
      { provider: 'github', owner: '..', name: 'repo' },
      { provider: 'github', owner: 'org', name: 'bad.' }
    ];
    for (const artifactRepo of badRemotes) {
      const [workspace] = toWorkspaceConfigs([
        {
          workspaceId: 'ws-1',
          name: 'Main',
          rootPath: '/tmp/ws',
          installedCapabilityIds: [],
          artifactRepo
        }
      ]);
      expect(workspace).toBeDefined();
      expect(workspace).not.toHaveProperty('artifactRepo');
    }
  });

  it('when artifact storage is local, should keep the mode and optional local path', () => {
    // given: local storage with and without a localPath
    // when: workspace configs are coerced
    // then: localPath is present only when it was a string
    const withPath = toWorkspaceConfigs([
      {
        workspaceId: 'ws-1',
        name: 'Main',
        rootPath: '/tmp/ws',
        installedCapabilityIds: [],
        artifactStorage: { mode: 'local', localPath: '/var/artifacts' }
      }
    ]);
    const withoutPath = toWorkspaceConfigs([
      {
        workspaceId: 'ws-1',
        name: 'Main',
        rootPath: '/tmp/ws',
        installedCapabilityIds: [],
        artifactStorage: { mode: 'local' }
      }
    ]);

    expect(withPath[0]?.artifactStorage).toEqual({
      mode: 'local',
      localPath: '/var/artifacts'
    });
    expect(withoutPath[0]?.artifactStorage).toEqual({ mode: 'local' });
  });

  it('when artifact storage sync is declared with a valid remote, should keep both path and remote', () => {
    // given: local-with-remote-sync storage carrying a github remote and localPath
    // when: workspace configs are coerced
    // then: mode, localPath, and remote are all preserved
    const [workspace] = toWorkspaceConfigs([
      {
        workspaceId: 'ws-1',
        name: 'Main',
        rootPath: '/tmp/ws',
        installedCapabilityIds: [],
        artifactStorage: {
          mode: 'local-with-remote-sync',
          localPath: '/var/artifacts',
          remote: { provider: 'github', owner: 'org', name: 'repo' }
        }
      }
    ]);

    expect(workspace?.artifactStorage).toEqual({
      mode: 'local-with-remote-sync',
      localPath: '/var/artifacts',
      remote: { provider: 'github', owner: 'org', name: 'repo' }
    });
  });

  it('when artifact storage is malformed, should drop the storage section', () => {
    // given: non-record storage, sync storage without a valid remote, and an unknown mode
    // when: workspace configs are coerced
    // then: every malformed storage is omitted while the workspace remains
    const badStorages: unknown[] = [
      'local',
      null,
      { mode: 'smb' },
      { mode: 'local-with-remote-sync' },
      { mode: 'local-with-remote-sync', remote: { provider: 'github', owner: '..', name: 'repo' } }
    ];
    for (const artifactStorage of badStorages) {
      const [workspace] = toWorkspaceConfigs([
        {
          workspaceId: 'ws-1',
          name: 'Main',
          rootPath: '/tmp/ws',
          installedCapabilityIds: [],
          artifactStorage
        }
      ]);
      expect(workspace).toBeDefined();
      expect(workspace).not.toHaveProperty('artifactStorage');
    }
  });

  it('when workspace entries violate the schema, should filter them out and keep valid neighbours', () => {
    // given: a mixed list with invalid entries beside one valid workspace
    // when: workspace configs are coerced
    // then: only the valid workspace is returned
    const result = toWorkspaceConfigs([
      null,
      'not-an-object',
      7,
      [],
      { name: 'Missing id', rootPath: '/r', installedCapabilityIds: [] },
      { workspaceId: 42, name: 'Bad id', rootPath: '/r', installedCapabilityIds: [] },
      { workspaceId: '..', name: 'Unsafe id', rootPath: '/r', installedCapabilityIds: [] },
      { workspaceId: 'bad name', name: 'Spaced id', rootPath: '/r', installedCapabilityIds: [] },
      { workspaceId: 'bad.', name: 'Trailing dot', rootPath: '/r', installedCapabilityIds: [] },
      { workspaceId: 'ws-1', name: 9, rootPath: '/r', installedCapabilityIds: [] },
      { workspaceId: 'ws-1', name: 'No root', rootPath: null, installedCapabilityIds: [] },
      { workspaceId: 'ws-1', name: 'No caps', rootPath: '/r' },
      { workspaceId: 'ws-1', name: 'Bad caps', rootPath: '/r', installedCapabilityIds: 'cap-a' },
      {
        workspaceId: 'ws-1',
        name: 'Non-string cap',
        rootPath: '/r',
        installedCapabilityIds: ['cap-a', 3]
      },
      { workspaceId: 'ws-ok', name: 'Valid', rootPath: '/r', installedCapabilityIds: ['cap-a'] }
    ]);

    expect(result).toEqual([
      { workspaceId: 'ws-ok', name: 'Valid', rootPath: '/r', installedCapabilityIds: ['cap-a'] }
    ]);
  });
});

describe('behavior — provider, token, and proxy coercion', () => {
  it('when a provider model config is not an object, should return an empty config', () => {
    // given: non-record values
    // when: provider model configs are coerced
    // then: each yields an empty object
    for (const input of [null, undefined, 'model', 3, ['a']]) {
      expect(toProviderModelConfig(input)).toEqual({});
    }
  });

  it('when provider fields are present, should trim the model and keep string fields', () => {
    // given: a provider config with padded model, baseUrl, apiKey, and an unknown field
    // when: the provider config is coerced
    // then: model is trimmed, string fields are kept, and non-string fields are dropped
    expect(
      toProviderModelConfig({
        model: '  claude-sonnet  ',
        baseUrl: 'https://api.example.com',
        apiKey: 'secret',
        extra: 'ignored'
      })
    ).toEqual({ model: 'claude-sonnet', baseUrl: 'https://api.example.com', apiKey: 'secret' });

    expect(toProviderModelConfig({ model: '   ', baseUrl: 5, apiKey: null })).toEqual({});
    expect(toProviderModelConfig({ model: 7, baseUrl: '', apiKey: '' })).toEqual({
      baseUrl: '',
      apiKey: ''
    });
  });

  it('when multiple providers are declared, should map each provider id to its coerced value', () => {
    // given: one valid provider config and one non-record provider config
    // when: the provider map is coerced
    // then: each id is retained and the malformed one becomes an empty config
    expect(
      toModelProviderConfig({
        openai: { model: 'gpt', apiKey: 'k' },
        broken: 'not-a-record'
      })
    ).toEqual({
      openai: { model: 'gpt', apiKey: 'k' },
      broken: {}
    });
    expect(toModelProviderConfig('not-a-record')).toEqual({});
    expect(toModelProviderConfig({})).toEqual({});
  });

  it('when token entries use env, keychain, or ghCli, should coerce with env winning over keychain over ghCli', () => {
    // given: token entries covering every supported key and precedence order
    // when: token configs are coerced
    // then: supported keys are kept, trimmed, and prioritised correctly
    expect(
      toTokenConfig({
        AnthropicApiKey: { env: '  ANTHROPIC_KEY  ', keychain: 'kc', ghCli: true },
        OpenAiApiKey: { env: '   ', keychain: '  vault  ' },
        GitHubToken: { ghCli: true, env: '', keychain: ' ' },
        GitLabToken: { env: 5, keychain: 'gitlab-kc' },
        UnknownKey: { env: 'IGNORED' }
      })
    ).toEqual({
      AnthropicApiKey: { env: 'ANTHROPIC_KEY' },
      OpenAiApiKey: { keychain: 'vault' },
      GitHubToken: { ghCli: true },
      GitLabToken: { keychain: 'gitlab-kc' }
    });
  });

  it('when a token entry carries no usable reference, should drop it', () => {
    // given: token entries that are empty, non-records, or have non-true ghCli
    // when: token configs are coerced
    // then: only valid-looking entries survive and none of the invalid ones do
    expect(
      toTokenConfig({
        AnthropicApiKey: {},
        OpenAiApiKey: null,
        GitHubToken: { ghCli: 'true' },
        GitLabToken: { ghCli: false, env: ' ', keychain: '' }
      })
    ).toEqual({});
    expect(toTokenConfig('not-a-record')).toEqual({});
    expect(
      toTokenConfig({
        AnthropicApiKey: { env: 'A' },
        OpenAiApiKey: { env: 'B' },
        GitHubToken: { env: 'C' },
        GitLabToken: { env: 'D' }
      })
    ).toEqual({
      AnthropicApiKey: { env: 'A' },
      OpenAiApiKey: { env: 'B' },
      GitHubToken: { env: 'C' },
      GitLabToken: { env: 'D' }
    });
  });

  it('when top-level Peaks config fields are valid, should coerce all supported fields', () => {
    // given: a full config record with version, language, model, flags, tokens, providers, and proxy
    // when: the Peaks config is coerced
    // then: every field is represented with its typed shape
    const result = toPeaksConfig({
      version: '5.1.33',
      language: 'zh-CN',
      model: 'opus',
      economyMode: true,
      swarmMode: false,
      tokens: { GitHubToken: { env: 'GH_TOKEN' } },
      providers: {
        anthropic: { model: 'claude', baseUrl: 'https://api.example.com', apiKey: 'k' }
      },
      proxy: { httpProxy: 'http://proxy.local:8080' }
    });

    expect(result).toEqual({
      version: '5.1.33',
      language: 'zh-CN',
      model: 'opus',
      economyMode: true,
      swarmMode: false,
      tokens: { GitHubToken: { env: 'GH_TOKEN' } },
      providers: {
        anthropic: { model: 'claude', baseUrl: 'https://api.example.com', apiKey: 'k' }
      },
      proxy: { httpProxy: 'http://proxy.local:8080' }
    });
  });

  it('when the model preference is one of haiku, sonnet, or opus, should keep it', () => {
    // given: each supported model name
    // when: the Peaks config is coerced
    // then: the model field survives for all three preferences
    for (const model of ['haiku', 'sonnet', 'opus'] as const) {
      expect(toPeaksConfig({ model })).toEqual({ model });
    }
  });

  it('when top-level Peaks config fields are malformed, should omit them', () => {
    // given: wrong-typed and disallowed top-level fields plus invalid proxies
    // when: the Peaks config is coerced
    // then: all malformed fields are dropped and the result is empty
    expect(
      toPeaksConfig({
        version: 1,
        language: null,
        model: 'gpt-4',
        economyMode: 'yes',
        swarmMode: 1,
        tokens: ['not', 'record'],
        providers: 'not-a-record',
        proxy: 'http://proxy.local'
      })
    ).toEqual({});
    expect(
      toPeaksConfig({
        model: 5,
        tokens: null,
        providers: [],
        proxy: { httpProxy: 'ftp://proxy.local' }
      })
    ).toEqual({});
    expect(toPeaksConfig({ proxy: {} })).toEqual({});
    expect(toPeaksConfig({ proxy: { httpProxy: 42 } })).toEqual({});
    expect(toPeaksConfig(null)).toEqual({});
    expect(toPeaksConfig('not-a-record')).toEqual({});
  });

  it('when an https proxy is declared, should keep the proxy config', () => {
    // given: an https proxy URL
    // when: the Peaks config is coerced
    // then: the proxy field is retained
    expect(toPeaksConfig({ proxy: { httpProxy: 'https://proxy.local' } })).toEqual({
      proxy: { httpProxy: 'https://proxy.local' }
    });
  });
});

describe('a11y — language inference error surface', () => {
  it('when the language value is empty or whitespace, should throw a readable error', () => {
    // given: an empty string and a whitespace-only string
    // when: the human language is inferred
    // then: both throw the non-empty language error
    for (const input of ['', '   ', '\t\n']) {
      expect(() => inferHumanLanguage(input)).toThrow('Language must be non-empty');
    }
  });

  it('when the language starts with zh or contains CJK characters, should infer zh-CN', () => {
    // given: zh tags and Chinese text
    // when: the human language is inferred
    // then: each resolves to zh-CN
    for (const input of ['zh', 'zh-CN', 'ZH-TW', 'zh-Hans', '中文', 'mixed english 中文']) {
      expect(inferHumanLanguage(input)).toBe('zh-CN');
    }
  });

  it('when the language starts with en or is unknown, should fall back to en', () => {
    // given: English tags, a padded English tag, and non-Chinese unknown languages
    // when: the human language is inferred
    // then: each resolves to en
    for (const input of ['en', 'EN-US', ' en ', 'fr-FR', 'English']) {
      expect(inferHumanLanguage(input)).toBe('en');
    }
  });
});
