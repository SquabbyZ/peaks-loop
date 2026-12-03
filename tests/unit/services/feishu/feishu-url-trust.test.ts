// tests/unit/services/feishu/feishu-url-trust.test.ts
//
// The URL trust boundary for the optional Feishu capability. Every refusal is
// exercised so the allowlist cannot pass by accepting everything, including
// percent-encoded and bare Spark app paths.
//
// Dimensions: render is omitted because the validation result is a small
// discriminated value, not a rendered output.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { validateFeishuUrl } from '../../../../src/services/feishu/feishu-url-trust.js';

declareDimensions(
  'tests/unit/services/feishu/feishu-url-trust.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the validator returns a discriminated value, not an output surface' },
    { dim: 'integration', reason: 'pure string and URL parsing; no fs, process, network or clock' }
  ]
);

function rejectionCode(input: string): string {
  const result = validateFeishuUrl(input);
  if (result.ok) throw new Error(`expected a rejection for ${input}`);
  return result.code;
}

describe('Scenario: (behavior) — accepted Feishu document URLs', () => {
  it('when the URL is a docx link on feishu.cn, should accept it', () => {
    // given: a normal cloud-document URL
    // when: it is validated
    // then: it is accepted and parsed
    const result = validateFeishuUrl('https://acme.feishu.cn/docx/AbCdEf');
    expect(result.ok).toBe(true);
  });

  it('when the URL is a wiki link on larksuite.com, should accept it', () => {
    // given: the international tenant suffix
    // when: it is validated
    // then: the subdomain is inside the allowlist
    const result = validateFeishuUrl('https://team.larksuite.com/wiki/AbCdEf');
    expect(result.ok).toBe(true);
  });

  it('when the URL uses larksuite.com.cn, should accept it', () => {
    // given: the China-region Lark suffix
    // when: it is validated
    // then: it is accepted
    expect(validateFeishuUrl('https://team.larksuite.com.cn/docx/x').ok).toBe(true);
  });

  it('when the host is uppercase or has a trailing dot, should normalize and accept it', () => {
    // given: a URL whose host spelling is not canonical
    // when: it is validated
    // then: case and the trailing dot do not defeat the allowlist
    expect(validateFeishuUrl('https://ACME.FEISHU.CN./docx/x').ok).toBe(true);
  });
});

describe('Scenario: (a11y) — refusals name the reason', () => {
  it('when the scheme is http, should refuse with a not-https code', () => {
    // given: a plain-http document URL
    // when: it is validated
    // then: the refusal names the scheme
    expect(rejectionCode('http://acme.feishu.cn/docx/x')).toBe('FEISHU_URL_NOT_HTTPS');
  });

  it('when the scheme is file or data, should refuse with a not-https code', () => {
    // given: local-file and inline-data schemes
    // when: both are validated
    // then: neither reaches the allowlist
    expect(rejectionCode('file:///etc/passwd')).toBe('FEISHU_URL_NOT_HTTPS');
    expect(rejectionCode('data:text/html,hello')).toBe('FEISHU_URL_NOT_HTTPS');
  });

  it('when the path starts with /page/, should refuse as a Spark app link', () => {
    // given: a Spark application URL on a trusted tenant
    // when: it is validated
    // then: the refusal names the /page/ path
    expect(rejectionCode('https://acme.feishu.cn/page/abc')).toBe('FEISHU_URL_PAGE_NOT_DOCUMENT');
  });

  it('when the /page/ segment is percent-encoded, should still refuse it', () => {
    // given: the same Spark path with the p percent-encoded
    // when: it is validated
    // then: decoding happens before the segment check
    expect(rejectionCode('https://acme.feishu.cn/%70age/abc')).toBe('FEISHU_URL_PAGE_NOT_DOCUMENT');
  });

  it('when the path is a bare /page, should refuse it at the segment boundary', () => {
    // given: the Spark path without a trailing slash
    // when: it is validated
    // then: the segment boundary still matches
    expect(rejectionCode('https://acme.feishu.cn/page')).toBe('FEISHU_URL_PAGE_NOT_DOCUMENT');
  });

  it('when the host is an IPv6 loopback, should refuse it as an IP host', () => {
    // given: a bracketed IPv6 literal
    // when: it is validated
    // then: the brackets do not hide the loopback address
    expect(rejectionCode('https://[::1]/docx/x')).toBe('FEISHU_URL_IP_HOST');
  });

  it('when the host is a raw IP, should refuse it', () => {
    // given: an IPv4 literal
    // when: it is validated
    // then: the refusal names the IP host
    expect(rejectionCode('https://127.0.0.1/docx/x')).toBe('FEISHU_URL_IP_HOST');
  });

  it('when the host is localhost, should refuse it', () => {
    // given: a localhost name
    // when: it is validated
    // then: the refusal names localhost
    expect(rejectionCode('https://localhost/docx/x')).toBe('FEISHU_URL_LOCALHOST');
  });

  it('when the host only looks like feishu.cn, should refuse an untrusted host', () => {
    // given: a suffix trick that lacks the separating dot
    // when: it is validated
    // then: it is outside the allowlist
    expect(rejectionCode('https://evilfeishu.cn/docx/x')).toBe('FEISHU_URL_UNTRUSTED_HOST');
  });

  it('when the URL embeds credentials, should refuse it', () => {
    // given: a trusted host with userinfo
    // when: it is validated
    // then: embedded credentials are refused before use
    expect(rejectionCode('https://user:secret@acme.feishu.cn/docx/x')).toBe('FEISHU_URL_INVALID');
  });

  it('when the value is not a URL, should refuse it', () => {
    // given: prose rather than a URL
    // when: it is validated
    // then: the refusal is an invalid-URL code
    expect(rejectionCode('not a url')).toBe('FEISHU_URL_INVALID');
  });
});
