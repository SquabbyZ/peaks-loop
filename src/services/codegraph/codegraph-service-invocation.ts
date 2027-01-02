// src/services/codegraph/codegraph-service-invocation.ts
//
// The invocation half of `codegraph-service.ts`: the subcommand / option
// allow-lists, the validation that turns a caller's options into exactly the
// argv upstream receives, and the canonical `--project` resolution.
// `codegraph-service.ts` re-exports this module's public surface, so every
// existing import site keeps resolving unchanged.
//
// `PEAKS_CODEGRAPH_BIN` overrides only the script path in `args[0]` (read at
// invocation time): a test seam for the spawned binary. `executable` stays
// `process.execPath`, and `resolveCodegraphUpstreamLayout()` is untouched so
// the in-process module oracles and the doctor probe keep reading the install.

import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { defaultCodegraphProcessRunner } from './codegraph-process-runner.js';
import { resolveCodegraphUpstreamLayout } from './codegraph-upstream-layout.js';
import { resolveCodegraphProjectRoot, resolveProjectRoot } from './codegraph-service-paths.js';

const CODEGRAPH_PACKAGE_NAME = '@colbymchenry/codegraph';
const CODEGRAPH_PACKAGE_VERSION = '1.6.7';
const CODEGRAPH_EXECUTABLE = process.execPath;
const CODEGRAPH_BIN_ENV_OVERRIDE = 'PEAKS_CODEGRAPH_BIN';
const POSITIONAL_ARGUMENT_PREFIX = '-';
const ALLOWED_SUBCOMMANDS = [
  'status',
  'init',
  'index',
  'query',
  'files',
  'context',
  'affected'
] as const;
const COMMON_OPTION_KEYS = ['subcommand', 'project'] as const;
const ALLOWED_OPTIONS_BY_SUBCOMMAND = {
  status: [],
  // peaks-loop passes upstream `init` NO flags. The `--yes` we used to
  // whitelist was forwarded verbatim and rejected with
  // CODEGRAPH_COMMAND_FAILED — and init never prompts, so there was nothing
  // for it to answer. 1.6.2 added `-y, --yes` for a prompt that still does
  // not exist, which changes nothing: it stays unwhitelisted.
  init: [],
  index: ['force', 'quiet'],
  query: ['search', 'json', 'limit'],
  files: ['json', 'maxDepth'],
  context: ['task'],
  affected: ['files', 'json']
} as const satisfies Record<CodegraphSubcommand, readonly string[]>;

type CodegraphSubcommand = (typeof ALLOWED_SUBCOMMANDS)[number];
type NumericFlagName = 'limit' | 'maxDepth';

type BaseCodegraphInvocationOptions = {
  subcommand: CodegraphSubcommand;
  project: string;
  search?: string;
  files?: string[];
  json?: boolean;
  quiet?: boolean;
  force?: boolean;
  limit?: number;
  maxDepth?: number;
};

type ContextCodegraphInvocationOptions = Omit<BaseCodegraphInvocationOptions, 'subcommand'> & {
  subcommand: 'context';
  task: string;
};

type NonContextCodegraphInvocationOptions = BaseCodegraphInvocationOptions & {
  subcommand: Exclude<CodegraphSubcommand, 'context'>;
  task?: never;
};

export type CodegraphInvocationOptions =
  ContextCodegraphInvocationOptions | NonContextCodegraphInvocationOptions;

export type CodegraphInvocation = {
  executable: typeof CODEGRAPH_EXECUTABLE;
  args: string[];
  cwd: string;
  packageName: typeof CODEGRAPH_PACKAGE_NAME;
  packageVersion: typeof CODEGRAPH_PACKAGE_VERSION;
  subcommand: CodegraphSubcommand;
};

export type CodegraphExecutionResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type CodegraphProcessRunner = (
  invocation: CodegraphInvocation
) => Promise<CodegraphExecutionResult>;

// Upstream's on-disk layout is owned by `codegraph-upstream-layout.ts` — the
// same resolver the two module oracles and the doctor's probe read, so none
// of the four can disagree about which install it is reading. The env override
// is read here, per invocation, so a test can toggle it after import.
function resolveCodegraphBinaryPath(): string {
  const override = process.env[CODEGRAPH_BIN_ENV_OVERRIDE]?.trim();

  if (override !== undefined && override.length > 0) {
    return override;
  }

  return resolveCodegraphUpstreamLayout().binaryPath;
}

function assertSupportedSubcommand(subcommand: string): asserts subcommand is CodegraphSubcommand {
  if (!ALLOWED_SUBCOMMANDS.includes(subcommand as CodegraphSubcommand)) {
    throw new Error(`Unsupported codegraph subcommand: ${subcommand}`);
  }
}

function assertPositiveInteger(value: number | undefined, flagName: NumericFlagName): void {
  if (value === undefined) {
    return;
  }

  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${flagName} must be a positive integer`);
  }
}

function assertPositionalArgument(value: string, argumentName: string): void {
  if (value.startsWith(POSITIONAL_ARGUMENT_PREFIX)) {
    throw new Error(`${argumentName} must not start with -`);
  }
}

function assertSupportedOptions(options: CodegraphInvocationOptions): void {
  const allowedOptions = new Set<string>(ALLOWED_OPTIONS_BY_SUBCOMMAND[options.subcommand]);
  const presentOptionKeys = Object.keys(options).filter(
    (key) => !COMMON_OPTION_KEYS.includes(key as (typeof COMMON_OPTION_KEYS)[number])
  );
  const unsupportedOption = presentOptionKeys.find((key) => !allowedOptions.has(key));

  if (unsupportedOption) {
    throw new Error(`Unsupported option ${unsupportedOption} for codegraph ${options.subcommand}`);
  }
}

function assertRequiredOptions(options: CodegraphInvocationOptions): void {
  if (options.subcommand === 'query' && (!options.search || options.search.trim() === '')) {
    throw new Error('search must be non-empty');
  }

  if (options.subcommand === 'query' && options.search) {
    assertPositionalArgument(options.search, 'search');
  }

  if (options.subcommand === 'context') {
    assertPositionalArgument(options.task, 'task');
  }
}

function assertInsideProject(
  projectRoot: string,
  absolutePath: string,
  allowProjectRoot: boolean
): void {
  const relativePath = relative(projectRoot, absolutePath);

  if (
    (!allowProjectRoot && relativePath === '') ||
    relativePath.startsWith('..') ||
    isAbsolute(relativePath)
  ) {
    throw new Error('Affected files must stay inside the project');
  }
}

function resolveExistingBoundary(absoluteFilePath: string): string {
  if (existsSync(absoluteFilePath)) {
    return absoluteFilePath;
  }

  let currentPath = dirname(absoluteFilePath);

  while (!existsSync(currentPath)) {
    const parentPath = dirname(currentPath);

    currentPath = parentPath;
  }

  return currentPath;
}

function normalizeProjectRelativeFile(projectRoot: string, file: string): string {
  assertPositionalArgument(file, 'Affected files');
  const absoluteFilePath = resolve(projectRoot, file);
  assertInsideProject(projectRoot, absoluteFilePath, false);
  const realBoundary = realpathSync.native(resolveExistingBoundary(absoluteFilePath));
  assertInsideProject(projectRoot, realBoundary, true);

  return relative(projectRoot, absoluteFilePath).split(sep).join('/');
}

function buildAffectedFileArgs(projectRoot: string, files: string[] | undefined): string[] {
  if (!files || files.length < 1) {
    throw new Error('affected requires at least one file');
  }

  return files.map((file) => normalizeProjectRelativeFile(projectRoot, file));
}

// The positional arguments of a subcommand, in the order upstream receives
// them. Split out of `buildCommandArgs` so no single function carries the
// whole option matrix.
function buildSubcommandArgs(options: CodegraphInvocationOptions, projectRoot: string): string[] {
  if (options.subcommand === 'query' && options.search) {
    return [options.search];
  }

  if (options.subcommand === 'context') {
    if (options.task.trim() === '') {
      throw new Error('task must be non-empty');
    }

    return [options.task];
  }

  if (options.subcommand === 'affected') {
    return buildAffectedFileArgs(projectRoot, options.files);
  }

  return [];
}

// The boolean and numeric flags, in their documented order.
function buildFlagArgs(options: CodegraphInvocationOptions): string[] {
  const args: string[] = [];

  if (options.force === true) {
    args.push('--force');
  }

  if (options.json === true) {
    args.push('--json');
  }

  if (options.quiet === true) {
    args.push('--quiet');
  }

  if (options.limit !== undefined) {
    args.push('--limit', String(options.limit));
  }

  if (options.maxDepth !== undefined) {
    args.push('--max-depth', String(options.maxDepth));
  }

  return args;
}

function buildCommandArgs(options: CodegraphInvocationOptions, projectRoot: string): string[] {
  return [
    resolveCodegraphBinaryPath(),
    options.subcommand,
    ...buildSubcommandArgs(options, projectRoot),
    ...buildFlagArgs(options)
  ];
}

export function createCodegraphInvocation(
  options: CodegraphInvocationOptions
): CodegraphInvocation {
  assertSupportedSubcommand(options.subcommand);
  const projectRoot = resolveProjectRoot(options.project);
  // Spawn the upstream binary with the project root as cwd so its
  // default `.codegraph/` discovery reads `<projectRoot>/.codegraph/`.
  const location = resolveCodegraphProjectRoot(projectRoot);

  assertSupportedOptions(options);
  assertRequiredOptions(options);
  assertPositiveInteger(options.limit, 'limit');
  assertPositiveInteger(options.maxDepth, 'maxDepth');

  return {
    executable: CODEGRAPH_EXECUTABLE,
    args: buildCommandArgs(options, projectRoot),
    cwd: location.cwd,
    packageName: CODEGRAPH_PACKAGE_NAME,
    packageVersion: CODEGRAPH_PACKAGE_VERSION,
    subcommand: options.subcommand
  };
}

export async function executeCodegraphInvocation(
  invocation: CodegraphInvocation,
  runner: CodegraphProcessRunner = defaultCodegraphProcessRunner
): Promise<CodegraphExecutionResult> {
  return runner(invocation);
}
