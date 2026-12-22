// tests/unit/services/config/config-validation.test.ts
//
// Behavior coverage for config key/URL validators, sensitive-value detection,
// and secret redaction. Every validator's accept and reject branches are
// exercised with concrete error-message assertions.
//
// Dimensions covered: behavior, a11y (human-readable error messages).
// Omitted: render (no formatted output), integration (pure validation with no
// fs, subprocess, or network boundary).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  containsSensitiveConfigValue,
  getProxyUrlCandidate,
  isLegacyConfigKey,
  isProviderBaseUrlPath,
  isProviderConfigPath,
  isProxyConfigPath,
  isSecretKey,
  isSensitiveConfigPath,
  isValidProxyUrl,
  redactConfigSecrets,
  validateModelProviderConfig,
  validateProviderBaseUrl,
  validateProviderConfig,
  validateProxyConfig,
  validateProxyUrl
} from '../../../../src/services/config/config-validation.js';

declareDimensions(
  'tests/unit/services/config/config-validation.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'validators and redactors return data, not rendered output' },
    { dim: 'integration', reason: 'pure validation with no fs, subprocess, or network boundary' }
  ]
);

const PROVIDER_URL_ERROR =
  'Provider base URL must be HTTPS without embedded credentials, query, or fragment';
const PROXY_URL_ERROR = 'Proxy URL must be an HTTP or HTTPS URL without embedded credentials';

describe('behavior — config path predicates', () => {
  it('when a path contains any sensitive keyword, should flag it after normalisation', () => {
    // given: paths covering every sensitive keyword, including mixed case and punctuation
    // when: each path is checked for sensitivity
    // then: every keyword variant is flagged
    const sensitive = [
      'apiKey',
      'API_KEY',
      'accessKey',
      'privateKey',
      'token',
      'GitHubToken',
      'client_secret',
      'password',
      'bearer',
      'credential',
      'auth',
      'Authorization',
      'providers.anthropic.api-key'
    ];
    for (const path of sensitive) {
      expect(isSensitiveConfigPath(path)).toBe(true);
    }
  });

  it('when a path contains no sensitive keyword, should not flag it', () => {
    // given: benign config path names
    // when: each path is checked for sensitivity
    // then: none is flagged
    for (const path of [
      'version',
      'language',
      'model',
      'providers',
      'baseUrl',
      'proxy.httpProxy',
      'name'
    ]) {
      expect(isSensitiveConfigPath(path)).toBe(false);
    }
  });

  it('when a key is a secret key, should delegate to the sensitivity rule', () => {
    // given: one secret-looking key and one benign key
    // when: isSecretKey is called
    // then: only the secret-looking key is flagged
    expect(isSecretKey('GitHubToken')).toBe(true);
    expect(isSecretKey('model')).toBe(false);
  });

  it('when a path targets a legacy preferences key, should flag only top-level matches', () => {
    // given: legacy keys at the root and dotted/bracketed paths under them, plus near misses
    // when: isLegacyConfigKey is called
    // then: only the legacy top-level keys match
    for (const path of [
      'language',
      'model',
      'economyMode',
      'swarmMode',
      'language.foo',
      'model[0]',
      'economyMode.deep.path'
    ]) {
      expect(isLegacyConfigKey(path)).toBe(true);
    }
    for (const path of ['version', '', 'providers.language', 'preferences.model', 'languageX']) {
      expect(isLegacyConfigKey(path)).toBe(false);
    }
  });

  it('when a path targets the providers section, should match only providers and its children', () => {
    // given: providers paths and near misses
    // when: isProviderConfigPath is called
    // then: only exact providers or dotted children match
    expect(isProviderConfigPath('providers')).toBe(true);
    expect(isProviderConfigPath('providers.anthropic')).toBe(true);
    expect(isProviderConfigPath('providers.a.b')).toBe(true);
    for (const path of ['provider', 'providersX', 'x.providers', '']) {
      expect(isProviderConfigPath(path)).toBe(false);
    }
  });

  it('when a path is a provider baseUrl leaf, should match only a single provider segment', () => {
    // given: provider baseUrl paths and malformed variants
    // when: isProviderBaseUrlPath is called
    // then: exactly providers.<id>.baseUrl matches
    expect(isProviderBaseUrlPath('providers.anthropic.baseUrl')).toBe(true);
    for (const path of [
      'providers.baseUrl',
      'providers.a.b.baseUrl',
      'providers..baseUrl',
      'providers.a.baseUrl.x',
      ''
    ]) {
      expect(isProviderBaseUrlPath(path)).toBe(false);
    }
  });

  it('when a path targets the proxy section, should match only proxy and its children', () => {
    // given: proxy paths and near misses
    // when: isProxyConfigPath is called
    // then: only exact proxy or proxy.* matches
    expect(isProxyConfigPath('proxy')).toBe(true);
    expect(isProxyConfigPath('proxy.httpProxy')).toBe(true);
    for (const path of ['proxies', 'myproxy', 'x.proxy', '']) {
      expect(isProxyConfigPath(path)).toBe(false);
    }
  });

  it('when proxy candidate values are read, should extract httpProxy only from the proxy shapes', () => {
    // given: direct proxy.httpProxy, a proxy record, and non-record or unrelated inputs
    // when: getProxyUrlCandidate is called
    // then: the direct and record shapes return candidates and the rest return undefined
    expect(getProxyUrlCandidate('proxy.httpProxy', 'http://p')).toBe('http://p');
    expect(getProxyUrlCandidate('proxy', { httpProxy: 'http://p' })).toBe('http://p');
    expect(getProxyUrlCandidate('proxy', {})).toBeUndefined();
    expect(getProxyUrlCandidate('proxy', 'http://p')).toBeUndefined();
    expect(getProxyUrlCandidate('proxy', ['http://p'])).toBeUndefined();
    expect(getProxyUrlCandidate('proxy', null)).toBeUndefined();
    expect(getProxyUrlCandidate('other', 'http://p')).toBeUndefined();
  });
});

describe('behavior — proxy and provider URL validation', () => {
  it('when a proxy URL is a bare http or https origin, should accept it', () => {
    // given: http and https proxy URLs without path, query, fragment, or credentials
    // when: isValidProxyUrl is called
    // then: every URL is accepted
    for (const url of [
      'http://proxy.local:8080',
      'https://proxy.local',
      'http://127.0.0.1:3128/'
    ]) {
      expect(isValidProxyUrl(url)).toBe(true);
    }
  });

  it('when a proxy URL has a path, credentials, query, fragment, or bad scheme, should reject it', () => {
    // given: malformed proxy URLs and invalid strings
    // when: isValidProxyUrl is called
    // then: every one is rejected
    for (const url of [
      'not-a-url',
      'ftp://proxy.local',
      'http://proxy.local/v1',
      'http://user:pass@proxy.local',
      'http://user@proxy.local',
      'http://proxy.local/?x=1',
      'http://proxy.local/#frag'
    ]) {
      expect(isValidProxyUrl(url)).toBe(false);
    }
  });

  it('when validating a proxy URL, should accept undefined and valid URLs and reject the rest with a readable message', () => {
    // given: undefined, valid proxies, and invalid non-string and malformed values
    // when: validateProxyUrl is called
    // then: undefined and valid values pass while invalid values throw the proxy error
    expect(() => validateProxyUrl(undefined)).not.toThrow();
    expect(() => validateProxyUrl('http://proxy.local:8080')).not.toThrow();
    expect(() => validateProxyUrl('https://proxy.local')).not.toThrow();
    for (const bad of [123, null, {}, '', 'ftp://proxy.local', 'http://u:p@proxy.local']) {
      expect(() => validateProxyUrl(bad)).toThrow(PROXY_URL_ERROR);
    }
  });

  it('when validating a proxy config, should reject only an invalid httpProxy value', () => {
    // given: partial configs with no proxy, empty proxy, valid proxy, and invalid proxies
    // when: validateProxyConfig is called
    // then: only configs carrying an invalid httpProxy throw
    expect(() => validateProxyConfig({})).not.toThrow();
    expect(() => validateProxyConfig({ proxy: {} })).not.toThrow();
    expect(() =>
      validateProxyConfig({ proxy: { httpProxy: 'https://proxy.local' } })
    ).not.toThrow();
    expect(() => validateProxyConfig({ proxy: { httpProxy: 'socks://proxy.local' } })).toThrow(
      PROXY_URL_ERROR
    );
    expect(() =>
      validateProxyConfig({ proxy: { httpProxy: 'http://user:pass@proxy.local' } })
    ).toThrow(PROXY_URL_ERROR);
  });

  it('when validating a provider base URL, should accept undefined and clean https URLs', () => {
    // given: undefined, a bare https origin, and a path-bearing https URL
    // when: validateProviderBaseUrl is called
    // then: none throws
    expect(() => validateProviderBaseUrl(undefined)).not.toThrow();
    expect(() => validateProviderBaseUrl('https://api.example.com')).not.toThrow();
    expect(() => validateProviderBaseUrl('https://api.example.com/v1')).not.toThrow();
  });

  it('when a provider base URL is non-string, non-https, credentialed, queried, or fragmented, should throw', () => {
    // given: invalid provider base URL values
    // when: validateProviderBaseUrl is called
    // then: every value throws the provider URL error
    for (const bad of [
      42,
      null,
      {},
      true,
      'not a url',
      'http://api.example.com',
      'https://user:pass@api.example.com',
      'https://user@api.example.com',
      'https://:pass@api.example.com',
      'https://api.example.com/v1?key=1',
      'https://api.example.com/v1#frag'
    ]) {
      expect(() => validateProviderBaseUrl(bad)).toThrow(PROVIDER_URL_ERROR);
    }
  });

  it('when validating provider maps, should allow undefined providers and valid maps and throw on invalid entries', () => {
    // given: provider maps that are empty, contain undefined values, are valid, or hold bad baseUrls
    // when: validateProviderConfig and validateModelProviderConfig are called
    // then: only maps with an invalid baseUrl throw
    expect(() => validateProviderConfig({})).not.toThrow();
    expect(() => validateProviderConfig({ providers: {} })).not.toThrow();
    expect(() =>
      validateProviderConfig({ providers: { a: undefined, ok: { baseUrl: 'https://a.example' } } })
    ).not.toThrow();
    expect(() =>
      validateProviderConfig({ providers: { bad: { baseUrl: 'http://a.example' } } })
    ).toThrow(PROVIDER_URL_ERROR);
    expect(() => validateModelProviderConfig({})).not.toThrow();
    expect(() =>
      validateModelProviderConfig({
        bad: { baseUrl: 123 }
      } as unknown as Parameters<typeof validateModelProviderConfig>[0])
    ).toThrow(PROVIDER_URL_ERROR);
  });
});

describe('behavior — sensitive value detection and redaction', () => {
  it('when values are primitives or clean objects, should not flag them as containing secrets', () => {
    // given: primitives, null, undefined, empty arrays, and clean nested objects
    // when: containsSensitiveConfigValue is called
    // then: none is flagged
    for (const value of [
      'text',
      42,
      true,
      null,
      undefined,
      [],
      { model: 'sonnet', nested: { baseUrl: 'https://x.example' }, list: [1, 2] }
    ]) {
      expect(containsSensitiveConfigValue(value)).toBe(false);
    }
  });

  it('when a secret key or nested secret appears anywhere, should flag the value', () => {
    // given: objects and arrays containing sensitive keys at top level or nested
    // when: containsSensitiveConfigValue is called
    // then: each is flagged
    expect(containsSensitiveConfigValue({ apiKey: 'x' })).toBe(true);
    expect(containsSensitiveConfigValue({ GitHubToken: { env: 'GH' } })).toBe(true);
    expect(containsSensitiveConfigValue({ nested: { password: 'p' } })).toBe(true);
    expect(containsSensitiveConfigValue([{ token: 't' }])).toBe(true);
    expect(containsSensitiveConfigValue(['ok', [{ client_secret: 's' }]])).toBe(true);
  });

  it('when redacting arrays and primitives, should preserve non-sensitive values and redact secret keys', () => {
    // given: a mixed array and primitive values
    // when: redactConfigSecrets is called
    // then: primitives pass through and secret object keys become stars
    expect(redactConfigSecrets('hello')).toBe('hello');
    expect(redactConfigSecrets(5)).toBe(5);
    expect(redactConfigSecrets(true)).toBe(true);
    expect(redactConfigSecrets(null)).toBe(null);
    expect(redactConfigSecrets([])).toEqual([]);
    expect(redactConfigSecrets(['x', { apiKey: 'secret', label: 'ok' }])).toEqual([
      'x',
      { apiKey: '***', label: 'ok' }
    ]);
  });

  it('when redacting objects, should replace secret keys wholesale and recurse into clean nested entries', () => {
    // given: an object with secret keys holding objects and nested clean structures
    // when: redactConfigSecrets is called
    // then: secret keys are replaced with stars and nested clean values are redacted recursively
    expect(
      redactConfigSecrets({
        apiKey: 'raw',
        credentials: { inner: 'everything' },
        nested: { token: 't', kept: 'v', list: [{ password: 'p' }] },
        model: 'sonnet'
      })
    ).toEqual({
      apiKey: '***',
      credentials: '***',
      nested: { token: '***', kept: 'v', list: [{ password: '***' }] },
      model: 'sonnet'
    });
    expect(redactConfigSecrets({})).toEqual({});
  });

  it('when redacting provider base URLs, should strip credentials, query, and fragment for display', () => {
    // given: provider baseUrl values with embedded secrets and one invalid URL
    // when: redactConfigSecrets is called
    // then: the URLs are sanitized while api keys are starred
    expect(
      redactConfigSecrets({
        providers: {
          anthropic: {
            baseUrl: 'https://user:pass@api.example.com:8443/v1?apiKey=secret#frag',
            apiKey: 'raw'
          },
          other: { baseUrl: 'https://api.example.com' },
          broken: { baseUrl: 'not a url' }
        }
      })
    ).toEqual({
      providers: {
        anthropic: { baseUrl: 'https://api.example.com:8443/v1', apiKey: '***' },
        other: { baseUrl: 'https://api.example.com/' },
        broken: { baseUrl: '[invalid-url-redacted]' }
      }
    });
  });

  it('when a scalar is passed with a provider baseUrl path, should sanitize it or leave non-strings alone', () => {
    // given: direct scalar values paired with a provider baseUrl path
    // when: redactConfigSecrets is called with that path
    // then: strings are sanitized and invalid or non-string values follow their branches
    expect(
      redactConfigSecrets(
        'https://user:pass@api.example.com/v1?x=1#h',
        'providers.anthropic.baseUrl'
      )
    ).toBe('https://api.example.com/v1');
    expect(redactConfigSecrets('not-a-url', 'providers.anthropic.baseUrl')).toBe(
      '[invalid-url-redacted]'
    );
    expect(redactConfigSecrets(123, 'providers.anthropic.baseUrl')).toBe(123);
    expect(redactConfigSecrets('https://api.example.com', 'providers.anthropic.apiKey')).toBe(
      'https://api.example.com'
    );
  });
});
