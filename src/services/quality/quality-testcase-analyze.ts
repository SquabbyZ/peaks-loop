/**
 * Deterministic requirement analysis for case generation.
 *
 * The analysis extracts only what the case builders need: a title and stable
 * slug, a numeric boundary for ±1 cases, the states for legal/illegal
 * transitions, API endpoints from an optional spec or the text, and whether
 * the requirement has UI or performance relevance.
 */

import type { ApiEndpoint, RequirementAnalysis } from './quality-testcase-generate-types.js';

const DEFAULT_BOUNDARY = 10;
const MAX_SLUG_LENGTH = 20;
const MAX_ENDPOINTS = 5;
const MAX_STATES = 5;
const DEFAULT_STATES = ['draft', 'active', 'archived'] as const;
const API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const METHOD_SET: ReadonlySet<string> = new Set(API_METHODS);

function titleOf(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((value) => value.replace(/^#+\s*/, '').trim())
    .find((value) => value.length > 0);
  return line ?? 'requirement';
}

function slugOf(title: string, fallback: string): string {
  const slug = title
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH);
  return slug.length > 0 ? slug : fallback;
}

function boundaryOf(text: string): number {
  const patterns = [
    /max(?:imum)?\s*(?:length|size|count|items)?\s*[:=]?\s*(\d{1,4})/i,
    /最多\s*(\d{1,4})/,
    /(\d{1,4})\s*(?:characters|chars|items|records|条|个|字符)/i,
    /(?:limit|between|range)\s*[:=]?\s*(\d{1,4})/i
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1] !== undefined) {
      const value = Number.parseInt(match[1], 10);
      if (value > 0) return value;
    }
  }
  return DEFAULT_BOUNDARY;
}

function statesOf(text: string): string[] {
  const match = /(?:states?|status(?:es)?|状态)\s*[:=]\s*([A-Za-z0-9_ ,/-]+)/i.exec(text);
  if (match?.[1] !== undefined) {
    const states = match[1]
      .split(/[,/]/)
      .map((value) => value.trim().toLowerCase())
      .filter((value) => value.length > 0)
      .slice(0, MAX_STATES);
    if (states.length >= 2) return states;
  }
  return [...DEFAULT_STATES];
}

function textEndpoints(text: string): ApiEndpoint[] {
  const endpoints: ApiEndpoint[] = [];
  const pattern = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/g;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null && endpoints.length < MAX_ENDPOINTS) {
    endpoints.push({ method: match[1] ?? 'POST', path: match[2] ?? '/resource' });
    match = pattern.exec(text);
  }
  return endpoints;
}

function arrayEndpoints(value: readonly unknown[]): ApiEndpoint[] {
  return value
    .filter(
      (entry): entry is { method?: unknown; path?: unknown } =>
        typeof entry === 'object' && entry !== null
    )
    .filter((entry) => typeof entry.method === 'string' && typeof entry.path === 'string')
    .slice(0, MAX_ENDPOINTS)
    .map((entry) => ({
      method: (entry.method as string).toUpperCase(),
      path: entry.path as string
    }));
}

function pathsEndpoints(paths: unknown): ApiEndpoint[] {
  if (typeof paths !== 'object' || paths === null) return [];
  const endpoints: ApiEndpoint[] = [];
  for (const [path, methods] of Object.entries(paths as Record<string, unknown>)) {
    if (typeof methods !== 'object' || methods === null) continue;
    for (const method of Object.keys(methods)) {
      if (!METHOD_SET.has(method.toUpperCase())) continue;
      endpoints.push({ method: method.toUpperCase(), path });
      if (endpoints.length >= MAX_ENDPOINTS) return endpoints;
    }
  }
  return endpoints;
}

function endpointsFromSpec(spec: unknown): ApiEndpoint[] {
  if (spec === null || spec === undefined) return [];
  if (Array.isArray(spec)) return arrayEndpoints(spec as readonly unknown[]);
  if (typeof spec !== 'object') return [];
  const record = spec as Record<string, unknown>;
  const listed = record['endpoints'];
  if (Array.isArray(listed)) return arrayEndpoints(listed as readonly unknown[]);
  return pathsEndpoints(record['paths']);
}

export function analyzeRequirement(input: {
  readonly text: string;
  readonly apiSpec?: unknown;
}): RequirementAnalysis {
  const title = titleOf(input.text);
  const fromSpec = endpointsFromSpec(input.apiSpec);
  const fromText = textEndpoints(input.text);
  const endpoints =
    fromSpec.length > 0
      ? fromSpec
      : fromText.length > 0
        ? fromText
        : /\bapi\b|接口/i.test(input.text)
          ? [{ method: 'POST', path: '/resource' }]
          : [];
  return {
    title,
    slug: slugOf(title, 'FEATURE'),
    functionPoint: title,
    boundaryValue: boundaryOf(input.text),
    states: statesOf(input.text),
    endpoints,
    ui: /\bui\b|page|button|form|click|screen|界面|页面|按钮|表单/i.test(input.text),
    performance:
      endpoints.length > 0 ||
      /performance|latency|throughput|load|concurrent|响应时间|吞吐|延迟|并发/i.test(input.text)
  };
}
