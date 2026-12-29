/**
 * Edit-time format + lint report for the PostToolUse hook.
 *
 * Given the hook payload and the project root, it resolves the single edited
 * file, skips excluded paths, detects the project's OWN Prettier / ESLint
 * configuration and local binaries, formats the file in place, then lints it
 * (report only) and returns a report for the command layer to emit on stderr.
 * It never writes anywhere except the edited file, and tool trouble never
 * fails the edit.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

import { isInsidePath, normalizePath, stableRealPath } from '../../shared/path-utils.js';
import { loadPreferences } from '../preferences/preferences-service.js';
import {
  resolveLocalBinary,
  runCommand,
  type ResolvedCommand
} from '../slice/slice-check-runner.js';
import { formatPostEditReport, parseEslintFindings } from './post-edit-report.js';

const TOOL_TIMEOUT_MS = 10_000;

const PRETTIER_EXTENSIONS: ReadonlySet<string> = new Set([
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'jsonc',
  'css',
  'scss',
  'less',
  'md',
  'mdx',
  'html',
  'vue',
  'yaml',
  'yml'
]);

const ESLINT_EXTENSIONS: ReadonlySet<string> = new Set([
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs'
]);

export type PostEditAction = 'skip' | 'clean' | 'report';

export type PostEditResult = {
  readonly action: PostEditAction;
  readonly reason: string;
  readonly file: string;
  readonly formatted: boolean;
  readonly lintErrorCount: number;
  readonly report: string;
};

export type ProjectToolCommands = {
  readonly prettier: ResolvedCommand | null;
  readonly eslint: ResolvedCommand | null;
};

function skip(reason: string): PostEditResult {
  return { action: 'skip', reason, file: '', formatted: false, lintErrorCount: 0, report: '' };
}

/** The edited path from `tool_input.file_path`; other payload keys are ignored. */
export function readPayloadFilePath(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) return '';
  const input = (payload as Record<string, unknown>).tool_input;
  if (typeof input !== 'object' || input === null) return '';
  const filePath = (input as Record<string, unknown>).file_path;
  return typeof filePath === 'string' ? filePath.trim() : '';
}

/** The normalized project-relative path, or null when outside / equal to the root. */
function relativeToRoot(root: string, abs: string): string | null {
  if (!isInsidePath(abs, root)) return null;
  const rel = normalizePath(relative(root, abs));
  return rel.length > 0 ? rel : null;
}

/** `.peaks` and `node_modules` are not project source and are never touched. */
function isExcludedRelative(rel: string): boolean {
  return rel.split('/').some((segment) => segment === '.peaks' || segment === 'node_modules');
}

function isRegularFile(abs: string): boolean {
  try {
    return statSync(abs).isFile();
  } catch {
    return false;
  }
}

function canonicalPath(path: string): string {
  try {
    return stableRealPath(path);
  } catch {
    return '';
  }
}

function postEditEnabled(projectRoot: string): boolean {
  try {
    return loadPreferences(projectRoot).postEditHook !== false;
  } catch {
    return true;
  }
}

function readPackageJson(projectRoot: string): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function listProjectFiles(projectRoot: string): string[] {
  try {
    return readdirSync(projectRoot, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * Detect the project's OWN tools: a config file (or `package.json` field) AND a
 * project-local binary must both be present for a tool to be enabled.
 */
export function detectProjectTools(projectRoot: string): ProjectToolCommands {
  const entries = listProjectFiles(projectRoot);
  const pkg = entries.includes('package.json') ? readPackageJson(projectRoot) : {};
  const hasPrettierConfig =
    entries.some((name) => name.startsWith('prettier.config.') || name.startsWith('.prettierrc')) ||
    Object.prototype.hasOwnProperty.call(pkg, 'prettier');
  const hasEslintConfig =
    entries.some((name) => name.startsWith('.eslintrc') || name.startsWith('eslint.config.')) ||
    Object.prototype.hasOwnProperty.call(pkg, 'eslintConfig');
  return {
    prettier: hasPrettierConfig ? resolveLocalBinary(projectRoot, 'prettier') : null,
    eslint: hasEslintConfig ? resolveLocalBinary(projectRoot, 'eslint') : null
  };
}

function runPrettier(projectRoot: string, fileAbs: string, command: ResolvedCommand): boolean {
  let before: Buffer;
  try {
    before = readFileSync(fileAbs);
  } catch {
    return false;
  }
  const run = runCommand(
    command.command,
    [...command.args, '--write', fileAbs],
    projectRoot,
    TOOL_TIMEOUT_MS
  );
  if (run.exitCode === 0) return true;
  try {
    writeFileSync(fileAbs, before);
  } catch {
    return false;
  }
  return false;
}

function lintFile(
  projectRoot: string,
  fileAbs: string,
  command: ResolvedCommand,
  fileRel: string
): { readonly count: number; readonly report: string } | null {
  const run = runCommand(
    command.command,
    [...command.args, '--format', 'json', fileAbs],
    projectRoot,
    TOOL_TIMEOUT_MS
  );
  if (run.stdout.trim().length === 0) return null;
  const findings = parseEslintFindings(run.stdout);
  if (findings.length === 0) return null;
  return { count: findings.length, report: formatPostEditReport(fileRel, findings) };
}

type TargetResolution =
  | { readonly ok: true; readonly abs: string; readonly rel: string }
  | { readonly ok: false; readonly reason: string };

function validCanonicalTarget(projectRoot: string, abs: string): boolean {
  const canonicalRoot = canonicalPath(projectRoot);
  const canonicalFile = canonicalPath(abs);
  if (canonicalRoot.length === 0) return false;
  if (canonicalFile.length === 0) return false;
  const canonicalRel = relativeToRoot(canonicalRoot, canonicalFile);
  if (canonicalRel === null) return false;
  return !isExcludedRelative(canonicalRel);
}

function resolveEditedTarget(projectRoot: string, rawFilePath: string): TargetResolution {
  if (rawFilePath.length === 0) return { ok: false, reason: 'no-file-path' };
  const abs = resolve(projectRoot, rawFilePath);
  const rel = relativeToRoot(projectRoot, abs);
  if (rel === null) return { ok: false, reason: 'outside-project' };
  if (isExcludedRelative(rel)) return { ok: false, reason: 'excluded-path' };
  if (!isRegularFile(abs)) return { ok: false, reason: 'not-a-regular-file' };
  if (!validCanonicalTarget(projectRoot, abs)) return { ok: false, reason: 'outside-project' };
  return { ok: true, abs, rel };
}

function applyTools(
  projectRoot: string,
  target: { readonly abs: string; readonly rel: string },
  tools: ProjectToolCommands,
  applies: { readonly prettier: boolean; readonly eslint: boolean }
): PostEditResult {
  const prettierCommand = applies.prettier ? tools.prettier : null;
  const eslintCommand = applies.eslint ? tools.eslint : null;
  if (prettierCommand === null && eslintCommand === null) return skip('no-tool-configured');
  const formatted =
    prettierCommand !== null && runPrettier(projectRoot, target.abs, prettierCommand);
  if (eslintCommand !== null) {
    const lint = lintFile(projectRoot, target.abs, eslintCommand, target.rel);
    if (lint !== null) {
      return {
        action: 'report',
        reason: 'eslint-errors',
        file: target.rel,
        formatted,
        lintErrorCount: lint.count,
        report: lint.report
      };
    }
  }
  return {
    action: 'clean',
    reason: 'no-lint-errors',
    file: target.rel,
    formatted,
    lintErrorCount: 0,
    report: ''
  };
}

/** Resolve the edited file and run the project's own tools on it. Never throws. */
export function runPostEditHook(projectRootInput: string, payload: unknown): PostEditResult {
  const projectRoot = resolve(projectRootInput);
  const target = resolveEditedTarget(projectRoot, readPayloadFilePath(payload));
  if (!target.ok) return skip(target.reason);
  const extension = extname(target.abs).slice(1).toLowerCase();
  const prettierApplies = PRETTIER_EXTENSIONS.has(extension);
  const eslintApplies = ESLINT_EXTENSIONS.has(extension);
  if (!prettierApplies && !eslintApplies) return skip('unsupported-extension');
  if (!postEditEnabled(projectRoot)) return skip('disabled-by-preference');
  const tools = detectProjectTools(projectRoot);
  return applyTools(projectRoot, target, tools, {
    prettier: prettierApplies,
    eslint: eslintApplies
  });
}
