/**
 * Predicate evaluation for the ai-eval check: the four deterministic predicate
 * kinds, the JSON-path resolver and the per-predicate reason. Kept apart from
 * the score math so both modules stay small.
 */

import type {
  AiEvalPredicate,
  AiEvalPredicateScore,
  AiEvalRawSample
} from './quality-ai-eval-types.js';

const REASON_MAX = 200;

function clip(text: string): string {
  return text.length <= REASON_MAX ? text : `${text.slice(0, REASON_MAX - 1)}…`;
}

function pass(id: string, kind: AiEvalPredicate['kind'], reason: string): AiEvalPredicateScore {
  return { predicateId: id, kind, passed: true, reason: clip(reason) };
}

function fail(id: string, kind: AiEvalPredicate['kind'], reason: string): AiEvalPredicateScore {
  return { predicateId: id, kind, passed: false, reason: clip(reason) };
}

/** Drop a leading `$.` or `$` so `$`, `$.answer` and `$answer` all mean the same path. */
function normalizedPath(path: string): string {
  const withoutRoot = path.startsWith('$') ? path.slice(1) : path;
  return withoutRoot.startsWith('.') ? withoutRoot.slice(1) : withoutRoot;
}

function segmentsOf(path: string): (string | number)[] {
  const segments: (string | number)[] = [];
  for (const match of normalizedPath(path).matchAll(/\[(\d+)\]|([A-Za-z0-9_$]+)/g)) {
    if (match[1] !== undefined) segments.push(Number(match[1]));
    else if (match[2] !== undefined) segments.push(match[2]);
  }
  return segments;
}

function resolvePath(
  root: unknown,
  path: string
): { readonly found: boolean; readonly value: unknown } {
  let current: unknown = root;
  for (const segment of segmentsOf(path)) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || segment >= current.length)
        return { found: false, value: null };
      current = current[segment];
      continue;
    }
    if (current === null || typeof current !== 'object' || Array.isArray(current)) {
      return { found: false, value: null };
    }
    const record = current as Record<string, unknown>;
    if (!Object.hasOwn(record, segment)) return { found: false, value: null };
    current = record[segment];
  }
  return { found: true, value: current };
}

/** `status`/`latencyMs` read the sample envelope; `body.*` and bare paths read the body. */
function isEnvelopePath(path: string): boolean {
  const segments = segmentsOf(path);
  return segments.length === 1 && (segments[0] === 'status' || segments[0] === 'latencyMs');
}

function rootedPath(path: string): string {
  const normalized = normalizedPath(path);
  const first = segmentsOf(normalized)[0];
  if (isEnvelopePath(normalized) || first === 'body') return normalized;
  return `body.${normalized}`;
}

/** A value counts as present when it is not null/undefined and not empty. */
function isPresentValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/** A deterministic string for comparison; an object is serialised, never `[object Object]`. */
function asComparable(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  return JSON.stringify(value) ?? '';
}

function jsonPathScore(
  predicate: AiEvalPredicate,
  sample: AiEvalRawSample,
  parsedBody: unknown
): AiEvalPredicateScore {
  const path = predicate.path ?? '';
  const resolved = resolvePath(
    { status: sample.status, latencyMs: sample.latencyMs, body: parsedBody },
    rootedPath(path)
  );
  const label = path.length > 0 ? path : '(empty path)';
  if (!resolved.found) {
    return fail(predicate.id, predicate.kind, `${label} is missing in the response`);
  }
  const expected = predicate.expected;
  if (expected === null) {
    return isPresentValue(resolved.value)
      ? pass(predicate.id, predicate.kind, `${label} is present`)
      : fail(predicate.id, predicate.kind, `${label} is empty`);
  }
  const actual = asComparable(resolved.value);
  return actual === expected
    ? pass(predicate.id, predicate.kind, `${label} equals "${expected}"`)
    : fail(predicate.id, predicate.kind, `${label} is "${actual}", not "${expected}"`);
}

export function parseBody(
  body: string
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch {
    return { ok: false };
  }
}

/** A body-rooted jsonPath needs a parsed body; a `status`/`latencyMs` path does not. */
export function needsParsedBody(rubric: readonly AiEvalPredicate[]): boolean {
  return rubric.some(
    (predicate) => predicate.kind === 'jsonPath' && !isEnvelopePath(predicate.path ?? '')
  );
}

export function evaluatePredicate(
  predicate: AiEvalPredicate,
  sample: AiEvalRawSample,
  parsedBody: unknown
): AiEvalPredicateScore {
  if (predicate.kind === 'contains') {
    const needle = String(predicate.value ?? '');
    return sample.body.toLowerCase().includes(needle.toLowerCase())
      ? pass(predicate.id, predicate.kind, `the response contains "${needle}"`)
      : fail(predicate.id, predicate.kind, `the response does not contain "${needle}"`);
  }
  if (predicate.kind === 'regex') {
    const pattern = new RegExp(String(predicate.value ?? ''));
    return pattern.test(sample.body)
      ? pass(predicate.id, predicate.kind, `the response matches /${pattern.source}/`)
      : fail(predicate.id, predicate.kind, `the response does not match /${pattern.source}/`);
  }
  if (predicate.kind === 'maxLatencyMs') {
    const bound = Number(predicate.value);
    return sample.latencyMs <= bound
      ? pass(predicate.id, predicate.kind, `latency ${sample.latencyMs}ms is within ${bound}ms`)
      : fail(predicate.id, predicate.kind, `latency ${sample.latencyMs}ms exceeds ${bound}ms`);
  }
  return jsonPathScore(predicate, sample, parsedBody);
}
