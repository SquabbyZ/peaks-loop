// tests/unit/services/quality/route-scope.test.ts
//
// Slice A: release scope classification, freeze/validate, and the build-stage
// route fence. Every arm drives the real services over a throwaway project.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { classifyReleaseScope } from '../../../../src/services/quality/quality-scope-classify.js';
import {
  freezeScope,
  loadFrozenScope,
  writeScope
} from '../../../../src/services/quality/quality-scope-io.js';
import {
  QUALITY_SCOPE_REL,
  loadQualityConfig
} from '../../../../src/services/quality/quality-config.js';
import { runRouteCheck } from '../../../../src/services/quality/quality-route-check.js';
import {
  QualityInputError,
  QUALITY_SCHEMA_VERSION,
  type BugTicket,
  type BuildManifest,
  type ManifestRoute,
  type ReleaseScope,
  type RequirementTicket,
  type RouteDecision
} from '../../../../src/services/quality/quality-types.js';

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function route(routeName: string, sourceFile: string): ManifestRoute {
  return { route: routeName, sourceFile, line: 1 };
}

function decision(routeName: string, kind: RouteDecision['decision']): RouteDecision {
  return {
    route: routeName,
    decision: kind,
    basis: kind === 'in-test' ? 'requirement R-1 unaccepted' : 'fixture',
    ticketIds: kind === 'in-test' ? ['R-1'] : [],
    sourceFile: `src/pages${routeName}.tsx`,
    line: 1
  };
}

function baseScope(routeDecisions: RouteDecision[], headCommit = 'head1'): ReleaseScope {
  return {
    schemaVersion: QUALITY_SCHEMA_VERSION,
    releaseId: 'rel-1',
    baseCommit: 'base1',
    headCommit,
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
  };
}

function freezeInto(
  root: string,
  routeDecisions: RouteDecision[],
  headCommit = 'head1'
): ReleaseScope {
  const frozen = freezeScope(
    baseScope(routeDecisions, headCommit),
    'SquabbyZ',
    '2026-12-12T00:00:00.000Z'
  );
  writeScope(root, QUALITY_SCOPE_REL, frozen);
  return frozen;
}

function configWith(root: string, overrides: Record<string, unknown> = {}): void {
  writeJson(join(root, '.peaks/quality/config.json'), {
    buildManifestPath: '.peaks/quality/build-manifest.json',
    baseManifestPath: '.peaks/quality/base-manifest.json',
    requiredChecks: ['routes'],
    freshnessHours: 24,
    ...overrides
  });
  writeJson(join(root, '.peaks/quality/base-manifest.json'), {
    buildId: 'base-1',
    commit: 'base1',
    routes: []
  });
}

function headManifest(root: string, commit: string, routes: ManifestRoute[]): BuildManifest {
  const manifest: BuildManifest = { buildId: 'build-1', commit, routes, apis: [] };
  writeJson(join(root, '.peaks/quality/build-manifest.json'), manifest);
  return manifest;
}

const now = new Date('2026-12-12T01:00:00.000Z');
describe('route classification — fixed rules, no source marker', () => {
  it('when a route is in the base manifest and unchanged, should keep it production', () => {
    // given: one unchanged route
    // when: the classifier runs
    // then: it is production without needing a new ticket
    const result = classifyReleaseScope({
      baseRoutes: [route('/home', 'src/pages/home.tsx')],
      headRoutes: [route('/home', 'src/pages/home.tsx')],
      changedFiles: [],
      requirementTickets: [],
      bugTickets: []
    });
    expect(result.routeDecisions[0]?.decision).toBe('production');
  });

  it('when a new route has no ticket, should block it by default', () => {
    // given: a head-only route
    // when: the classifier runs
    // then: the route is blocked, not guessed into production
    const result = classifyReleaseScope({
      baseRoutes: [],
      headRoutes: [route('/beta/invite', 'src/pages/beta.tsx')],
      changedFiles: ['src/pages/beta.tsx'],
      requirementTickets: [],
      bugTickets: []
    });
    expect(result.routeDecisions[0]?.decision).toBe('blocked');
    expect(result.diff.newRoutes).toEqual(['/beta/invite']);
  });

  it('when the route maps to an unaccepted requirement, should mark it in-test', () => {
    // given: an unaccepted requirement that names the route
    // when: the classifier runs
    // then: the route stays in test
    const requirements: RequirementTicket[] = [
      { id: 'R-1', status: 'unaccepted', routes: ['/beta/invite'], apis: [], updatedAt: null }
    ];
    const result = classifyReleaseScope({
      baseRoutes: [],
      headRoutes: [route('/beta/invite', 'src/pages/beta.tsx')],
      changedFiles: ['src/pages/beta.tsx'],
      requirementTickets: requirements,
      bugTickets: []
    });
    expect(result.routeDecisions[0]?.decision).toBe('in-test');
    expect(result.routeDecisions[0]?.ticketIds).toEqual(['R-1']);
  });

  it('when the route maps to an accepted requirement and an open bug, should prefer in-test', () => {
    // given: one accepting ticket and one blocking ticket for the same route
    // when: the classifier runs
    // then: the blocking ticket wins, so the route is not shipped
    const requirements: RequirementTicket[] = [
      { id: 'R-1', status: 'accepted', routes: ['/pay'], apis: [], updatedAt: null }
    ];
    const bugs: BugTicket[] = [
      { id: 'B-1', status: 'open', routes: ['/pay'], apis: [], updatedAt: null }
    ];
    const result = classifyReleaseScope({
      baseRoutes: [],
      headRoutes: [route('/pay', 'src/pages/pay.tsx')],
      changedFiles: ['src/pages/pay.tsx'],
      requirementTickets: requirements,
      bugTickets: bugs
    });
    expect(result.routeDecisions[0]?.decision).toBe('in-test');
  });

  it('when a changed route has no ticket, should mark it unknown', () => {
    // given: a route present in both manifests whose source changed
    // when: the classifier runs
    // then: the missing basis defaults to unknown (deny)
    const result = classifyReleaseScope({
      baseRoutes: [route('/cart', 'src/pages/cart.tsx')],
      headRoutes: [route('/cart', 'src/pages/cart.tsx')],
      changedFiles: ['src/pages/cart.tsx'],
      requirementTickets: [],
      bugTickets: []
    });
    expect(result.routeDecisions[0]?.decision).toBe('unknown');
    expect(result.diff.changedRoutes).toEqual(['/cart']);
  });
});

describe('scope freeze and validation', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-scope-');

  it('when a scope is not confirmed, should refuse it', () => {
    // given: a scope with no confirmedBy/frozenBy
    // when: the frozen loader reads it
    // then: it is unconfirmed, never treated as frozen
    const root = ws().path;
    writeJson(join(root, QUALITY_SCOPE_REL), baseScope([decision('/home', 'production')]));
    configWith(root);
    const error = (() => {
      try {
        loadFrozenScope(root, loadQualityConfig(root));
        return null;
      } catch (caught) {
        return caught as QualityInputError;
      }
    })();
    expect(error?.code).toBe('QUALITY_SCOPE_UNCONFIRMED');
  });

  it('when a frozen scope is edited, should reject the hash mismatch', () => {
    // given: a frozen scope whose decision was changed after freezing
    // when: the loader recomputes the hash
    // then: the mismatch is refused
    const root = ws().path;
    const frozen = freezeInto(root, [decision('/home', 'production')]);
    writeJson(join(root, QUALITY_SCOPE_REL), {
      ...frozen,
      routeDecisions: [decision('/home', 'in-test')]
    });
    configWith(root);
    const error = (() => {
      try {
        loadFrozenScope(root, loadQualityConfig(root));
        return null;
      } catch (caught) {
        return caught as QualityInputError;
      }
    })();
    expect(error?.code).toBe('QUALITY_SCOPE_HASH_MISMATCH');
  });

  it('when the scope has no route decisions, should refuse the empty scope', () => {
    // given: a frozen scope whose routeDecisions array is empty
    // when: the loader reads it
    // then: 0 routes is not a clean release
    const root = ws().path;
    writeJson(join(root, QUALITY_SCOPE_REL), {
      ...freezeScope(
        baseScope([decision('/home', 'production')]),
        'SquabbyZ',
        '2026-12-12T00:00:00.000Z'
      ),
      routeDecisions: []
    });
    configWith(root);
    const error = (() => {
      try {
        loadFrozenScope(root, loadQualityConfig(root));
        return null;
      } catch (caught) {
        return caught as QualityInputError;
      }
    })();
    expect(error?.code).toBe('QUALITY_SCOPE_EMPTY');
  });

  it('when routes are not a required check, should accept an empty route scope', () => {
    // given: a CLI project whose only required check is cli
    // when: a frozen scope with no route decisions loads
    // then: the scope is accepted instead of refusing QUALITY_SCOPE_EMPTY
    const root = ws().path;
    const frozen = freezeScope(baseScope([]), 'SquabbyZ', '2026-12-12T00:00:00.000Z');
    writeJson(join(root, QUALITY_SCOPE_REL), frozen);
    configWith(root, { requiredChecks: ['cli'] });
    const loaded = loadFrozenScope(root, loadQualityConfig(root));
    expect(loaded.routeDecisions).toEqual([]);
    expect(loaded.scopeHash).toBe(frozen.scopeHash);
  });
});

describe('build-stage route fence', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-fence-');

  it('when every route is production and the build matches, should pass', async () => {
    // given: a frozen production scope and a matching build manifest
    // when: the build-stage check runs
    // then: it passes and records both hashes
    const root = ws().path;
    configWith(root);
    const frozen = freezeInto(root, [decision('/home', 'production')]);
    headManifest(root, 'head1', [route('/home', 'src/pages/home.tsx')]);
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    expect(report.scopeHash).toBe(frozen.scopeHash);
    expect(report.allowlistHash).toMatch(/^[0-9a-f]{64}$/);
    expect(report.scorecard?.total).toBe(100);
    expect(report.scorecard?.dimensions).toHaveLength(4);
    for (const dimension of report.scorecard?.dimensions ?? []) {
      expect(dimension.dimension.length).toBeGreaterThan(0);
      expect(dimension.evidence.length).toBeGreaterThan(0);
      expect(dimension.weight).toBeGreaterThan(0);
    }
    expect(report.controlLoop.feedbackSource.length).toBeGreaterThan(0);
    expect(report.controlLoop.controllability.length).toBeGreaterThan(0);
  });

  it('when a blocked new route enters the build, should fail with the no-ticket rule', async () => {
    // given: a scope that blocks /beta/invite and a build that contains it
    // when: the build-stage check runs
    // then: it fails, naming the route, source file and rule
    const root = ws().path;
    configWith(root);
    freezeInto(root, [decision('/home', 'production'), decision('/beta/invite', 'blocked')]);
    headManifest(root, 'head1', [
      route('/home', 'src/pages/home.tsx'),
      route('/beta/invite', 'src/pages/beta.tsx')
    ]);
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('fail');
    const finding = report.findings?.[0];
    expect(finding?.ruleId).toBe('QUALITY_ROUTE_NO_TICKET_BASIS');
    expect(finding?.route).toBe('/beta/invite');
    expect(finding?.sourceFile).toBe('src/pages/beta.tsx');
    expect(finding?.plainLanguage.what.length).toBeGreaterThan(0);
    expect(finding?.plainLanguage.why.length).toBeGreaterThan(0);
    expect(finding?.plainLanguage.how.length).toBeGreaterThan(0);
    expect(report.scorecard?.total).toBeLessThan(100);
  });

  it('when an in-test route enters the build, should fail with the in-test rule', async () => {
    // given: an in-test route in the build
    // when: the build-stage check runs
    // then: the finding names the ticket and the rule
    const root = ws().path;
    configWith(root);
    freezeInto(root, [decision('/beta/invite', 'in-test')]);
    headManifest(root, 'head1', [route('/beta/invite', 'src/pages/beta.tsx')]);
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_ROUTE_IN_TEST');
    expect(report.findings?.[0]?.ticketId).toBe('R-1');
  });

  it('when the build commit differs from the frozen head, should not run', async () => {
    // given: a build manifest from another commit
    // when: the build-stage check runs
    // then: it is not-run, never a clean pass
    const root = ws().path;
    configWith(root);
    freezeInto(root, [decision('/home', 'production')]);
    headManifest(root, 'other-commit', [route('/home', 'src/pages/home.tsx')]);
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_BUILD_STALE');
    expect(report.findings).toBeNull();
  });

  it('when the build has a route outside the scope, should fail as an extra route', async () => {
    // given: a build route the scope never saw
    // when: the build-stage check runs
    // then: the default is deny
    const root = ws().path;
    configWith(root);
    freezeInto(root, [decision('/home', 'production')]);
    headManifest(root, 'head1', [
      route('/home', 'src/pages/home.tsx'),
      route('/surprise', 'src/pages/surprise.tsx')
    ]);
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_ROUTE_EXTRA');
  });

  it('when a production route is missing from the build, should warn only', async () => {
    // given: a production route the build no longer carries
    // when: the build-stage check runs
    // then: the route is a warning, not a blocker
    const root = ws().path;
    configWith(root);
    freezeInto(root, [decision('/home', 'production'), decision('/old', 'production')]);
    headManifest(root, 'head1', [route('/home', 'src/pages/home.tsx')]);
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('pass');
    expect(report.warnings.some((warning) => warning.includes('/old'))).toBe(true);
  });

  it('when the configured base manifest moved, should not run', async () => {
    // given: a frozen scope whose base commit is base1 and a base manifest at base2
    // when: the build-stage check runs
    // then: the moved baseline is not-run, never a clean pass
    const root = ws().path;
    configWith(root, { baseManifestPath: '.peaks/quality/base-manifest.json' });
    freezeInto(root, [decision('/home', 'production')]);
    headManifest(root, 'head1', [route('/home', 'src/pages/home.tsx')]);
    writeJson(join(root, '.peaks/quality/base-manifest.json'), {
      buildId: 'base',
      commit: 'base2',
      routes: [route('/home', 'src/pages/home.tsx')]
    });
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_BUILD_BASE_DRIFT');
  });

  it('when the config omits the base manifest, should not run', async () => {
    // given: a build-stage config with no baseManifestPath
    // when: the build-stage check runs
    // then: the missing baseline is not-run, never a clean pass
    const root = ws().path;
    configWith(root, { baseManifestPath: null });
    freezeInto(root, [decision('/home', 'production')]);
    headManifest(root, 'head1', [route('/home', 'src/pages/home.tsx')]);
    const report = await runRouteCheck({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: 'rel-1',
      stage: 'build',
      now
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_SCOPE_BASE_MISSING');
  });
});
