// tests/unit/services/config/proxy-service.test.ts
//
// Proxy-sidecar behavior: URL validation, read/write through the mocked user
// home (never the real home), invalid stored values and malformed sidecars.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render (returns plain strings/booleans, no rendered output).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ home: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import {
  clearHttpProxy,
  getHttpProxy,
  isValidProxyUrl,
  setHttpProxy,
  validateProxyUrl
} from '../../../../src/services/config/proxy-service.js';

declareDimensions(
  'tests/unit/services/config/proxy-service.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns plain strings and booleans, no rendered output' }]
);

let home: string;
let sidecarPath: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'peaks-proxy-'));
  sandbox.home = home;
  mkdirSync(join(home, '.peaks'), { recursive: true });
  sidecarPath = join(home, '.peaks', 'proxy.json');
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

function writeSidecarText(text: string): void {
  writeFileSync(sidecarPath, text, 'utf8');
}

describe('(behavior) proxy URL validation', () => {
  it('when given plain HTTP and HTTPS urls, should accept them', () => {
    // given: valid proxy urls with and without a port or trailing slash
    // when: each is tested for validity
    // then: both are accepted
    expect(isValidProxyUrl('http://proxy.example:8080')).toBe(true);
    expect(isValidProxyUrl('https://proxy.example/')).toBe(true);
  });

  it('when given a url with a bad scheme or extra parts, should reject it', () => {
    // given: urls carrying a non-http scheme, credentials, a path, query or hash
    // when: each is tested for validity
    // then: every one is rejected
    const invalid = [
      'ftp://proxy.example',
      'http://user:pass@proxy.example',
      'http://user@proxy.example',
      'http://proxy.example/path',
      'http://proxy.example/?q=1',
      'http://proxy.example/#frag',
      'not a url',
      ''
    ];
    for (const value of invalid) expect(isValidProxyUrl(value)).toBe(false);
  });

  it('when validateProxyUrl receives absent or valid values, should not throw', () => {
    // given: undefined, null and a valid proxy url
    // when: each is validated
    // then: none throws
    expect(() => validateProxyUrl(undefined)).not.toThrow();
    expect(() => validateProxyUrl(null)).not.toThrow();
    expect(() => validateProxyUrl('http://proxy.example:3128')).not.toThrow();
  });

  it('when validateProxyUrl receives a non-string or invalid string, should throw the message', () => {
    // given: a number and a malformed proxy url
    // when: each is validated
    // then: both throw the stable validation message
    const expected = 'Proxy URL must be an HTTP or HTTPS URL without embedded credentials';
    expect(() => validateProxyUrl(42)).toThrow(expected);
    expect(() => validateProxyUrl('ftp://proxy.example')).toThrow(expected);
  });
});

describe('(integration) proxy sidecar round-trip', () => {
  it('when no sidecar exists, should return null without creating a file', () => {
    // given: an empty mocked home
    // when: the proxy is read
    // then: the answer is null and no sidecar was written
    expect(getHttpProxy()).toBeNull();
    expect(existsSync(sidecarPath)).toBe(false);
  });

  it('when a valid proxy is set, should persist it with the sidecar version', () => {
    // given: a valid proxy url
    // when: it is stored and read back
    // then: the value round-trips and the file records version 2.0.0
    setHttpProxy('http://proxy.example:8080');
    expect(getHttpProxy()).toBe('http://proxy.example:8080');
    const written = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<string, unknown>;
    expect(written).toEqual({ version: '2.0.0', httpProxy: 'http://proxy.example:8080' });
  });

  it('when set to null or cleared, should remove the stored proxy', () => {
    // given: a stored valid proxy
    // when: setHttpProxy(null) runs, then a value is stored and clearHttpProxy runs
    // then: both paths leave a null proxy in the sidecar
    setHttpProxy('http://proxy.example:8080');
    setHttpProxy(null);
    expect(getHttpProxy()).toBeNull();
    setHttpProxy('https://proxy.example');
    clearHttpProxy();
    expect(getHttpProxy()).toBeNull();
    const written = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<string, unknown>;
    expect(written.httpProxy).toBeNull();
  });

  it('when set with an invalid url, should throw and leave the prior value intact', () => {
    // given: a stored valid proxy
    // when: an invalid url is stored
    // then: it throws and the previous url is still returned
    setHttpProxy('http://proxy.example:8080');
    expect(() => setHttpProxy('http://user:pw@proxy.example')).toThrow(
      'Proxy URL must be an HTTP or HTTPS URL without embedded credentials'
    );
    expect(getHttpProxy()).toBe('http://proxy.example:8080');
  });

  it('when the sidecar stores an invalid url or non-string, should read null', () => {
    // given: sidecars carrying a bad url and a numeric value
    // when: the proxy is read from each
    // then: each invalid value becomes null
    writeSidecarText(JSON.stringify({ version: '2.0.0', httpProxy: 'ftp://bad' }));
    expect(getHttpProxy()).toBeNull();
    writeSidecarText(JSON.stringify({ version: '2.0.0', httpProxy: 42 }));
    expect(getHttpProxy()).toBeNull();
  });

  it('when the sidecar is malformed JSON or lacks a version, should fall back safely', () => {
    // given: a malformed sidecar and one with a valid url but no version field
    // when: the proxy is read from each
    // then: the malformed file yields null and the versionless one keeps its url
    writeSidecarText('{not json');
    expect(getHttpProxy()).toBeNull();
    writeSidecarText(JSON.stringify({ httpProxy: 'https://proxy.example' }));
    expect(getHttpProxy()).toBe('https://proxy.example');
  });
});
