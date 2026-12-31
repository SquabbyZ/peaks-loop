// src/services/exec/exec-manifest.ts
//
// Validates a `peaks exec` manifest and normalizes it into the plan shared by
// the Go runner and the Node fallback. Every path and timeout is resolved once,
// at this boundary, so both runners execute the same normalized task list.

import { statSync } from 'node:fs';
import { resolve } from 'node:path';

import { isInsidePath } from '../../shared/path-utils.js';
import { findNearestPeaksRoot } from './exec-project-root.js';
import { normalizeArgvDetailed } from './exec-windows-argv.js';
import {
  EXEC_DEFAULT_TIMEOUT_MS,
  EXEC_MAX_JOBS,
  EXEC_MAX_TASKS,
  EXEC_SCHEMA_VERSION,
  ExecInputError,
  type ExecTaskPlan
} from './exec-types.js';

const TASK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_TIMEOUT_MS = 86_400_000;
const MAX_SERIAL_GROUP_LENGTH = 64;
const MAX_ENV_ENTRIES = 64;
const MAX_ARG_COUNT = 256;

type UnknownRecord = Record<string, unknown>;

function invalid(message: string, nextActions?: readonly string[]): ExecInputError {
  return new ExecInputError('EXEC_MANIFEST_INVALID', message, nextActions);
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(
  record: UnknownRecord,
  key: string,
  context: string
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalid(`${context}.${key} must be a non-empty string`);
  }
  return value;
}

function readJobs(record: UnknownRecord, override?: number): number | undefined {
  const raw = record['jobs'];
  if (raw === undefined) return override;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > EXEC_MAX_JOBS) {
    throw invalid(`jobs must be an integer from 1 to ${String(EXEC_MAX_JOBS)}`);
  }
  return override ?? raw;
}

function readArgv(record: UnknownRecord, context: string): string[] {
  const raw = record['argv'];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ARG_COUNT) {
    throw invalid(`${context}.argv must be an array of 1 to ${String(MAX_ARG_COUNT)} strings`);
  }
  const argv: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') throw invalid(`${context}.argv must contain only strings`);
    argv.push(item);
  }
  const command = argv[0];
  if (command === undefined || command.trim().length === 0) {
    throw invalid(`${context}.argv[0] must be non-empty`);
  }
  return argv;
}

function readTimeoutMs(record: UnknownRecord, context: string): number {
  const raw = record['timeoutMs'];
  if (raw === undefined) return EXEC_DEFAULT_TIMEOUT_MS;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > MAX_TIMEOUT_MS) {
    throw invalid(`${context}.timeoutMs must be an integer from 1 to ${String(MAX_TIMEOUT_MS)}`);
  }
  return raw;
}

function readSerialGroup(record: UnknownRecord, context: string): string | undefined {
  const group = readOptionalString(record, 'serialGroup', context);
  if (group !== undefined && group.length > MAX_SERIAL_GROUP_LENGTH) {
    throw invalid(
      `${context}.serialGroup must be at most ${String(MAX_SERIAL_GROUP_LENGTH)} chars`
    );
  }
  return group;
}

function readEnv(record: UnknownRecord, context: string): Record<string, string> | undefined {
  const raw = record['env'];
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw invalid(`${context}.env must be an object of string values`);
  const entries = Object.entries(raw);
  if (entries.length > MAX_ENV_ENTRIES) {
    throw invalid(`${context}.env has more than ${String(MAX_ENV_ENTRIES)} entries`);
  }
  const env: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (key.length === 0 || key.includes('=') || key.includes('\0')) {
      throw invalid(`${context}.env has an invalid key`);
    }
    if (typeof value !== 'string' || value.includes('\0')) {
      throw invalid(`${context}.env.${key} must be a string without NUL`);
    }
    env[key] = value;
  }
  return env;
}

function outsideRootError(candidate: string, projectRoot: string, context: string): ExecInputError {
  const hintRoot = findNearestPeaksRoot(candidate);
  if (hintRoot === null || resolve(hintRoot) === resolve(projectRoot)) {
    return invalid(`${context}.cwd must stay inside the project root`);
  }
  return invalid(
    `${context}.cwd must stay inside the project root; it is inside project "${hintRoot}". Run peaks exec --project ${hintRoot} … to target that project.`,
    [
      `Re-run with \`peaks exec --project ${hintRoot} --manifest <file> …\` to use that project root.`
    ]
  );
}

function resolveTaskCwd(raw: string | undefined, projectRoot: string, context: string): string {
  const candidate = raw === undefined ? projectRoot : resolve(projectRoot, raw);
  if (!isInsidePath(candidate, projectRoot)) {
    throw outsideRootError(candidate, projectRoot, context);
  }
  let isDirectory: boolean;
  try {
    isDirectory = statSync(candidate).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) throw invalid(`${context}.cwd is not an existing directory: ${candidate}`);
  return candidate;
}

function parseTask(raw: unknown, index: number, projectRoot: string): ExecTaskPlan {
  const context = `tasks[${String(index)}]`;
  if (!isRecord(raw)) throw invalid(`${context} must be an object`);
  const id = raw['id'];
  if (typeof id !== 'string' || !TASK_ID_PATTERN.test(id)) {
    throw invalid(`${context}.id must match ${String(TASK_ID_PATTERN)}`);
  }
  const rawCwd = raw['cwd'];
  if (rawCwd !== undefined && typeof rawCwd !== 'string') {
    throw invalid(`${context}.cwd must be a string`);
  }
  const cwd = resolveTaskCwd(rawCwd, projectRoot, context);
  const env = readEnv(raw, context);
  const normalized = normalizeArgvDetailed(readArgv(raw, context), cwd, env);
  const serialGroup = readSerialGroup(raw, context);
  return {
    id,
    cwd,
    argv: normalized.argv,
    timeoutMs: readTimeoutMs(raw, context),
    ...(serialGroup === undefined ? {} : { serialGroup }),
    ...(env === undefined ? {} : { env }),
    ...(normalized.windowsCmdLine === undefined
      ? {}
      : { windowsCmdLine: normalized.windowsCmdLine })
  };
}

function ensureUniqueIds(tasks: readonly ExecTaskPlan[]): void {
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.id)) throw invalid(`duplicate task id: ${task.id}`);
    seen.add(task.id);
  }
}

export function parseExecManifest(
  text: string,
  projectRoot: string,
  options?: { readonly jobs?: number }
): { readonly jobs: number | undefined; readonly tasks: readonly ExecTaskPlan[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw invalid(
      `manifest is not valid JSON: ${error instanceof Error ? error.message : 'parse failed'}`
    );
  }
  if (!isRecord(raw)) throw invalid('manifest must be a JSON object');
  if (raw['schemaVersion'] !== EXEC_SCHEMA_VERSION) {
    throw invalid(`manifest.schemaVersion must be ${String(EXEC_SCHEMA_VERSION)}`);
  }
  const rawTasks = raw['tasks'];
  if (!Array.isArray(rawTasks) || rawTasks.length === 0 || rawTasks.length > EXEC_MAX_TASKS) {
    throw invalid(`manifest.tasks must contain 1 to ${String(EXEC_MAX_TASKS)} tasks`);
  }
  const tasks = rawTasks.map((task, index) => parseTask(task, index, projectRoot));
  ensureUniqueIds(tasks);
  return { jobs: readJobs(raw, options?.jobs), tasks };
}
