/**
 * Rubric parsing for the ai-eval check. A predicate names one deterministic
 * check on a sample: a substring, a regular expression, a JSON path with an
 * optional expected value, or a latency bound. An invalid entry is a refusal.
 */

import {
  MAX_TIMEOUT_MS,
  boundedTextOf,
  corrupt,
  integerOf,
  objectOf,
  stringOf
} from './quality-ai-eval-primitives.js';
import type { AiEvalPredicate, AiEvalPredicateKind } from './quality-ai-eval-types.js';

const KINDS: readonly AiEvalPredicateKind[] = ['contains', 'regex', 'jsonPath', 'maxLatencyMs'];
const MAX_PREDICATES = 32;
/**
 * Source length is bounded, but this is not a proof that the pattern is linear:
 * a pathological pattern can still backtrack. The 8 KB body cap and the
 * per-sample timeout bound the exposure; do not treat this as a safe-regex check.
 */
const MAX_REGEX_SOURCE = 256;
const JSON_PATH = /^\$?[A-Za-z0-9_$]*(\.[A-Za-z0-9_$]+|\[\d+\])*$/;

function kindOf(value: unknown, name: string): AiEvalPredicateKind {
  const kind = stringOf(value, name);
  if (!KINDS.includes(kind as AiEvalPredicateKind)) {
    corrupt(`${name} must be one of ${KINDS.join(', ')}`);
  }
  return kind as AiEvalPredicateKind;
}

function regexValueOf(value: unknown, name: string): string {
  const source = boundedTextOf(value, name, MAX_REGEX_SOURCE);
  try {
    new RegExp(source);
  } catch {
    corrupt(`${name} is not a valid regular expression`);
  }
  return source;
}

function pathOf(value: unknown, name: string): string {
  const path = stringOf(value, name);
  if (!JSON_PATH.test(path)) {
    corrupt(`${name} must be a dotted or indexed JSON path such as choices[0].message.content`);
  }
  return path;
}

function predicateOf(raw: unknown, index: number, target: string): AiEvalPredicate {
  const name = `${target}.rubric[${index}]`;
  const entry = objectOf(raw, name);
  const kind = kindOf(entry['kind'], `${name}.kind`);
  const id = stringOf(entry['id'], `${name}.id`);
  if (kind === 'contains') {
    return {
      id,
      kind,
      value: stringOf(entry['value'], `${name}.value`),
      path: null,
      expected: null
    };
  }
  if (kind === 'regex') {
    return {
      id,
      kind,
      value: regexValueOf(entry['value'], `${name}.value`),
      path: null,
      expected: null
    };
  }
  if (kind === 'maxLatencyMs') {
    return {
      id,
      kind,
      value: integerOf(entry['value'], `${name}.value`, 1, MAX_TIMEOUT_MS),
      path: null,
      expected: null
    };
  }
  return {
    id,
    kind,
    value: null,
    path: pathOf(entry['path'], `${name}.path`),
    expected:
      entry['expected'] === undefined || entry['expected'] === null
        ? null
        : stringOf(entry['expected'], `${name}.expected`)
  };
}

export function parseRubric(value: unknown, target: string): AiEvalPredicate[] {
  if (!Array.isArray(value) || value.length === 0) {
    corrupt(`${target}.rubric must be a non-empty array`);
  }
  if (value.length > MAX_PREDICATES) {
    corrupt(`${target}.rubric must have at most ${MAX_PREDICATES} predicates`);
  }
  const parsed = value.map((entry, index) => predicateOf(entry, index, target));
  const seen = new Set<string>();
  for (const predicate of parsed) {
    if (seen.has(predicate.id)) corrupt(`${target}.rubric has a duplicate id: ${predicate.id}`);
    seen.add(predicate.id);
  }
  return parsed;
}
