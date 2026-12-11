/**
 * Build-manifest loading for the route checks.
 *
 * The manifest is the project's declared build output: `buildId`, `commit`, and
 * one entry per route with the source file and line that produced it. A manifest
 * that cannot be read or does not carry those fields is not-run, never an empty
 * route list that would read as a clean build.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import {
  QualityInputError,
  type BuildManifest,
  type ManifestApi,
  type ManifestRoute
} from './quality-types.js';

export function normalizeRoute(route: string): string {
  const trimmed = route.trim();
  if (trimmed.length === 0 || trimmed === '/') return '/';
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_MANIFEST_CORRUPT', `${path} must be an object`);
  }
  return value as Record<string, unknown>;
}

function parseRoute(raw: unknown, path: string): ManifestRoute {
  const entry = asRecord(raw, path);
  const route = entry['route'];
  const sourceFile = entry['sourceFile'];
  const line = entry['line'];
  if (typeof route !== 'string' || typeof sourceFile !== 'string') {
    throw new QualityInputError(
      'QUALITY_MANIFEST_CORRUPT',
      `${path} must carry string route and sourceFile`
    );
  }
  if (typeof line !== 'number' || !Number.isInteger(line) || line < 1) {
    throw new QualityInputError(
      'QUALITY_MANIFEST_CORRUPT',
      `${path}.line must be a positive integer`
    );
  }
  return { route: normalizeRoute(route), sourceFile: normalizePath(sourceFile), line };
}

function parseApi(raw: unknown, path: string): ManifestApi {
  const entry = asRecord(raw, path);
  const method = entry['method'];
  const apiPath = entry['path'];
  const sourceFile = entry['sourceFile'];
  const line = entry['line'];
  if (typeof method !== 'string' || typeof apiPath !== 'string' || typeof sourceFile !== 'string') {
    throw new QualityInputError(
      'QUALITY_MANIFEST_CORRUPT',
      `${path} must carry string method, path and sourceFile`
    );
  }
  if (typeof line !== 'number' || !Number.isInteger(line) || line < 1) {
    throw new QualityInputError(
      'QUALITY_MANIFEST_CORRUPT',
      `${path}.line must be a positive integer`
    );
  }
  return {
    method: method.toUpperCase(),
    path: apiPath,
    sourceFile: normalizePath(sourceFile),
    line
  };
}

function readManifestJson(
  projectRoot: string,
  relativePath: string,
  label: string
): Record<string, unknown> {
  const file = join(projectRoot, relativePath);
  if (!existsSync(file)) {
    throw new QualityInputError(
      'QUALITY_MANIFEST_MISSING',
      `${label} manifest not found: ${relativePath}`
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_MANIFEST_CORRUPT',
      `${label} manifest is not valid JSON (${relativePath}): ${(error as Error).message}`
    );
  }
  return asRecord(parsed, `${label} manifest`);
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new QualityInputError('QUALITY_MANIFEST_CORRUPT', `${label} must be an array`);
  }
  return value;
}

/** Read one manifest; a missing file, bad JSON or a missing field is not-run. */
export function loadBuildManifest(
  projectRoot: string,
  relativePath: string,
  label: string
): BuildManifest {
  const root = readManifestJson(projectRoot, relativePath, label);
  const buildId = root['buildId'];
  const commit = root['commit'];
  if (typeof buildId !== 'string' || typeof commit !== 'string') {
    throw new QualityInputError(
      'QUALITY_MANIFEST_CORRUPT',
      `${label} manifest must carry string buildId and commit`
    );
  }
  const rawRoutes = requireArray(root['routes'], `${label} manifest.routes`);
  const rawApis = requireArray(root['apis'] ?? [], `${label} manifest.apis`);
  return {
    buildId,
    commit,
    routes: rawRoutes.map((entry, index) =>
      parseRoute(entry, `${label} manifest.routes[${index}]`)
    ),
    apis: rawApis.map((entry, index) => parseApi(entry, `${label} manifest.apis[${index}]`))
  };
}
