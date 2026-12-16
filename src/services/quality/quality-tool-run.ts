/**
 * The run path behind `peaks quality api|e2e|ui`.
 *
 * It resolves the tool version, refuses an external call without consent,
 * refuses stale evidence, spawns the package bin as an argument array, keeps
 * raw output on disk, and writes an evidence document that records the tool id
 * and version. A run never changes a check score or the release verdict.
 */

import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

import { writeEvidence, writeQualityFile } from './quality-evidence.js';
import { assertOptions, buildToolArgs } from './quality-tool-args.js';
import { readToolEvidence, toolEvidenceFreshness } from './quality-tool-evidence.js';
import { TOOL_ADAPTER_DEFINITIONS, toolDefinition } from './quality-tool-registry.js';
import {
  clipyEvidenceStem,
  clipyRunIsLocal,
  clipyScreenMeta,
  toolFailureReasonCode,
  toolOutputFileNames
} from './quality-screen-evidence.js';
import {
  defaultToolProbeDependencies,
  resolvePackageRoot,
  resolveToolVersion
} from './quality-tool-probe.js';
import {
  QUALITY_TOOL_RUN_SCHEMA,
  type QualityToolDefinition,
  type ScreenRunMeta,
  type ToolAdapterId,
  type ToolProcessRunner,
  type ToolProbeDependencies,
  type ToolProbeResult,
  type ToolRunOptions,
  type ToolRunReport,
  type ToolRunStatus
} from './quality-tool-types.js';

const SNIPPET_MAX = 300;
const REDACTED = '[redacted]';

export type ToolRunDependencies = {
  readonly probe?: ToolProbeDependencies;
  readonly runner?: ToolProcessRunner;
};

type RunContext = {
  readonly projectRoot: string;
  readonly tool: { readonly id: ToolAdapterId; readonly version: string | null };
  readonly evidenceStem: string;
  readonly screen: ScreenRunMeta | null;
  readonly startedAt: string;
  readonly now: () => string;
};

export type BinResolution =
  { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string };

export const defaultRunner: ToolProcessRunner = (input) => {
  const run = spawnSync(input.executable, [...input.args], {
    cwd: input.cwd,
    encoding: 'utf8',
    timeout: input.timeoutMs,
    windowsHide: true,
    ...(input.env === undefined ? {} : { env: input.env })
  });
  return Promise.resolve({
    exitCode: run.status,
    stdout: run.stdout ?? '',
    stderr: run.stderr ?? run.error?.message ?? ''
  });
};

/** Resolve a tool's package-relative bin, or the reason it is unavailable. */
export function resolveToolBin(id: ToolAdapterId, projectRoot?: string): BinResolution {
  const definition = toolDefinition(id);
  if (definition.packageName === undefined || definition.bin === undefined) {
    return { ok: false, reason: `${id} has no package bin` };
  }
  const root = resolvePackageRoot(definition.packageName, projectRoot);
  if (!root.ok) return { ok: false, reason: root.reason };
  return { ok: true, path: join(root.dir, definition.bin) };
}

function redactSnippet(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim();
  const redacted = single
    .replace(/(bearer\s+)[A-Za-z0-9._-]+/gi, `$1${REDACTED}`)
    .replace(/((?:token|key|secret|password)=)[^&\s]+/gi, `$1${REDACTED}`)
    .replace(/clipy_sk_[A-Za-z0-9_-]+/gi, REDACTED);
  return redacted.length > SNIPPET_MAX ? `${redacted.slice(0, SNIPPET_MAX)}…` : redacted;
}

type FinishInput = RunContext & {
  readonly status: ToolRunStatus;
  readonly exitCode: number | null;
  readonly reasonCode: string | null;
  readonly message: string;
  readonly outputPath: string | null;
};

function finish(input: FinishInput): ToolRunReport {
  const body = {
    schemaVersion: QUALITY_TOOL_RUN_SCHEMA,
    tool: input.tool,
    ...(input.screen === null ? {} : { screen: input.screen }),
    status: input.status,
    exitCode: input.exitCode,
    reasonCode: input.reasonCode,
    message: input.message,
    outputPath: input.outputPath,
    startedAt: input.startedAt,
    finishedAt: input.now()
  } as const;
  const screenLine =
    input.screen === null
      ? []
      : [`- screen: ${input.screen.action} ${input.screen.subject ?? ''}`.trimEnd()];
  const markdown = [
    `# Tool run — ${input.tool.id}`,
    '',
    `- tool: ${input.tool.id} ${input.tool.version ?? '(version unknown)'}`,
    ...screenLine,
    `- status: ${input.status}`,
    `- exit: ${input.exitCode === null ? 'none' : String(input.exitCode)}`,
    `- output: ${input.outputPath ?? '(none)'}`,
    '',
    input.message
  ].join('\n');
  const written = writeEvidence(input.projectRoot, input.evidenceStem, body, markdown);
  return { ...body, evidencePath: written.jsonPath };
}

function blockedReport(input: {
  readonly context: RunContext;
  readonly status: ToolRunStatus;
  readonly reasonCode: string | null;
  readonly message: string;
  readonly outputPath?: string | null;
}): ToolRunReport {
  return finish({
    ...input.context,
    status: input.status,
    exitCode: null,
    reasonCode: input.reasonCode,
    message: input.message,
    outputPath: input.outputPath ?? null
  });
}

function authorizationReport(input: {
  readonly context: RunContext;
  readonly definition: QualityToolDefinition;
  readonly version: ToolProbeResult;
  readonly external: boolean;
  readonly allowExternal: boolean | undefined;
}): ToolRunReport | null {
  if (!input.version.ok) {
    return blockedReport({
      context: input.context,
      status: 'not-run',
      reasonCode: 'QUALITY_TOOL_MISSING',
      message: `${input.definition.label} is unavailable: ${input.version.reason}. ${input.definition.remediation}`
    });
  }
  if (input.external && input.allowExternal !== true) {
    return blockedReport({
      context: input.context,
      status: 'blocked',
      reasonCode: 'QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED',
      message: `${input.definition.label} makes external model or cloud calls; they stay opt-in — ask the person before passing --allow-external`
    });
  }
  return null;
}

function reuseReport(context: RunContext, reuse: string): ToolRunReport {
  const stored = readToolEvidence(context.projectRoot, reuse);
  if (!stored.ok) {
    return blockedReport({
      context,
      status: 'not-run',
      reasonCode: 'QUALITY_TOOL_EVIDENCE_INVALID',
      message: stored.reason,
      outputPath: reuse
    });
  }
  const freshness = toolEvidenceFreshness(stored.tool, context.tool);
  if (freshness === 'fresh') {
    return blockedReport({
      context,
      status: 'pass',
      reasonCode: null,
      message: `existing evidence is current for ${context.tool.id}@${context.tool.version ?? 'unknown'}`,
      outputPath: reuse
    });
  }
  const message =
    freshness === 'stale'
      ? `stored evidence was recorded by ${String(stored.tool.id)}@${String(stored.tool.version)}; the current tool is ${context.tool.id}@${context.tool.version ?? 'unknown'} — re-run it`
      : 'stored evidence carries no tool id and version, so it cannot be shown to be current';
  return blockedReport({
    context,
    status: 'not-run',
    reasonCode: 'QUALITY_TOOL_EVIDENCE_STALE',
    message,
    outputPath: reuse
  });
}

async function executeRun(input: {
  readonly id: ToolAdapterId;
  readonly context: RunContext;
  readonly definition: QualityToolDefinition;
  readonly options: ToolRunOptions;
  readonly runner: ToolProcessRunner;
}): Promise<ToolRunReport> {
  const args = buildToolArgs(input.id, input.context.projectRoot, input.options);
  const bin = resolveToolBin(input.id, input.context.projectRoot);
  if (!bin.ok) {
    return blockedReport({
      context: input.context,
      status: 'not-run',
      reasonCode: 'QUALITY_TOOL_BIN_MISSING',
      message: `${input.definition.label} binary is unavailable: ${bin.reason}. ${input.definition.remediation}`
    });
  }
  const adapter = TOOL_ADAPTER_DEFINITIONS[input.id];
  const result = await input.runner({
    executable: process.execPath,
    args: [bin.path, ...args],
    cwd: resolve(input.context.projectRoot),
    timeoutMs: adapter.timeoutMs
  });
  const names = toolOutputFileNames(input.id, input.options);
  const stdoutPath =
    result.stdout.length > 0
      ? writeQualityFile(input.context.projectRoot, names.stdout, result.stdout)
      : null;
  if (result.stderr.length > 0) {
    writeQualityFile(input.context.projectRoot, names.stderr, result.stderr);
  }
  const passed = result.exitCode === 0;
  const failureCode = passed ? null : toolFailureReasonCode(input.id, result);
  const failureMessage =
    failureCode === 'QUALITY_SCREEN_AUTH_REQUIRED'
      ? 'Clipy needs a signed-in session on this machine; sign in or configure its credential, then re-run'
      : `${input.definition.label} exited ${String(result.exitCode)}: ${redactSnippet(result.stderr || result.stdout)}`;
  return finish({
    ...input.context,
    status: passed ? 'pass' : 'blocked',
    exitCode: result.exitCode,
    reasonCode: failureCode,
    message: passed ? `${input.definition.label} ran successfully` : failureMessage,
    outputPath: stdoutPath
  });
}

export async function runQualityTool(input: {
  readonly id: ToolAdapterId;
  readonly projectRoot: string;
  readonly options: ToolRunOptions;
  readonly dependencies?: ToolRunDependencies;
}): Promise<ToolRunReport> {
  assertOptions(input.id, input.options);
  const probe = input.dependencies?.probe ?? defaultToolProbeDependencies(input.projectRoot);
  const runner = input.dependencies?.runner ?? defaultRunner;
  const definition = toolDefinition(input.id);
  const version = resolveToolVersion(definition, probe);
  const context: RunContext = {
    projectRoot: input.projectRoot,
    tool: { id: input.id, version: version.ok ? version.version : null },
    evidenceStem: input.id === 'clipy' ? clipyEvidenceStem(input.options) : `tool-${input.id}`,
    screen: input.id === 'clipy' ? clipyScreenMeta(input.options) : null,
    startedAt: probe.now(),
    now: probe.now
  };
  const requiresConsent =
    TOOL_ADAPTER_DEFINITIONS[input.id].external && !clipyRunIsLocal(input.id, input.options);
  const authorization = authorizationReport({
    context,
    definition,
    version,
    external: requiresConsent,
    allowExternal: input.options.allowExternal
  });
  if (authorization !== null) return authorization;
  if (input.options.reuse !== undefined) return reuseReport(context, input.options.reuse);
  return executeRun({ id: input.id, context, definition, options: input.options, runner });
}
