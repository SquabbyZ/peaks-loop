// tests/unit/design/open-design-remote.test.ts
//
// The bounded HTTPS reader for the OpenDesign catalog/fetch primitives: only
// the two fixed GitHub hosts over HTTPS, no credentials, at most three
// redirects, text content only, a per-file cap and a timeout. No live network
// runs: every response is an injected fake.
//
// Dimensions covered:
//   - behavior:    URL policy, redirects, status mapping, content-type and caps
//   - integration: the injected fetch seam in place of a real socket
//   - a11y:        every refusal is a stable code with a sentence
//   - render:      omitted — the reader returns a value; the CLI renders it
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  OPEN_DESIGN_FILE_CAP_BYTES,
  REMOTE_CODES,
  isAllowedOpenDesignUrl,
  readRemoteText,
  type FetchLike
} from '../../../src/services/design/open-design/remote.js';

declareDimensions(
  'tests/unit/design/open-design-remote.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the reader returns a result value; the CLI renders the envelope' }]
);

type Reply = { status?: number; body?: string; contentType?: string; location?: string };

/** A fetch seam that answers one scripted route table; unlisted URLs are 404. */
function fakeFetch(routes: Record<string, Reply>, calls: string[] = []): FetchLike {
  return (url) => {
    calls.push(url);
    const reply = routes[url] ?? { status: 404, body: 'not found' };
    const status = reply.status ?? 200;
    return Promise.resolve({
      status,
      headers: {
        get: (name: string) => {
          if (name.toLowerCase() === 'content-type') return reply.contentType ?? 'text/plain';
          if (name.toLowerCase() === 'location') return reply.location ?? null;
          return null;
        }
      },
      text: () => Promise.resolve(reply.body ?? '')
    });
  };
}

const RAW_URL =
  'https://raw.githubusercontent.com/nexu-io/open-design/main/design-systems/demo/manifest.json';
const API_URL = 'https://api.github.com/repos/nexu-io/open-design/contents/design-systems';

describe('Scenario: behavior — the fixed-host URL policy', () => {
  it('when a URL names an allowed host over HTTPS, should accept it', () => {
    // given: the two official hosts
    // when: each URL is checked
    // then: both are allowed
    expect(isAllowedOpenDesignUrl(RAW_URL)).toBe(true);
    expect(isAllowedOpenDesignUrl(API_URL)).toBe(true);
  });

  it('when a URL uses plain HTTP, another host or credentials, should refuse it', () => {
    // given: four URLs that are not the fixed official endpoints
    // when: each URL is checked
    // then: every one is refused
    expect(isAllowedOpenDesignUrl(RAW_URL.replace('https:', 'http:'))).toBe(false);
    expect(isAllowedOpenDesignUrl('https://example.com/github')).toBe(false);
    expect(isAllowedOpenDesignUrl(RAW_URL.replace('https://', 'https://user:pw@'))).toBe(false);
    expect(isAllowedOpenDesignUrl('not a url')).toBe(false);
  });
});

describe('Scenario: integration — the injected fetch seam', () => {
  it('when the response is text, should return the body and its byte count', async () => {
    // given: an injected fetch that answers 200 with text
    // when: the reader runs
    // then: the body and its UTF-8 byte count are returned
    const result = await readRemoteText({
      fetch: fakeFetch({ [RAW_URL]: { body: 'hello' } }),
      url: RAW_URL
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toBe('hello');
      expect(result.bytes).toBe(5);
    }
  });

  it('when a redirect points at another host, should refuse it before following', async () => {
    // given: a redirect to a host outside the fixed allowlist
    // when: the reader runs
    // then: the refusal is the unsafe-URL code and no second request runs
    const calls: string[] = [];
    const result = await readRemoteText({
      fetch: fakeFetch({ [RAW_URL]: { status: 302, location: 'https://example.com/x' } }, calls),
      url: RAW_URL
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.urlUnsafe);
    expect(calls).toEqual([RAW_URL]);
  });

  it('when more than three redirects chain, should refuse the fourth hop', async () => {
    // given: a cycle of same-host redirects
    // when: the reader runs
    // then: it stops at the redirect cap instead of looping
    const hop = (n: number): string =>
      `https://raw.githubusercontent.com/nexu-io/open-design/main/hop-${String(n)}.json`;
    const routes: Record<string, Reply> = {};
    for (let n = 0; n <= 4; n += 1) routes[hop(n)] = { status: 302, location: hop(n + 1) };
    routes[hop(5)] = { body: 'late' };
    const result = await readRemoteText({ fetch: fakeFetch(routes), url: hop(0) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.redirects);
  });

  it('when the timeout elapses, should refuse with the timeout code', async () => {
    // given: an injected fetch that never answers but honours the abort signal
    // when: the reader runs with a one-millisecond timeout
    // then: the refusal is the timeout code
    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const result = await readRemoteText({ fetch: hanging, url: RAW_URL, timeoutMs: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.timeout);
  });
});

describe('Scenario: a11y — refusals are stable and actionable', () => {
  it('when GitHub answers 404, should report the not-found code', async () => {
    // given: a missing raw file
    // when: the reader runs
    // then: the refusal is DESIGN_FETCH_NOT_FOUND
    const result = await readRemoteText({
      fetch: fakeFetch({ [RAW_URL]: { status: 404, body: 'nope' } }),
      url: RAW_URL
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.notFound);
  });

  it('when GitHub rate-limits the request, should report the blocked code', async () => {
    // given: a 403 answer
    // when: the reader runs
    // then: the refusal is DESIGN_FETCH_GITHUB_BLOCKED
    const result = await readRemoteText({
      fetch: fakeFetch({ [RAW_URL]: { status: 403, body: 'rate limited' } }),
      url: RAW_URL
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.rateLimited);
  });

  it('when the content type is binary, should refuse the body', async () => {
    // given: an octet-stream answer
    // when: the reader runs
    // then: the refusal names the content type and no text is returned
    const result = await readRemoteText({
      fetch: fakeFetch({ [RAW_URL]: { body: 'binary', contentType: 'application/octet-stream' } }),
      url: RAW_URL
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.contentType);
  });

  it('when a file is over the per-file cap, should refuse it unread', async () => {
    // given: a body one byte over the file cap
    // when: the reader runs
    // then: the refusal is the too-large code
    const result = await readRemoteText({
      fetch: fakeFetch({ [RAW_URL]: { body: 'x'.repeat(OPEN_DESIGN_FILE_CAP_BYTES + 1) } }),
      url: RAW_URL
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(REMOTE_CODES.tooLarge);
  });
});
