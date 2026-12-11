/**
 * The build-stage route fence and the pre-release route sentinel.
 *
 * Both stages compare the frozen release scope against observed routes. The
 * build fence reads the declared manifest; the sentinel reads the deployed
 * preview. Either can refuse (not-run) but neither can pass without comparing.
 */

import { computeAllowlistHash, loadFrozenScope } from './quality-scope-io.js';
import { productionRoutes } from './quality-scope-classify.js';
import { loadBuildManifest } from './quality-manifest.js';
import { routeFinding } from './quality-plain-language.js';
import {
  baseRouteReport,
  finishRouteReport,
  type RouteCheckOptions
} from './quality-route-report.js';
import { runSentinel } from './quality-sentinel.js';
import {
  QualityInputError,
  type QualityCheckReport,
  type QualityFinding,
  type ReleaseScope,
  type RouteDecision
} from './quality-types.js';

const ROUTE_PASS = 'QUALITY_ROUTE_PASS';
const ROUTE_FAIL = 'QUALITY_ROUTE_FAIL';

function decisionMap(scope: ReleaseScope): Map<string, RouteDecision> {
  return new Map(scope.routeDecisions.map((entry) => [entry.route, entry]));
}

function messageFor(ruleId: string): string {
  switch (ruleId) {
    case 'QUALITY_ROUTE_IN_TEST':
      return '页面所属需求还没验收 / bug 还没验证通过。';
    case 'QUALITY_ROUTE_NO_TICKET_BASIS':
      return '这个新页面没有需求或单号依据，默认阻断。';
    case 'QUALITY_ROUTE_EXTRA':
      return '构建里出现了不在发布范围里的页面，默认阻断。';
    default:
      return '这个页面有改动但没有需求或单号依据，默认阻断。';
  }
}

function ruleIdFor(decision: RouteDecision | undefined): string {
  if (decision === undefined) return 'QUALITY_ROUTE_EXTRA';
  if (decision.decision === 'in-test') return 'QUALITY_ROUTE_IN_TEST';
  if (decision.decision === 'blocked') return 'QUALITY_ROUTE_NO_TICKET_BASIS';
  return 'QUALITY_ROUTE_UNKNOWN';
}

function buildFindings(
  scope: ReleaseScope,
  manifestRoutes: readonly { route: string; sourceFile: string; line: number }[],
  buildWarnings: string[]
): QualityFinding[] {
  const decisions = decisionMap(scope);
  const findings: QualityFinding[] = [];
  for (const route of manifestRoutes) {
    const decision = decisions.get(route.route);
    if (decision?.decision === 'production') continue;
    const ruleId = ruleIdFor(decision);
    findings.push(
      routeFinding({
        ruleId,
        route: route.route,
        sourceFile: route.sourceFile,
        line: route.line,
        ticketId: decision?.ticketIds[0] ?? null,
        ticketStatus: decision?.basis ?? null,
        message: messageFor(ruleId)
      })
    );
  }
  const built = new Set(manifestRoutes.map((entry) => entry.route));
  for (const decision of scope.routeDecisions) {
    if (decision.decision === 'production' && !built.has(decision.route)) {
      buildWarnings.push(
        `production route ${decision.route} is missing from the build; warn only, clean it up when retired`
      );
    }
  }
  return findings;
}

function assertBaseUnchanged(
  projectRoot: string,
  config: RouteCheckOptions['config'],
  scope: ReleaseScope
): void {
  if (config.baseManifestPath === null) {
    throw new QualityInputError(
      'QUALITY_SCOPE_BASE_MISSING',
      'the build-stage routes check requires config.baseManifestPath to compare the frozen baseline'
    );
  }
  const base = loadBuildManifest(projectRoot, config.baseManifestPath, 'base');
  if (base.commit !== scope.baseCommit) {
    throw new QualityInputError(
      'QUALITY_BUILD_BASE_DRIFT',
      `base manifest commit ${base.commit} does not match the frozen scope base ${scope.baseCommit}`
    );
  }
}

function buildFence(
  options: RouteCheckOptions,
  scope: ReleaseScope,
  startedAt: string
): QualityCheckReport {
  assertBaseUnchanged(options.projectRoot, options.config, scope);
  const manifest = loadBuildManifest(options.projectRoot, options.config.buildManifestPath, 'head');
  if (manifest.commit !== scope.headCommit) {
    throw new QualityInputError(
      'QUALITY_BUILD_STALE',
      `build manifest commit ${manifest.commit} does not match the frozen scope head ${scope.headCommit}`
    );
  }
  const warnings: string[] = [];
  const findings = buildFindings(scope, manifest.routes, warnings);
  return finishRouteReport({
    options,
    report: {
      ...baseRouteReport(options, findings.length === 0 ? 'pass' : 'fail', startedAt),
      scopeHash: scope.scopeHash,
      allowlistHash: computeAllowlistHash(scope),
      findings,
      warnings
    },
    commit: manifest.commit,
    buildId: manifest.buildId,
    productionCount: productionRoutes(scope.routeDecisions).length
  });
}

async function sentinel(
  options: RouteCheckOptions,
  scope: ReleaseScope,
  startedAt: string
): Promise<QualityCheckReport> {
  const url = options.previewUrl ?? options.config.previewUrl;
  if (url === null) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_URL_MISSING',
      'pre-release stage requires --url or config.previewUrl'
    );
  }
  const observed = await runSentinel({
    projectRoot: options.projectRoot,
    config: options.config,
    scope,
    releaseId: options.releaseId,
    stage: options.stage,
    url,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl })
  });
  const status = observed.findings.length === 0 ? 'pass' : 'fail';
  return finishRouteReport({
    options,
    report: {
      ...baseRouteReport(options, status, startedAt),
      scopeHash: scope.scopeHash,
      allowlistHash: computeAllowlistHash(scope),
      findings: observed.findings,
      warnings: observed.warnings,
      previewUrl: observed.previewUrl,
      previewRoutes: observed.routes,
      httpStatus: observed.httpStatus,
      domPath: observed.domPath
    },
    commit: scope.headCommit,
    buildId: observed.buildId,
    productionCount: productionRoutes(scope.routeDecisions).length
  });
}

/** Run one route check. Refusals become a not-run report, not a thrown tool error. */
export async function runRouteCheck(options: RouteCheckOptions): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  try {
    const scope = loadFrozenScope(options.projectRoot, options.config);
    return options.stage === 'build'
      ? buildFence(options, scope, startedAt)
      : await sentinel(options, scope, startedAt);
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    if (error.code === 'QUALITY_LEDGER_TAMPERED') throw error;
    return finishRouteReport({
      options,
      report: {
        ...baseRouteReport(options, 'not-run', startedAt),
        reasonCode: error.code,
        warnings: [error.message]
      },
      commit: '',
      buildId: '',
      productionCount: 0
    });
  }
}

export { ROUTE_FAIL, ROUTE_PASS };
export type { RouteCheckOptions };
