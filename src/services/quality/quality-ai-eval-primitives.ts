/**
 * Small validation primitives shared by the ai-eval config parser and its
 * predicate parser. A malformed entry is a refusal, never a default.
 */

import { QualityInputError } from './quality-types.js';

export const MAX_TIMEOUT_MS = 120000;

export function corrupt(message: string): never {
  throw new QualityInputError('QUALITY_CONFIG_CORRUPT', message);
}

export function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    corrupt(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    corrupt(`${name} must be a non-empty string`);
  }
  return value.trim();
}

export function envNameOf(value: unknown, name: string): string {
  const name_ = stringOf(value, name);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name_)) {
    corrupt(`${name} must be an environment variable name, not a value or a secret`);
  }
  return name_;
}

export function integerOf(value: unknown, name: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    corrupt(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

export function boundedTextOf(value: unknown, name: string, maximum: number): string {
  const text = stringOf(value, name);
  if (text.length > maximum) corrupt(`${name} must be at most ${maximum} characters`);
  return text;
}
