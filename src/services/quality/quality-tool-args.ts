/**
 * Option validation and argv construction for the quality tool adapters.
 *
 * Every path stays inside the project root, numbers are positive integers, and
 * only the adapter's allow-listed keys reach a command line. The command is
 * always an argument array, never a shell string.
 */

import { join, resolve } from 'node:path';

import { isInsidePath } from '../../shared/path-utils.js';
import { qualityDir } from './quality-evidence.js';
import { assertClipyScreenOptions, buildClipyScreenArgs } from './quality-screen-args.js';
import { TOOL_ADAPTER_DEFINITIONS } from './quality-tool-registry.js';
import { QualityInputError } from './quality-types.js';
import type { ToolAdapterId, ToolRunOptions } from './quality-tool-types.js';

const COMMON_OPTIONS = ['allowExternal', 'reuse'] as const;

export function assertOptions(id: ToolAdapterId, options: ToolRunOptions): void {
  const adapter = TOOL_ADAPTER_DEFINITIONS[id];
  const present = Object.keys(options).filter(
    (key) => !COMMON_OPTIONS.includes(key as (typeof COMMON_OPTIONS)[number])
  );
  const unsupported = present.find((key) => !adapter.allowedOptions.includes(key));
  if (unsupported !== undefined) {
    throw new QualityInputError(
      'QUALITY_TOOL_OPTION_UNSUPPORTED',
      `${unsupported} is not supported by the ${id} wrapper`
    );
  }
  for (const key of adapter.requiredOptions) {
    if (options[key as keyof ToolRunOptions] === undefined) {
      throw new QualityInputError(
        'QUALITY_TOOL_OPTION_REQUIRED',
        `${key} is required by the ${id} wrapper`
      );
    }
  }
  if (id === 'clipy') assertClipyScreenOptions(options);
}

function requiredOption(value: string | undefined, flag: string): string {
  if (value === undefined || value.length === 0) {
    throw new QualityInputError('QUALITY_TOOL_OPTION_REQUIRED', `${flag} is required`);
  }
  return value;
}

/** A project-contained absolute path; a `..` escape is refused. */
export function projectPath(projectRoot: string, value: string, flag: string): string {
  const root = resolve(projectRoot);
  const absolute = resolve(root, value);
  if (!isInsidePath(absolute, root)) {
    throw new QualityInputError('QUALITY_TOOL_PATH_UNSAFE', `${flag} must stay inside the project`);
  }
  return absolute;
}

function positiveInteger(value: number | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1) {
    throw new QualityInputError(
      'QUALITY_TOOL_OPTION_INVALID',
      `${flag} must be a positive integer`
    );
  }
  return value;
}

function hoppscotchArgs(projectRoot: string, options: ToolRunOptions): string[] {
  const collection = requiredOption(options.collection, '--collection');
  const args = ['test', projectPath(projectRoot, collection, '--collection')];
  if (options.env !== undefined) {
    args.push('-e', projectPath(projectRoot, options.env, '--env'));
  }
  if (options.junit !== undefined) {
    args.push('--reporter-junit', projectPath(projectRoot, options.junit, '--junit'));
  }
  const delay = positiveInteger(options.delayMs, '--delay');
  if (delay !== undefined) args.push('--delay', String(delay));
  const iterations = positiveInteger(options.iterations, '--iterations');
  if (iterations !== undefined) args.push('--iteration-count', String(iterations));
  return args;
}

function e2eArgs(projectRoot: string, options: ToolRunOptions): string[] {
  const files = (options.files ?? []).map((file) => projectPath(projectRoot, file, '--files'));
  const args = ['run', ...files];
  if (options.config !== undefined) {
    args.push('--config', projectPath(projectRoot, options.config, '--config'));
  }
  if (options.grep !== undefined) args.push('--grep', options.grep);
  if (options.tag !== undefined) args.push('--tag', options.tag);
  if (options.headed === true) args.push('--headed');
  return args;
}

function midsceneArgs(projectRoot: string, options: ToolRunOptions): string[] {
  const input = requiredOption(options.input, '--input');
  const args = [projectPath(projectRoot, input, '--input')];
  if (options.config !== undefined) {
    args.push('--config', projectPath(projectRoot, options.config, '--config'));
  }
  const resultDir =
    options.resultDir !== undefined ? options.resultDir : join(qualityDir(projectRoot), 'midscene');
  args.push('--result-dir', projectPath(projectRoot, resultDir, '--result-dir'));
  if (options.reporter !== undefined) args.push('--reporter', options.reporter);
  return args;
}

export function buildToolArgs(
  id: ToolAdapterId,
  projectRoot: string,
  options: ToolRunOptions
): string[] {
  if (id === 'hoppscotch') return hoppscotchArgs(projectRoot, options);
  if (id === 'e2e') return e2eArgs(projectRoot, options);
  if (id === 'clipy') return buildClipyScreenArgs(projectRoot, options);
  return midsceneArgs(projectRoot, options);
}
