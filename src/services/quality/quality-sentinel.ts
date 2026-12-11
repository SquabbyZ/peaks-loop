/**
 * The pre-release route sentinel.
 *
 * Compare the deployed preview's route list with the frozen scope's production
 * routes. An unreachable or login-walled preview is not-run, never a pass.
 */

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { loadBuildManifest } from './quality-manifest.js';
import { writeQualityFile } from './quality-evidence.js';
import { productionRoutes } from './quality-scope-classify.js';
import { RUN_ID_LENGTH, SECRET_QUERY_PARAM } from './quality-sentinel-constants.js';
import { observeRoutes } from './quality-sentinel-fetch.js';
import { routeFinding } from './quality-plain-language.js';
import {
  QualityInputError,
  type QualityConfig,
  type QualityFinding,
  type QualityStage,
  type ReleaseScope
} from './quality-types.js';

export type SentinelOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly scope: ReleaseScope;
  readonly releaseId: string;
  readonly stage?: QualityStage;
  readonly url: string;
  readonly fetchImpl?: typeof fetch;
};

export type SentinelResult = {
  readonly findings: readonly QualityFinding[];
  readonly warnings: readonly string[];
  readonly routes: readonly string[];
  readonly previewUrl: string;
  readonly httpStatus: number;
  readonly domPath: string | null;
  readonly buildId: string;
};

function assertSafeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_URL_UNSAFE',
      'preview URL is not a valid URL'
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new QualityInputError('QUALITY_ROUTE_PREVIEW_URL_UNSAFE', 'preview URL must be http(s)');
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_URL_UNSAFE',
      'preview URL must not carry credentials'
    );
  }
  if (SECRET_QUERY_PARAM.test(url.search)) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_URL_UNSAFE',
      'preview URL must not carry a credential in its query string'
    );
  }
  return url;
}

function redactedUrl(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

function buildIdFor(projectRoot: string, config: QualityConfig, scope: ReleaseScope): string {
  if (!existsSync(join(projectRoot, config.buildManifestPath))) return '';
  const manifest = loadBuildManifest(projectRoot, config.buildManifestPath, 'head');
  if (manifest.commit !== scope.headCommit) {
    throw new QualityInputError(
      'QUALITY_BUILD_STALE',
      `deployed build commit ${manifest.commit} does not match the frozen scope head ${scope.headCommit}`
    );
  }
  return manifest.buildId;
}

function writeDomSnapshot(input: {
  projectRoot: string;
  releaseId: string;
  stage: QualityStage;
  url: string;
  routes: readonly string[];
  source: 'manifest' | 'crawl';
  contentHash: string;
}): string {
  const runId = randomUUID().replace(/-/g, '').slice(0, RUN_ID_LENGTH);
  const fileName = `routes-${input.releaseId.replace(/[^A-Za-z0-9._-]+/g, '_')}-${input.stage}-${runId}-dom.json`;
  const snapshot = {
    redacted: true,
    source: input.source,
    url: input.url,
    routes: input.routes,
    contentSha256: input.contentHash
  };
  return writeQualityFile(input.projectRoot, fileName, `${JSON.stringify(snapshot, null, 2)}\n`);
}

function compareRoutes(
  scope: ReleaseScope,
  routes: readonly string[]
): { findings: QualityFinding[]; warnings: string[] } {
  const allowed = new Set(productionRoutes(scope.routeDecisions));
  const decisions = new Map(scope.routeDecisions.map((entry) => [entry.route, entry]));
  const findings = routes
    .filter((route) => !allowed.has(route))
    .map((route) =>
      routeFinding({
        ruleId: 'QUALITY_ROUTE_PREVIEW_EXTRA',
        route,
        sourceFile: decisions.get(route)?.sourceFile ?? null,
        line: decisions.get(route)?.line ?? null,
        ticketId: decisions.get(route)?.ticketIds[0] ?? null,
        ticketStatus: decisions.get(route)?.basis ?? 'not in the frozen scope',
        message: '预发环境出现了不在发布范围里的页面，不能晋级生产。'
      })
    );
  const warnings = [...allowed]
    .filter((route) => !routes.includes(route))
    .map((route) => `production route ${route} is not visible in the preview; warn only`);
  return { findings, warnings };
}

/** Fetch and compare the preview route list. */
export async function runSentinel(options: SentinelOptions): Promise<SentinelResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = assertSafeUrl(options.url);
  const manifestUrl = new URL(options.config.previewManifestPath, base).toString();
  const observed = await observeRoutes(fetchImpl, base, redactedUrl(base), manifestUrl);
  if (observed.routes.length === 0) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_EMPTY',
      'preview route list is empty; an empty crawl cannot be read as a clean preview'
    );
  }
  const compared = compareRoutes(options.scope, observed.routes);
  return {
    findings: compared.findings,
    warnings: compared.warnings,
    routes: observed.routes,
    previewUrl: redactedUrl(base),
    httpStatus: observed.httpStatus,
    domPath: writeDomSnapshot({
      projectRoot: options.projectRoot,
      releaseId: options.releaseId,
      stage: options.stage ?? 'pre-release',
      url: redactedUrl(base),
      routes: observed.routes,
      source: observed.source,
      contentHash: observed.contentHash
    }),
    buildId: buildIdFor(options.projectRoot, options.config, options.scope)
  };
}
