/**
 * Config parsing for the CLI quality check. A malformed entry is a refusal,
 * never a default. A command is a declared argument array, never a shell
 * string, and every case carries at least one expectation so it can always be
 * judged. Empty cases are allowed (the check reports not-run) so a project can
 * configure the block before adding cases.
 */

import { isJsonPath } from './quality-side-effects-path.js';
import { QualityInputError } from './quality-types.js';
import type {
  CliJsonPathExpect,
  QualityCliCase,
  QualityCliConfig,
  QualityCliExpect
} from './quality-cli-types.js';

export const DEFAULT_CLI: QualityCliConfig = { command: [], timeoutMs: 30000, cases: [] };

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 120000;
const MAX_CASES = 50;
const MAX_NAME_LENGTH = 64;
const MAX_ARGS = 64;
const MAX_ARG_LENGTH = 4096;
const MAX_CONTAINS_ITEMS = 20;
const MAX_CONTAINS_LENGTH = 1024;
const MIN_EXIT_CODE = 0;
const MAX_EXIT_CODE = 255;
const CASE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function corrupt(message: string): never {
  throw new QualityInputError('QUALITY_CONFIG_CORRUPT', message);
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    corrupt(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    corrupt(`${name} must be a non-empty string`);
  }
  if (value.length > maxLength) corrupt(`${name} must be at most ${maxLength} characters`);
  return value;
}

function integerOf(value: unknown, name: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    corrupt(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

function timeoutOf(value: unknown): number {
  if (value === undefined) return DEFAULT_TIMEOUT_MS;
  return integerOf(value, 'cli.timeoutMs', 1, MAX_TIMEOUT_MS);
}

function equalsOf(value: unknown, name: string): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  corrupt(`${name} must be a string, number or boolean`);
}

function jsonPathOf(value: unknown, name: string): CliJsonPathExpect {
  const entry = objectOf(value, name);
  const path = stringOf(entry['path'], `${name}.path`, MAX_CONTAINS_LENGTH);
  if (!isJsonPath(path)) {
    corrupt(`${name}.path must be a dotted or indexed JSON path such as ok or data.count`);
  }
  return { path, equals: equalsOf(entry['equals'], `${name}.equals`) };
}

function stringListOf(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  const items = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(items)) corrupt(`${name} must be a string or an array of strings`);
  if (items.length > MAX_CONTAINS_ITEMS) {
    corrupt(`${name} must have at most ${MAX_CONTAINS_ITEMS} entries`);
  }
  return items.map((item, index) => stringOf(item, `${name}[${index}]`, MAX_CONTAINS_LENGTH));
}

function argsOf(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) corrupt(`${name} must be an argument array`);
  if (value.length > MAX_ARGS) corrupt(`${name} must have at most ${MAX_ARGS} arguments`);
  return value.map((argument, index) => stringOf(argument, `${name}[${index}]`, MAX_ARG_LENGTH));
}

function commandOf(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length === 0) {
    corrupt('cli.command must be a non-empty argument array, not a shell string');
  }
  if (value.length > MAX_ARGS) corrupt(`cli.command must have at most ${MAX_ARGS} arguments`);
  return value.map((argument, index) =>
    stringOf(argument, `cli.command[${index}]`, MAX_ARG_LENGTH)
  );
}

function exitCodeOf(value: unknown, name: string): number | null {
  if (value === undefined) return null;
  return integerOf(value, name, MIN_EXIT_CODE, MAX_EXIT_CODE);
}

function stderrEmptyOf(value: unknown, name: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') corrupt(`${name} must be a boolean`);
  return value;
}

function hasExpectation(expect: QualityCliExpect): boolean {
  const lists = [expect.stdoutContains, expect.stdoutNotContains, expect.stderrContains];
  return (
    expect.exitCode !== null ||
    lists.some((list) => list.length > 0) ||
    expect.stdoutJsonPath !== null ||
    expect.stderrEmpty
  );
}

function expectOf(value: unknown, name: string): QualityCliExpect {
  if (value === undefined) corrupt(`${name} must set at least one expectation`);
  const entry = objectOf(value, name);
  const stdoutJsonPath =
    entry['stdoutJsonPath'] === undefined
      ? null
      : jsonPathOf(entry['stdoutJsonPath'], `${name}.stdoutJsonPath`);
  const expect: QualityCliExpect = {
    exitCode: exitCodeOf(entry['exitCode'], `${name}.exitCode`),
    stdoutContains: stringListOf(entry['stdoutContains'], `${name}.stdoutContains`),
    stdoutNotContains: stringListOf(entry['stdoutNotContains'], `${name}.stdoutNotContains`),
    stdoutJsonPath,
    stderrContains: stringListOf(entry['stderrContains'], `${name}.stderrContains`),
    stderrEmpty: stderrEmptyOf(entry['stderrEmpty'], `${name}.stderrEmpty`)
  };
  if (!hasExpectation(expect)) {
    corrupt(
      `${name} must set exitCode, stdoutContains, stdoutNotContains, stdoutJsonPath, stderrContains or stderrEmpty`
    );
  }
  return expect;
}

function caseOf(raw: unknown, index: number): QualityCliCase {
  const name = `cli.cases[${index}]`;
  const entry = objectOf(raw, name);
  const caseName = stringOf(entry['name'], `${name}.name`, MAX_NAME_LENGTH);
  if (!CASE_NAME.test(caseName)) {
    corrupt(`${name}.name must match ${CASE_NAME.source}`);
  }
  return {
    name: caseName,
    args: argsOf(entry['args'], `${name}.args`),
    expect: expectOf(entry['expect'], `${name}.expect`)
  };
}

function casesOf(value: unknown, command: readonly string[]): QualityCliCase[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) corrupt('cli.cases must be an array');
  if (value.length > MAX_CASES) corrupt(`cli.cases must have at most ${MAX_CASES} cases`);
  const cases = value.map((entry, index) => caseOf(entry, index));
  if (cases.length > 0 && command.length === 0) {
    corrupt('cli.command must be a non-empty argument array when cases are declared');
  }
  const seen = new Set<string>();
  for (const entry of cases) {
    if (seen.has(entry.name)) corrupt(`cli.cases has a duplicate name: ${entry.name}`);
    seen.add(entry.name);
  }
  return cases;
}

export function parseCli(value: unknown): QualityCliConfig {
  if (value === undefined) return DEFAULT_CLI;
  const root = objectOf(value, 'config.cli');
  const command = commandOf(root['command']);
  return {
    command,
    timeoutMs: timeoutOf(root['timeoutMs']),
    cases: casesOf(root['cases'], command)
  };
}
