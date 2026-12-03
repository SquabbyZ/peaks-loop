/**
 * Shared plumbing for the read-only Feishu service: dependency injection,
 * executable resolution, one invoke helper, and failure mapping.
 */
import { cliResolutionFailure, mapLarkFailure, type FeishuFailure } from './feishu-errors.js';
import { resolveLarkCli, type LarkCliResolution } from './lark-cli-resolution.js';
import { runLarkCli, type RunLarkCliFn, type RunLarkCliResult } from './lark-cli-run.js';

export type FeishuDeps = {
  readonly resolver?: (() => LarkCliResolution) | undefined;
  readonly runner?: RunLarkCliFn | undefined;
  readonly platform?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly timeoutMs?: number | undefined;
};

export type Executable = { readonly ok: true; readonly path: string };
type ExecutableResolution = Executable | FeishuFailure;

export function resolveExecutable(deps: FeishuDeps): ExecutableResolution {
  const resolver =
    deps.resolver ?? (() => resolveLarkCli({ platform: deps.platform, env: deps.env }));
  const resolution = resolver();
  return resolution.ok
    ? { ok: true, path: resolution.executablePath }
    : cliResolutionFailure(resolution);
}

export function invokeWithTimeout(
  deps: FeishuDeps,
  executablePath: string,
  args: readonly string[],
  timeoutMs: number | undefined
): Promise<RunLarkCliResult> {
  const runner = deps.runner ?? runLarkCli;
  return runner({ executable: executablePath, args, timeoutMs });
}

export function invoke(
  deps: FeishuDeps,
  executablePath: string,
  args: readonly string[]
): Promise<RunLarkCliResult> {
  return invokeWithTimeout(deps, executablePath, args, deps.timeoutMs);
}

export function mapped(input: RunLarkCliResult, executablePath: string): FeishuFailure {
  return mapLarkFailure({ ...input, executablePath });
}
