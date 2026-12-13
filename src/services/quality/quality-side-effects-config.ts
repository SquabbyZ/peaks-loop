/**
 * Config parsing for the DB / message side-effect check. A malformed entry is
 * a refusal, never a default. An HTTP target is an environment-variable NAME
 * and only GET/HEAD; a command is a declared argument array, never a shell
 * string. A non-empty expectation is required, so a probe can always be judged.
 */

import { isJsonPath } from './quality-side-effects-path.js';
import { QualityInputError } from './quality-types.js';
import type {
  QualitySideEffectsConfig,
  SideEffectCommandExpect,
  SideEffectCommandProbe,
  SideEffectHttpExpect,
  SideEffectHttpMethod,
  SideEffectHttpProbe,
  SideEffectJsonPathExpect,
  SideEffectProbe
} from './quality-side-effects-types.js';

export const DEFAULT_SIDE_EFFECTS: QualitySideEffectsConfig = { probes: [] };

const METHODS: readonly SideEffectHttpMethod[] = ['GET', 'HEAD'];
const DEFAULT_METHOD: SideEffectHttpMethod = 'GET';
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 120000;
const MAX_PROBES = 50;
const MAX_COMMAND_ARGS = 64;
const MAX_ARG_LENGTH = 4096;
const MAX_CONTAINS = 1024;
const MAX_NAME = 128;
const MIN_HTTP_STATUS = 100;
const MAX_HTTP_STATUS = 599;
const MIN_EXIT_CODE = 0;
const MAX_EXIT_CODE = 255;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function corrupt(message: string): never {
  throw new QualityInputError('QUALITY_CONFIG_CORRUPT', message);
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    corrupt(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    corrupt(`${name} must be a non-empty string`);
  }
  return value.trim();
}

function envNameOf(value: unknown, name: string): string {
  const name_ = stringOf(value, name);
  if (!ENV_NAME.test(name_)) {
    corrupt(`${name} must be an environment variable name, not a value or a secret`);
  }
  return name_;
}

function probeNameOf(value: unknown, name: string): string {
  const parsed = stringOf(value, name);
  if (parsed.length > MAX_NAME) corrupt(`${name} must be at most ${MAX_NAME} characters`);
  return parsed;
}

function integerOf(value: unknown, name: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    corrupt(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

function timeoutOf(value: unknown, name: string): number {
  if (value === undefined) return DEFAULT_TIMEOUT_MS;
  return integerOf(value, name, 1, MAX_TIMEOUT_MS);
}

function equalsOf(value: unknown, name: string): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  corrupt(`${name} must be a string, number or boolean`);
}

function jsonPathOf(value: unknown, name: string): SideEffectJsonPathExpect {
  const entry = objectOf(value, name);
  const path = stringOf(entry['path'], `${name}.path`);
  if (!isJsonPath(path)) {
    corrupt(`${name}.path must be a dotted or indexed JSON path such as items[0].status`);
  }
  return { path, equals: equalsOf(entry['equals'], `${name}.equals`) };
}

function httpExpectOf(value: unknown, name: string): SideEffectHttpExpect {
  const entry = value === undefined ? {} : objectOf(value, name);
  const status =
    entry['status'] === undefined
      ? null
      : integerOf(entry['status'], `${name}.status`, MIN_HTTP_STATUS, MAX_HTTP_STATUS);
  const jsonPath =
    entry['jsonPath'] === undefined ? null : jsonPathOf(entry['jsonPath'], `${name}.jsonPath`);
  if (status === null && jsonPath === null) {
    corrupt(`${name} must set status, jsonPath or both`);
  }
  return { status, jsonPath };
}

function commandExpectOf(value: unknown, name: string): SideEffectCommandExpect {
  const entry = value === undefined ? {} : objectOf(value, name);
  const exitCode =
    entry['exitCode'] === undefined
      ? null
      : integerOf(entry['exitCode'], `${name}.exitCode`, MIN_EXIT_CODE, MAX_EXIT_CODE);
  const stdoutJsonPath =
    entry['stdoutJsonPath'] === undefined
      ? null
      : jsonPathOf(entry['stdoutJsonPath'], `${name}.stdoutJsonPath`);
  const stdoutContains =
    entry['stdoutContains'] === undefined
      ? null
      : stringOf(entry['stdoutContains'], `${name}.stdoutContains`);
  if (stdoutContains !== null && stdoutContains.length > MAX_CONTAINS) {
    corrupt(`${name}.stdoutContains must be at most ${MAX_CONTAINS} characters`);
  }
  if (exitCode === null && stdoutJsonPath === null && stdoutContains === null) {
    corrupt(`${name} must set exitCode, stdoutJsonPath, stdoutContains or a combination`);
  }
  return { exitCode, stdoutJsonPath, stdoutContains };
}

function methodOf(value: unknown, name: string): SideEffectHttpMethod {
  const method = value === undefined ? DEFAULT_METHOD : stringOf(value, name).toUpperCase();
  if (!METHODS.includes(method as SideEffectHttpMethod)) {
    corrupt(`${name} must be GET or HEAD; a side-effect probe is read-only`);
  }
  return method as SideEffectHttpMethod;
}

function commandOf(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    corrupt(`${name} must be a non-empty argument array, not a shell string`);
  }
  if (value.length > MAX_COMMAND_ARGS) corrupt(`${name} must have at most ${MAX_COMMAND_ARGS}`);
  return value.map((argument, index) => {
    const parsed = stringOf(argument, `${name}[${index}]`);
    if (parsed.length > MAX_ARG_LENGTH) {
      corrupt(`${name}[${index}] must be at most ${MAX_ARG_LENGTH} characters`);
    }
    return parsed;
  });
}

function httpProbeOf(entry: Record<string, unknown>, name: string): SideEffectHttpProbe {
  return {
    kind: 'http',
    name: probeNameOf(entry['name'], `${name}.name`),
    urlEnv: envNameOf(entry['urlEnv'], `${name}.urlEnv`),
    method: methodOf(entry['method'], `${name}.method`),
    timeoutMs: timeoutOf(entry['timeoutMs'], `${name}.timeoutMs`),
    expect: httpExpectOf(entry['expect'], `${name}.expect`)
  };
}

function commandProbeOf(entry: Record<string, unknown>, name: string): SideEffectCommandProbe {
  return {
    kind: 'command',
    name: probeNameOf(entry['name'], `${name}.name`),
    command: commandOf(entry['command'], `${name}.command`),
    timeoutMs: timeoutOf(entry['timeoutMs'], `${name}.timeoutMs`),
    expect: commandExpectOf(entry['expect'], `${name}.expect`)
  };
}

function probeOf(raw: unknown, index: number): SideEffectProbe {
  const name = `sideEffects.probes[${index}]`;
  const entry = objectOf(raw, name);
  const kind = stringOf(entry['kind'], `${name}.kind`);
  if (kind === 'http') return httpProbeOf(entry, name);
  if (kind === 'command') return commandProbeOf(entry, name);
  corrupt(`${name}.kind must be http or command`);
}

function probesOf(value: unknown): SideEffectProbe[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) corrupt('sideEffects.probes must be an array');
  if (value.length > MAX_PROBES) corrupt(`sideEffects.probes must have at most ${MAX_PROBES}`);
  const probes = value.map((entry, index) => probeOf(entry, index));
  const seen = new Set<string>();
  for (const probe of probes) {
    if (seen.has(probe.name)) corrupt(`sideEffects.probes has a duplicate name: ${probe.name}`);
    seen.add(probe.name);
  }
  return probes;
}

export function parseSideEffects(value: unknown): QualitySideEffectsConfig {
  if (value === undefined) return DEFAULT_SIDE_EFFECTS;
  const root = objectOf(value, 'config.sideEffects');
  return { probes: probesOf(root['probes']) };
}
