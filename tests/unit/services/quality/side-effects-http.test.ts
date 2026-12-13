// tests/unit/services/quality/side-effects-http.test.ts
//
// MVU 6/11: the HTTP side-effect probe — a real loopback GET/HEAD server, the
// status and nested JSON-path arms, the not-run arms (unreachable, unset env,
// non-JSON body, oversized body) and redaction. A not-run can never pass.
//
// Dimensions covered:
//   - behavior:    status and JSON-path pass/fail, not-run and redaction
//   - integration: a real node:http loopback server through the fetch helper

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { lastPathSegment } from '~/src/services/quality/quality-side-effects-path.js';
import { boundOutput } from '~/src/services/quality/quality-side-effects-redact.js';
import { runSideEffectsCheck } from '~/src/services/quality/quality-side-effects.js';
import type { SideEffectFetcher } from '~/src/services/quality/quality-side-effects-types.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/side-effects-http.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'a11y', reason: 'side-effects-evidence.test.ts asserts user-facing messages' },
    { dim: 'render', reason: 'side-effects-evidence.test.ts asserts the evidence document' }
  ]
);

const NOW = new Date('2026-12-13T13:40:00.000Z');
const ENV = 'PEAKS_SIDE_EFFECT_TEST_URL';
const SECRET = 'sk-live-abcdefghijklmnop';
const ws = withTmpWorkspacePerTest('peaks-side-effects-http-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(sideEffects: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ sideEffects }, null, 2)}\n`);
  return loadQualityConfig(root());
}

function run(sideEffects: unknown, fetcher?: SideEffectFetcher): Promise<QualityCheckReport> {
  return runSideEffectsCheck({
    projectRoot: root(),
    config: config(sideEffects),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(fetcher === undefined ? {} : { fetcher })
  });
}

type Route = (request: IncomingMessage, response: ServerResponse) => void;

const ROUTES: Record<string, Route> = {
  '/order': (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({ order: { status: 'paid', items: [{ id: 'a' }, { id: 'b' }] }, count: 2 })
    );
  },
  '/text': (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('plain text');
  },
  '/large': (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ pad: 'x'.repeat(20000), ok: true }));
  },
  '/secret': (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ apiKey: SECRET, note: 'full body marker' }));
  },
  '/jwt': (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ token: 'eyJhbGciOiJIUzI1NiJ9.secretpayload' }));
  },
  '/jwt-value': (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ data: 'eyJhbGciOiJIUzI1NiJ9.secretpayload' }));
  }
};

async function withServer<T>(work: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = createServer((request, response) => {
    const route = ROUTES[request.url ?? ''] ?? ROUTES['/order'];
    route?.(request, response);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    return await work(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function httpProbe(input: { path: string; method?: 'GET' | 'HEAD'; expect: unknown }): unknown {
  return {
    kind: 'http',
    name: 'order',
    urlEnv: ENV,
    ...(input.method === undefined ? {} : { method: input.method }),
    timeoutMs: 5000,
    expect: input.expect
  };
}

describe('(behavior) the HTTP status expectation is judged', () => {
  it('when the status matches, should pass with the observed status', async () => {
    // given: a loopback endpoint that answers 200
    // when: the probe expects 200
    // then: it passes and records the observed status
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/order`);
      const report = await run({
        probes: [httpProbe({ path: '/order', expect: { status: 200 } })]
      });
      expect(report.status).toBe('pass');
      expect(report.measurements?.sideEffects?.probes[0]?.observed).toBe('HTTP 200');
    });
  });

  it('when the status differs, should fail', async () => {
    // given: a 200 endpoint
    // when: the probe expects 204
    // then: it fails rather than being downgraded
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/order`);
      const report = await run({
        probes: [httpProbe({ path: '/order', expect: { status: 204 } })]
      });
      expect(report.status).toBe('fail');
      expect(report.findings?.[0]?.ruleId).toBe('QUALITY_SIDE_EFFECT_MISMATCH');
    });
  });

  it('when a HEAD probe is configured, should read the status without a body', async () => {
    // given: a HEAD probe against the loopback endpoint
    // when: the check runs
    // then: the status is judged and it passes
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/order`);
      const report = await run({
        probes: [httpProbe({ path: '/order', method: 'HEAD', expect: { status: 200 } })]
      });
      expect(report.status).toBe('pass');
    });
  });
});

describe('(behavior) the nested JSON path is judged', () => {
  it('when the path resolves through objects and arrays, should pass', async () => {
    // given: an array index inside a nested object
    // when: the probe expects the second id
    // then: the resolved value matches
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/order`);
      const report = await run({
        probes: [
          httpProbe({
            path: '/order',
            expect: { jsonPath: { path: '$.order.items[1].id', equals: 'b' } }
          })
        ]
      });
      expect(report.status).toBe('pass');
      expect(report.measurements?.sideEffects?.probes[0]?.observed).toContain('"b"');
    });
  });

  it('when the value differs, should fail', async () => {
    // given: the second id is b
    // when: the probe expects c
    // then: it fails and shows the observed value
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/order`);
      const report = await run({
        probes: [
          httpProbe({
            path: '/order',
            expect: { jsonPath: { path: 'order.items[1].id', equals: 'c' } }
          })
        ]
      });
      expect(report.status).toBe('fail');
      expect(report.measurements?.sideEffects?.probes[0]?.observed).toContain('"b"');
    });
  });
});

describe('(behavior) an unmeasurable HTTP probe is not-run', () => {
  it('when the body is not JSON, should be not-run', async () => {
    // given: a text/plain response and a JSON-path expectation
    // when: the check runs
    // then: it is not-run as unparseable
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/text`);
      const report = await run({
        probes: [httpProbe({ path: '/text', expect: { jsonPath: { path: 'ok', equals: 'true' } } })]
      });
      expect(report.status).toBe('not-run');
      expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
        'QUALITY_SIDE_EFFECT_OUTPUT_UNPARSEABLE'
      );
    });
  });

  it('when the body exceeds the read cap, should be not-run', async () => {
    // given: a body larger than the 8192-byte read cap
    // when: the probe needs a JSON path
    // then: it is not-run rather than truncated into a false value
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/large`);
      const report = await run({
        probes: [
          httpProbe({ path: '/large', expect: { jsonPath: { path: 'ok', equals: 'true' } } })
        ]
      });
      expect(report.status).toBe('not-run');
      expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
        'QUALITY_SIDE_EFFECT_BODY_TOO_LARGE'
      );
    });
  });

  it('when only the status is expected, should still pass on a large body', async () => {
    // given: a large body but a status-only expectation
    // when: the check runs
    // then: the status is judged and the size does not matter
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/large`);
      const report = await run({
        probes: [httpProbe({ path: '/large', expect: { status: 200 } })]
      });
      expect(report.status).toBe('pass');
    });
  });

  it('when the env var is unset, should be not-run', async () => {
    // given: no URL in the environment
    // when: the check runs
    // then: it is not-run and names the missing env var
    withEnv(ENV, undefined);
    const report = await run({ probes: [httpProbe({ path: '/order', expect: { status: 200 } })] });
    expect(report.status).toBe('not-run');
    expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
      'QUALITY_SIDE_EFFECT_ENV_MISSING'
    );
  });

  it('when the env var is not an http URL, should be not-run', async () => {
    // given: a non-URL value
    // when: the check runs
    // then: it is not-run as unsafe
    withEnv(ENV, 'not-a-url');
    const report = await run({ probes: [httpProbe({ path: '/order', expect: { status: 200 } })] });
    expect(report.status).toBe('not-run');
    expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
      'QUALITY_SIDE_EFFECT_URL_UNSAFE'
    );
  });

  it('when nothing listens on the port, should be not-run', async () => {
    // given: a URL on a closed loopback port
    // when: the check runs
    // then: it is not-run as unreachable, never a pass
    withEnv(ENV, 'http://127.0.0.1:1/order');
    const report = await run({ probes: [httpProbe({ path: '/order', expect: { status: 200 } })] });
    expect(report.status).toBe('not-run');
    expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
      'QUALITY_SIDE_EFFECT_UNREACHABLE'
    );
  });
});

describe('(behavior) a secret and a full body never reach the evidence', () => {
  it('when the value is a token, should redact it and store no body', async () => {
    // given: a response carrying a token-shaped value
    // when: the probe mismatches and the evidence is serialised
    // then: the token shape is redacted and the full body is absent
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/secret`);
      const report = await run({
        probes: [
          httpProbe({
            path: '/secret',
            expect: { status: 200, jsonPath: { path: 'apiKey', equals: 'other' } }
          })
        ]
      });
      const serialised = JSON.stringify(report);
      expect(report.status).toBe('fail');
      expect(serialised).not.toContain(SECRET);
      expect(serialised).not.toContain('full body marker');
      expect(serialised).toContain('***');
    });
  });

  it('when the path names a credential, should suppress the value even if it is short', async () => {
    // given: a token-named path holding a JWT
    // when: the probe mismatches and the evidence is serialised
    // then: the value is shown as *** and the token never reaches the evidence
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/jwt`);
      const report = await run({
        probes: [
          httpProbe({ path: '/jwt', expect: { jsonPath: { path: 'token', equals: 'nope' } } })
        ]
      });
      const serialised = JSON.stringify(report);
      expect(report.status).toBe('fail');
      expect(report.measurements?.sideEffects?.probes[0]?.observed).toContain('"***"');
      expect(serialised).not.toContain('secretpayload');
      expect(serialised).not.toContain('eyJhbGci');
    });
  });

  it('when a non-secret path holds a JWT, should redact the token shape', async () => {
    // given: a JWT under an ordinary field name
    // when: the probe mismatches and the evidence is serialised
    // then: the token shape is redacted before storage
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/jwt-value`);
      const report = await run({
        probes: [
          httpProbe({ path: '/jwt-value', expect: { jsonPath: { path: 'data', equals: 'nope' } } })
        ]
      });
      const serialised = JSON.stringify(report);
      expect(report.status).toBe('fail');
      expect(report.measurements?.sideEffects?.probes[0]?.observed).toContain('eyJ***');
      expect(serialised).not.toContain('secretpayload');
      expect(serialised).not.toContain('eyJhbGci');
    });
  });

  it('when the expected value is itself a secret, should suppress it too', async () => {
    // given: a token-named path whose expected value is the secret
    // when: the probe mismatches and the evidence is serialised
    // then: neither the expected value nor the message carries the secret
    await withServer(async (baseUrl) => {
      withEnv(ENV, `${baseUrl}/jwt`);
      const report = await run({
        probes: [
          httpProbe({ path: '/jwt', expect: { jsonPath: { path: 'token', equals: 'hunter2' } } })
        ]
      });
      const serialised = JSON.stringify(report);
      expect(report.status).toBe('fail');
      expect(report.measurements?.sideEffects?.probes[0]?.expected).toContain('"***"');
      expect(serialised).not.toContain('hunter2');
    });
  });
});

describe('(behavior) a URL credential is stripped and token shapes are redacted', () => {
  it('when the URL carries userinfo, should strip it before the request', async () => {
    // given: a URL with a username and password and an injected fetcher
    // when: the probe runs
    // then: the fetcher receives the URL without the credentials and the probe passes
    const seen: string[] = [];
    const fetcher: SideEffectFetcher = async (input) => {
      seen.push(input.url);
      return { status: 200, text: '{}', tooLarge: false };
    };
    withEnv(ENV, 'http://user:pass@example.test/order');
    const report = await run(
      { probes: [httpProbe({ path: '/order', expect: { status: 200 } })] },
      fetcher
    );
    expect(report.status).toBe('pass');
    expect(seen[0]).toBe('http://example.test/order');
  });

  it('when a value is an AWS, GitHub, PEM or long token, should redact it', () => {
    // given: the credential shapes the shared redaction does not cover
    // when: the value is bounded for evidence
    // then: each shape is replaced by a placeholder
    expect(boundOutput(`AKIA${'A'.repeat(16)}`)).toContain('[aws-key]');
    expect(boundOutput(`ghp_${'a'.repeat(24)}`)).toContain('[github-token]');
    expect(boundOutput('a'.repeat(32))).toContain('[token]');
    expect(
      boundOutput('-----BEGIN RSA PRIVATE KEY-----\nsecret\n-----END RSA PRIVATE KEY-----')
    ).toContain('[private-key]');
  });

  it('when a path ends in an index, should still find the credential-named segment', () => {
    // given: indexed paths
    // when: the last named segment is read
    // then: a trailing index is skipped so tokens[0] is recognised
    expect(lastPathSegment('tokens[0]')).toBe('tokens');
    expect(lastPathSegment('order.items[1].id')).toBe('id');
  });
});
