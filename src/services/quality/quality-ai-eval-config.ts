/**
 * Config parsing for the AI evaluation check. A malformed entry is a refusal,
 * never a default. The URL and every secret header are environment-variable
 * NAMES, so the config can never carry a credential; sample counts, body sizes
 * and timeouts are bounded so one check cannot run unbounded.
 */

import { isAbsolute } from 'node:path';

import {
  MAX_TIMEOUT_MS,
  boundedTextOf,
  corrupt,
  envNameOf,
  integerOf,
  objectOf,
  stringOf
} from './quality-ai-eval-primitives.js';
import { parseRubric } from './quality-ai-eval-predicate.js';
import type {
  AiEvalHeader,
  AiEvalRequest,
  AiEvalTarget,
  QualityAiEvalConfig
} from './quality-ai-eval-types.js';

export const DEFAULT_AI_EVAL: QualityAiEvalConfig = {
  allowLive: false,
  recordDir: null,
  targets: []
};

const METHODS: readonly string[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
const DEFAULT_METHOD = 'POST';
const DEFAULT_TIMEOUT_MS = 30000;
const MIN_SAMPLES = 1;
const MAX_SAMPLES = 50;
const MAX_TARGETS = 20;
const MAX_HEADERS = 16;
const MAX_BODY_CHARS = 8192;
const MAX_HEADER_VALUE = 256;
const MAX_RECORD_DIR = 512;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
/** A literal value is allowed only for a header that never carries a credential. */
const LITERAL_HEADERS = new Set([
  'content-type',
  'accept',
  'accept-language',
  'accept-encoding',
  'user-agent',
  'cache-control',
  'anthropic-version',
  'openai-version',
  'x-request-id',
  'x-correlation-id'
]);

function methodOf(value: unknown, name: string): string {
  const method = value === undefined ? DEFAULT_METHOD : stringOf(value, name).toUpperCase();
  if (!METHODS.includes(method)) corrupt(`${name} must be one of ${METHODS.join(', ')}`);
  return method;
}

function bodyOf(value: unknown, name: string): string | null {
  if (value === undefined || value === null) return null;
  return boundedTextOf(value, name, MAX_BODY_CHARS);
}

function headerOf(raw: unknown, index: number): AiEvalHeader {
  const name = `aiEval.targets[].request.headers[${index}]`;
  const entry = objectOf(raw, name);
  const headerName = stringOf(entry['name'], `${name}.name`);
  if (!HEADER_NAME.test(headerName)) corrupt(`${name}.name must be a valid HTTP header name`);
  const env = entry['env'];
  const value = entry['value'];
  if ((env === undefined) === (value === undefined)) {
    corrupt(`${name} must set exactly one of env or value`);
  }
  if (env !== undefined) {
    return { name: headerName, env: envNameOf(env, `${name}.env`), value: null };
  }
  if (!LITERAL_HEADERS.has(headerName.toLowerCase())) {
    corrupt(
      `${name}.value is only allowed for ${[...LITERAL_HEADERS].join(', ')}; use env so no secret is stored`
    );
  }
  return {
    name: headerName,
    env: null,
    value: boundedTextOf(value, `${name}.value`, MAX_HEADER_VALUE)
  };
}

function headersOf(value: unknown): AiEvalHeader[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) corrupt('aiEval.targets[].request.headers must be an array');
  if (value.length > MAX_HEADERS) {
    corrupt(`aiEval.targets[].request.headers must have at most ${MAX_HEADERS}`);
  }
  return value.map((entry, index) => headerOf(entry, index));
}

function requestOf(raw: unknown, name: string): AiEvalRequest {
  const entry = objectOf(raw, name);
  const method = methodOf(entry['method'], `${name}.method`);
  const body = bodyOf(entry['body'], `${name}.body`);
  if (body !== null && (method === 'GET' || method === 'HEAD')) {
    corrupt(`${name}.body is not allowed on a ${method} request`);
  }
  return {
    urlEnv: envNameOf(entry['urlEnv'], `${name}.urlEnv`),
    method,
    body,
    headers: headersOf(entry['headers'])
  };
}

function thresholdOf(raw: unknown, target: string): number {
  const entry = objectOf(raw, `${target}.threshold`);
  const rate = entry['minPassRate'];
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    corrupt(`${target}.threshold.minPassRate must be a number between 0 and 1`);
  }
  return rate;
}

function targetOf(raw: unknown, index: number): AiEvalTarget {
  const name = `aiEval.targets[${index}]`;
  const entry = objectOf(raw, name);
  return {
    name: stringOf(entry['name'], `${name}.name`),
    request: requestOf(entry['request'], `${name}.request`),
    samples: integerOf(entry['samples'], `${name}.samples`, MIN_SAMPLES, MAX_SAMPLES),
    timeoutMs: integerOf(
      entry['timeoutMs'] ?? DEFAULT_TIMEOUT_MS,
      `${name}.timeoutMs`,
      1,
      MAX_TIMEOUT_MS
    ),
    rubric: parseRubric(entry['rubric'], name),
    minPassRate: thresholdOf(entry['threshold'], name)
  };
}

function recordDirOf(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const dir = boundedTextOf(value, 'aiEval.recordDir', MAX_RECORD_DIR);
  if (isAbsolute(dir)) corrupt('aiEval.recordDir must be relative to the project');
  if (dir.split(/[\\/]/).includes('..')) {
    corrupt('aiEval.recordDir must stay inside the project; a .. segment is not allowed');
  }
  return dir;
}

function targetsOf(value: unknown): AiEvalTarget[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) corrupt('aiEval.targets must be an array');
  if (value.length > MAX_TARGETS) corrupt(`aiEval.targets must have at most ${MAX_TARGETS}`);
  const targets = value.map((entry, index) => targetOf(entry, index));
  const seen = new Set<string>();
  for (const target of targets) {
    if (seen.has(target.name)) corrupt(`aiEval.targets has a duplicate name: ${target.name}`);
    seen.add(target.name);
  }
  return targets;
}

function allowLiveOf(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') corrupt('aiEval.allowLive must be a boolean');
  return value;
}

export function parseAiEval(value: unknown): QualityAiEvalConfig {
  if (value === undefined) return DEFAULT_AI_EVAL;
  const root = objectOf(value, 'config.aiEval');
  return {
    allowLive: allowLiveOf(root['allowLive']),
    recordDir: recordDirOf(root['recordDir']),
    targets: targetsOf(root['targets'])
  };
}
