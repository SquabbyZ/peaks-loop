// tests/unit/services/quality/gate-fixtures.ts
//
// Shared fixtures for the gate test files. A helper, not a test file.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { runRouteCheck } from '../../../../src/services/quality/quality-route-check.js';
import { freezeScope, writeScope } from '../../../../src/services/quality/quality-scope-io.js';
import {
  QUALITY_SCOPE_REL,
  loadQualityConfig
} from '../../../../src/services/quality/quality-config.js';
import {
  QUALITY_SCHEMA_VERSION,
  type QualityConfig,
  type ReleaseScope,
  type RouteDecision
} from '../../../../src/services/quality/quality-types.js';

export const NOW = new Date('2026-12-12T01:00:00.000Z');

export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function decision(route: string, kind: RouteDecision['decision']): RouteDecision {
  return {
    route,
    decision: kind,
    basis: kind === 'in-test' ? 'requirement R-1 unaccepted' : 'fixture',
    ticketIds: [],
    sourceFile: `src/pages${route}.tsx`,
    line: 1
  };
}

export function frozenScope(routeDecisions: RouteDecision[]): ReleaseScope {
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

export function prepare(root: string, routeDecisions: RouteDecision[]): QualityConfig {
  writeJson(join(root, '.peaks/quality/config.json'), {
    buildManifestPath: '.peaks/quality/build-manifest.json',
    baseManifestPath: '.peaks/quality/base-manifest.json',
    requiredChecks: ['routes'],
    freshnessHours: 24
  });
  writeScope(root, QUALITY_SCOPE_REL, frozenScope(routeDecisions));
  writeJson(join(root, '.peaks/quality/base-manifest.json'), {
    buildId: 'base-1',
    commit: 'base1',
    routes: []
  });
  writeJson(join(root, '.peaks/quality/build-manifest.json'), {
    buildId: 'build-1',
    commit: 'head1',
    routes: routeDecisions.map((entry) => ({
      route: entry.route,
      sourceFile: entry.sourceFile ?? 'src/pages/x.tsx',
      line: 1
    }))
  });
  return loadQualityConfig(root);
}

export function fetchRoutes(routes: string[]): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(routes), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })) as typeof fetch;
}

export async function runPreRelease(
  root: string,
  config: QualityConfig,
  routes: string[],
  now = NOW
): Promise<void> {
  await runRouteCheck({
    projectRoot: root,
    config,
    releaseId: 'rel-1',
    stage: 'pre-release',
    previewUrl: 'https://preview.example.test',
    now,
    fetchImpl: fetchRoutes(routes)
  });
}

export async function runBuildCheck(root: string, config: QualityConfig, now = NOW): Promise<void> {
  await runRouteCheck({ projectRoot: root, config, releaseId: 'rel-1', stage: 'build', now });
}
