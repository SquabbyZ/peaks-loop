/**
 * Config parsing for the E2E check. A malformed entry is a refusal, never a
 * default. A suite file is a project-relative path, so an absolute path or a
 * `..` segment is refused here, before anything can spawn; the collector
 * re-checks containment against the real project root before it starts a run.
 */

import { isAbsolute } from 'node:path';

import { QualityInputError } from './quality-types.js';
import type { E2eSuiteMode, QualityE2eConfig, QualityE2eSuite } from './quality-e2e-types.js';

export const DEFAULT_E2E: QualityE2eConfig = {
  suites: [],
  allowLiveAi: false,
  baseUrlEnv: null
};

const MODES: readonly E2eSuiteMode[] = ['replay', 'live'];
const DEFAULT_TIMEOUT_MS = 30000;
/** An environment variable NAME, never a value: no `=`, no URL, no secret. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a non-empty string`);
  }
  return value.trim();
}

function modeOf(value: unknown, name: string): E2eSuiteMode {
  if (value === undefined) return 'replay';
  if (typeof value !== 'string' || !MODES.includes(value as E2eSuiteMode)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be replay or live`);
  }
  return value as E2eSuiteMode;
}

function positiveOf(value: unknown, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value <= 0
  ) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a positive integer`);
  }
  return value;
}

function fileOf(value: unknown, name: string): string {
  const file = stringOf(value, name);
  if (isAbsolute(file)) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `${name} must be relative to the project`
    );
  }
  if (file.split(/[\\/]/).includes('..')) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      `${name} must stay inside the project; a .. segment is not allowed`
    );
  }
  return file;
}

function suiteOf(raw: unknown, index: number): QualityE2eSuite {
  const name = `e2e.suites[${index}]`;
  const entry = objectOf(raw, name);
  return {
    name: stringOf(entry['name'], `${name}.name`),
    file: fileOf(entry['file'], `${name}.file`),
    mode: modeOf(entry['mode'], `${name}.mode`),
    timeoutMs: positiveOf(entry['timeoutMs'], `${name}.timeoutMs`, DEFAULT_TIMEOUT_MS)
  };
}

function allowLiveAiOf(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'e2e.allowLiveAi must be a boolean');
  }
  return value;
}

function baseUrlEnvOf(value: unknown): string | null {
  if (value === undefined) return null;
  const name = stringOf(value, 'e2e.baseUrlEnv');
  if (!ENV_NAME.test(name)) {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      'e2e.baseUrlEnv must be an environment variable name, not a value or a secret'
    );
  }
  return name;
}

function assertUniqueNames(suites: readonly QualityE2eSuite[]): void {
  const seen = new Set<string>();
  for (const suite of suites) {
    if (seen.has(suite.name)) {
      throw new QualityInputError(
        'QUALITY_CONFIG_CORRUPT',
        `e2e.suites has a duplicate name: ${suite.name}`
      );
    }
    seen.add(suite.name);
  }
}

export function parseE2e(value: unknown): QualityE2eConfig {
  if (value === undefined) return DEFAULT_E2E;
  const root = objectOf(value, 'config.e2e');
  const suites = root['suites'] ?? [];
  if (!Array.isArray(suites)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'e2e.suites must be an array');
  }
  const parsedSuites = suites.map((entry, index) => suiteOf(entry, index));
  assertUniqueNames(parsedSuites);
  return {
    suites: parsedSuites,
    allowLiveAi: allowLiveAiOf(root['allowLiveAi']),
    baseUrlEnv: baseUrlEnvOf(root['baseUrlEnv'])
  };
}
