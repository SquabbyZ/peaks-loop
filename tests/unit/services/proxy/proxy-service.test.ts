// tests/unit/services/proxy/proxy-service.test.ts
//
// Pure planner coverage for the proxy connectivity test: URL validation for
// proxy and target, credentials refusal, shell quoting of the curl preview and
// default argument handling.
//
// Dimensions covered: behavior, render, a11y.
// Dimensions omitted:
//   - integration: the planner performs no filesystem, process or network IO.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { planProxyTest } from '../../../../src/services/proxy/proxy-service.js';

declareDimensions(
  'tests/unit/services/proxy/proxy-service.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'the planner is pure and performs no filesystem or network IO' }]
);

describe('(behavior) proxy test planning', () => {
  it('when only a proxy is supplied, should default target and dryRun', () => {
    // given: a valid http proxy with no target argument
    // when: planProxyTest is called
    // then: the Google target and dryRun true are filled in
    const result = planProxyTest('http://proxy.local:8080');

    expect(result).toEqual({
      proxy: 'http://proxy.local:8080',
      target: 'https://www.google.com',
      dryRun: true,
      commandPreview: "curl -x 'http://proxy.local:8080' -I 'https://www.google.com'"
    });
  });

  it('when explicit target and dryRun false are supplied, should preserve both', () => {
    // given: an https proxy, an http target and dryRun false
    // when: planProxyTest is called
    // then: the returned envelope echoes the inputs
    const result = planProxyTest(
      'https://proxy.example:443',
      'http://target.example/health',
      false
    );
    expect(result).toEqual({
      proxy: 'https://proxy.example:443',
      target: 'http://target.example/health',
      dryRun: false,
      commandPreview: "curl -x 'https://proxy.example:443' -I 'http://target.example/health'"
    });
  });

  it('when a url contains an apostrophe, should escape it in the shell preview', () => {
    // given: a proxy url whose path carries a single quote
    // when: planProxyTest builds the curl preview
    // then: the quote is closed, escaped and reopened for the shell
    const result = planProxyTest("http://proxy.test/it's");
    expect(result.commandPreview).toBe(
      "curl -x 'http://proxy.test/it'\\''s' -I 'https://www.google.com'"
    );
  });
});

describe('(behavior) url validation refusals', () => {
  it('when a url lacks an http or https scheme, should reject it with the label', () => {
    // given: proxy values with non-http or scheme-less prefixes
    // when: planProxyTest validates the proxy
    // then: every one throws naming the proxy field and accepted prefixes
    for (const bad of ['ftp://proxy.test', 'proxy.test:8080', 'HTTP://proxy.test']) {
      expect(() => planProxyTest(bad)).toThrow(
        new Error('Proxy URL must start with http:// or https://')
      );
    }
    expect(() => planProxyTest('http://proxy.test', 'ws://target.test')).toThrow(
      new Error('Target URL must start with http:// or https://')
    );
  });

  it('when a url passes the prefix check but fails URL parsing, should report invalid url', () => {
    // given: scheme prefixes that the URL constructor cannot parse
    // when: planProxyTest validates proxy and target
    // then: each throws the matching valid-URL message
    expect(() => planProxyTest('http://')).toThrow(new Error('Proxy URL must be a valid URL'));
    expect(() => planProxyTest('https://')).toThrow(new Error('Proxy URL must be a valid URL'));
    expect(() => planProxyTest('http://proxy.test', 'http://')).toThrow(
      new Error('Target URL must be a valid URL')
    );
  });

  it('when a url embeds credentials, should reject it before planning', () => {
    // given: proxy and target urls with username, password-only and both
    // when: planProxyTest validates each
    // then: every credential-bearing url throws the credentials refusal
    expect(() => planProxyTest('http://user@proxy.test')).toThrow(
      new Error('Proxy URL must not include credentials')
    );
    expect(() => planProxyTest('http://:secret@proxy.test')).toThrow(
      new Error('Proxy URL must not include credentials')
    );
    expect(() => planProxyTest('https://user:secret@proxy.test')).toThrow(
      new Error('Proxy URL must not include credentials')
    );
    expect(() => planProxyTest('http://proxy.test', 'https://user:pass@target.test')).toThrow(
      new Error('Target URL must not include credentials')
    );
  });
});

describe('(render) curl command preview', () => {
  it('when a plan is rendered, should emit a single-quoted curl -I command', () => {
    // given: a proxy and target without special characters
    // when: the preview is rendered
    // then: it starts with curl -x and ends with the quoted target
    const { commandPreview } = planProxyTest('http://p.test', 'https://t.test');
    expect(commandPreview.startsWith('curl -x ')).toBe(true);
    expect(commandPreview.endsWith("-I 'https://t.test'")).toBe(true);
  });
});

describe('(a11y) validation error messages', () => {
  it('when validation fails, should name the offending field in plain text', () => {
    // given: an invalid target url
    // when: planProxyTest throws
    // then: the message names Target and the expected scheme prefix
    try {
      planProxyTest('http://proxy.test', 'not-a-url');
      expect.unreachable('expected planProxyTest to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(message).toContain('Target URL');
      expect(message).toContain('http:// or https://');
    }
  });
});
