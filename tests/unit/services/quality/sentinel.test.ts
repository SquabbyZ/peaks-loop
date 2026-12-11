// tests/unit/services/quality/sentinel.test.ts
//
// Slice A: the pre-release sentinel. The fetch implementation is injected so
// every arm is deterministic and no test touches the network.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { runSentinel } from '../../../../src/services/quality/quality-sentinel.js';
import { runRouteCheck } from '../../../../src/services/quality/quality-route-check.js';
import { freezeScope, writeScope } from '../../../../src/services/quality/quality-scope-io.js';
import {
  QUALITY_SCOPE_REL,
  loadQualityConfig
} from '../../../../src/services/quality/quality-config.js';
import {
  QualityInputError,
  QUALITY_SCHEMA_VERSION,
  type ReleaseScope,
  type RouteDecision
} from '../../../../src/services/quality/quality-types.js';

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function decision(route: string, kind: RouteDecision['decision']): RouteDecision {
  return {
    route,
    decision: kind,
    basis: kind === 'production' ? 'unchanged' : 'requirement R-1 unaccepted',
    ticketIds: [],
    sourceFile: `src/pages${route}.tsx`,
    line: 1
  };
}

function scopeWith(routeDecisions: RouteDecision[]): ReleaseScope {
  return freezeScope(
    {
      schemaVersion: QUALITY_SCHEMA_VERSION,
      releaseId: 'rel-1',
      baseCommit: 'base1',
      headCommit: 'head1',
      requirementTickets: [],
      bugTickets: [],
      diff: { newRoutes: [], changedRoutes: [], newApis: [], changedApis: [] },
      routeDecisions,
      sourceProvenance: [],
      confirmedBy: null,
      confirmedAt: null,
      frozenBy: null,
      frozenAt: null,
      scopeHash: null
    },
    'SquabbyZ',
    '2026-12-12T00:00:00.000Z'
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function countingFetch(handler: () => Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: () => number;
} {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return handler();
  }) as typeof fetch;
  return { fetchImpl, calls: () => calls };
}

describe('pre-release sentinel', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-sentinel-');

  it('when the manifest endpoint lists exactly the production routes, should pass', async () => {
    // given: a preview manifest equal to the frozen production set
    // when: the sentinel runs
    // then: no findings and the route list is recorded
    const config = loadQualityConfig(ws().path);
    const result = await runSentinel({
      projectRoot: ws().path,
      config,
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test',
      fetchImpl: (async () => jsonResponse(['/home'])) as typeof fetch
    });
    expect(result.findings).toEqual([]);
    expect(result.routes).toEqual(['/home']);
    expect(result.httpStatus).toBe(200);
  });

  it('when the preview carries an extra blocked route, should fail with the preview-extra rule', async () => {
    // given: a preview manifest with /beta/invite outside the production set
    // when: the sentinel runs
    // then: the finding names the route and the preview rule
    const result = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production'), decision('/beta/invite', 'blocked')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test',
      fetchImpl: (async () => jsonResponse(['/home', '/beta/invite'])) as typeof fetch
    });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.ruleId).toBe('QUALITY_ROUTE_PREVIEW_EXTRA');
    expect(result.findings[0]?.route).toBe('/beta/invite');
  });

  it('when the manifest endpoint 404s, should crawl same-origin links as the fallback', async () => {
    // given: a 404 manifest endpoint and an HTML page with one same-origin and one external link
    // when: the sentinel runs
    // then: only the same-origin route is compared and the DOM evidence is written
    let call = 0;
    const fetchImpl = (async () => {
      call += 1;
      if (call === 1) return new Response('not found', { status: 404 });
      return new Response('<a href="/home">home</a><a href="https://other.example.test/x">x</a>', {
        status: 200,
        headers: { 'content-type': 'text/html' }
      });
    }) as typeof fetch;
    const result = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test/',
      fetchImpl
    });
    expect(result.routes).toEqual(['/home']);
    expect(result.domPath).not.toBeNull();
  });

  it('when the preview requires login, should not run', async () => {
    // given: a manifest endpoint answering 401
    // when: the sentinel runs
    // then: it is a named refusal, never a pass
    const error = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test',
      fetchImpl: (async () => new Response('no', { status: 401 })) as typeof fetch
    }).catch((caught: unknown) => caught as QualityInputError);
    expect(error).toBeInstanceOf(QualityInputError);
    expect((error as QualityInputError).code).toBe('QUALITY_ROUTE_PREVIEW_AUTH');
  });

  it('when the preview never answers, should retry once then not run', async () => {
    // given: a fetch that always rejects
    // when: the sentinel runs
    // then: it tried twice and refused as unreachable
    const counting = countingFetch(async () => {
      throw new Error('connection refused');
    });
    const error = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test',
      fetchImpl: counting.fetchImpl
    }).catch((caught: unknown) => caught as QualityInputError);
    expect((error as QualityInputError).code).toBe('QUALITY_ROUTE_PREVIEW_UNREACHABLE');
    expect(counting.calls()).toBe(2);
  });

  it('when the preview URL carries credentials, should refuse it before fetching', async () => {
    // given: a URL with a username and password
    // when: the sentinel runs
    // then: the URL is refused and no request is made
    const counting = countingFetch(async () => jsonResponse(['/home']));
    const error = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://user:pass@preview.example.test',
      fetchImpl: counting.fetchImpl
    }).catch((caught: unknown) => caught as QualityInputError);
    expect((error as QualityInputError).code).toBe('QUALITY_ROUTE_PREVIEW_URL_UNSAFE');
    expect(counting.calls()).toBe(0);
  });

  it('when the preview route list is empty, should not run', async () => {
    // given: a manifest endpoint returning an empty array
    // when: the sentinel runs
    // then: an empty crawl is not a clean preview
    const error = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test',
      fetchImpl: (async () => jsonResponse([])) as typeof fetch
    }).catch((caught: unknown) => caught as QualityInputError);
    expect((error as QualityInputError).code).toBe('QUALITY_ROUTE_PREVIEW_EMPTY');
  });

  it('when a production route is missing from the preview, should warn only', async () => {
    // given: a preview that omits one production route
    // when: the sentinel runs
    // then: the route is a warning and the verdict stays pass
    const result = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production'), decision('/old', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test',
      fetchImpl: (async () => jsonResponse(['/home'])) as typeof fetch
    });
    expect(result.findings).toEqual([]);
    expect(result.warnings.some((warning) => warning.includes('/old'))).toBe(true);
  });

  it('when the pre-release check runs with a preview, should write evidence and a ledger record', async () => {
    // given: a frozen scope and a preview with an extra route
    // when: the pre-release check runs
    // then: the report is fail and the evidence path is under the runtime tree
    const root = ws().path;
    const scope = scopeWith([decision('/home', 'production')]);
    writeScope(root, QUALITY_SCOPE_REL, scope);
    writeJson(join(root, '.peaks/quality/config.json'), {
      buildManifestPath: '.peaks/quality/build-manifest.json',
      requiredChecks: ['routes']
    });
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'pre-release',
      previewUrl: 'https://preview.example.test',
      now: new Date('2026-12-12T01:00:00.000Z'),
      fetchImpl: (async () => jsonResponse(['/home', '/beta/invite'])) as typeof fetch
    });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_ROUTE_PREVIEW_EXTRA');
    expect(report.evidencePath).toContain('routes-rel-1-pre-release-');
  });

  it('when the URL carries a query credential, should refuse before fetching', async () => {
    // given: a preview URL ending in ?token=super-secret-token
    // when: the sentinel runs
    // then: it refuses before any request and never echoes the token
    const counting = countingFetch(async () => jsonResponse(['/home']));
    const error = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test/?token=super-secret-token',
      fetchImpl: counting.fetchImpl
    }).catch((caught: unknown) => caught as QualityInputError);
    expect((error as QualityInputError).code).toBe('QUALITY_ROUTE_PREVIEW_URL_UNSAFE');
    expect(counting.calls()).toBe(0);
    expect((error as Error).message).not.toContain('super-secret-token');
  });

  it('when the URL has a benign query, should record only origin and path', async () => {
    // given: a preview URL with a non-secret query parameter
    // when: the sentinel records the URL
    // then: the evidence keeps origin and path only
    const result = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test/?v=1',
      fetchImpl: (async () => jsonResponse(['/home'])) as typeof fetch
    });
    expect(result.previewUrl).toBe('https://preview.example.test/');
  });

  it('when the crawl page contains PII, should write a redacted snapshot', async () => {
    // given: a 404 manifest endpoint and an HTML page with a name, e-mail and phone
    // when: the sentinel crawls
    // then: the evidence file is a redacted snapshot, not the raw page
    let call = 0;
    const fetchImpl = (async () => {
      call += 1;
      if (call === 1) return new Response('not found', { status: 404 });
      return new Response('<a href="/home">home</a><p>Alice alice@example.test 13800138000</p>', {
        status: 200,
        headers: { 'content-type': 'text/html' }
      });
    }) as typeof fetch;
    const result = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test/',
      fetchImpl
    });
    expect(result.domPath).not.toBeNull();
    const content = readFileSync(join(ws().path, result.domPath ?? ''), 'utf8');
    expect(content).not.toContain('alice@example.test');
    expect(content).not.toContain('13800138000');
    expect(content).toContain('"redacted": true');
  });

  it('when the fixed manifest answers, should still write a DOM snapshot', async () => {
    // given: a 200 manifest endpoint
    // when: the sentinel records the evidence
    // then: a structural DOM snapshot path is present even without a crawl
    const result = await runSentinel({
      projectRoot: ws().path,
      config: loadQualityConfig(ws().path),
      scope: scopeWith([decision('/home', 'production')]),
      releaseId: 'rel-1',
      url: 'https://preview.example.test',
      fetchImpl: (async () => jsonResponse(['/home'])) as typeof fetch
    });
    expect(result.domPath).not.toBeNull();
    const content = readFileSync(join(ws().path, result.domPath ?? ''), 'utf8');
    expect(content).toContain('"source": "manifest"');
  });
});
