/**
 * Preview fetching and route extraction for the pre-release sentinel.
 *
 * The fixed manifest endpoint is the primary source; a same-origin link crawl is
 * the fallback. A network failure after two attempts is not-run.
 */

import { sha256Hex } from './quality-canonical.js';
import { normalizeRoute } from './quality-manifest.js';
import {
  ATTEMPTS,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_OK,
  HTTP_SERVER_ERROR,
  HTTP_UNAUTHORIZED,
  TIMEOUT_MS
} from './quality-sentinel-constants.js';
import { QualityInputError } from './quality-types.js';

async function withTimeout(fetchImpl: typeof fetch, url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetchImpl(url, { redirect: 'follow', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Try twice; a network failure after both attempts is not-run. */
async function fetchWithAttempts(fetchImpl: typeof fetch, url: string): Promise<Response> {
  let lastError = new Error('no attempt ran');
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      const response = await withTimeout(fetchImpl, url);
      if (response.status < HTTP_SERVER_ERROR) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw new QualityInputError(
    'QUALITY_ROUTE_PREVIEW_UNREACHABLE',
    `preview did not answer after ${ATTEMPTS} attempts: ${lastError.message}`
  );
}

function authOrBadStatus(status: number, url: string): void {
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_AUTH',
      `preview requires login (HTTP ${status})`
    );
  }
  if (status !== HTTP_OK) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_BAD_STATUS',
      `preview answered HTTP ${status} (${url})`
    );
  }
}

function routesFromJson(text: string, url: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_CORRUPT',
      `manifest endpoint did not return JSON (${url}): ${(error as Error).message}`
    );
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (() => {
        const root = parsed as Record<string, unknown> | null;
        return (
          root?.['routes'] ?? (root?.['data'] as Record<string, unknown> | undefined)?.['routes']
        );
      })();
  if (!Array.isArray(list) || list.some((entry) => typeof entry !== 'string')) {
    throw new QualityInputError(
      'QUALITY_ROUTE_PREVIEW_CORRUPT',
      `manifest endpoint has no string routes array (${url})`
    );
  }
  return [...new Set((list as string[]).map(normalizeRoute))].sort();
}

function sameOriginPath(href: string, base: string, origin: string): string | null {
  if (!URL.canParse(href, base)) return null;
  const target = new URL(href, base);
  return target.origin === origin ? normalizeRoute(target.pathname) : null;
}

function routesFromHtml(html: string, base: string): string[] {
  const origin = new URL(base).origin;
  const routes: string[] = [];
  const pattern = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  for (const match of html.matchAll(pattern)) {
    const href = match[1];
    if (href === undefined) continue;
    const route = sameOriginPath(href, base, origin);
    if (route !== null) routes.push(route);
  }
  return [...new Set(routes)].sort();
}

async function fetchManifest(
  fetchImpl: typeof fetch,
  manifestUrl: string
): Promise<{ status: number; routes: string[]; contentHash: string } | null> {
  const response = await fetchWithAttempts(fetchImpl, manifestUrl);
  if (response.status === HTTP_UNAUTHORIZED || response.status === HTTP_FORBIDDEN) {
    authOrBadStatus(response.status, manifestUrl);
  }
  if (response.status === HTTP_NOT_FOUND) return null;
  authOrBadStatus(response.status, manifestUrl);
  const text = await response.text();
  return {
    status: response.status,
    routes: routesFromJson(text, manifestUrl),
    contentHash: sha256Hex(text)
  };
}

export type ObservedRoutes = {
  readonly routes: string[];
  readonly httpStatus: number;
  readonly source: 'manifest' | 'crawl';
  readonly contentHash: string;
};

export async function observeRoutes(
  fetchImpl: typeof fetch,
  base: URL,
  redactedUrl: string,
  manifestUrl: string
): Promise<ObservedRoutes> {
  const manifest = await fetchManifest(fetchImpl, manifestUrl);
  if (manifest !== null) {
    return {
      routes: manifest.routes,
      httpStatus: manifest.status,
      source: 'manifest',
      contentHash: manifest.contentHash
    };
  }
  const response = await fetchWithAttempts(fetchImpl, base.toString());
  authOrBadStatus(response.status, redactedUrl);
  const html = await response.text();
  return {
    routes: routesFromHtml(html, base.toString()),
    httpStatus: response.status,
    source: 'crawl',
    contentHash: sha256Hex(html)
  };
}
