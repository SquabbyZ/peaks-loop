/**
 * No-root-pollution hook check, split out of `hook-handle.ts` so the hook
 * entry module stays under the file-size cap while the tool-face branch is
 * wired in.
 */
import { isRootWrite } from '../audit/enforcers/no-root-pollution.js';
import { pluckString } from '../ide/hook-translator.js';

export type RootPollutionCheck =
  { readonly blocked: false } | { readonly blocked: true; readonly reason: string };

export function isFileWriteTool(toolName: string): boolean {
  return (
    toolName === 'Write' || toolName === 'Edit' || toolName === 'MultiEdit' || toolName === 'Create'
  );
}

/** Deny a Write/Edit whose target sits at the project root outside the allowlist. */
export function checkRootPollution(parsed: unknown, projectRoot: string): RootPollutionCheck {
  const filePath =
    pluckString(parsed, ['tool_input', 'file_path']) ??
    pluckString(parsed, ['toolInput', 'file_path']) ??
    pluckString(parsed, ['tool_input', 'path']) ??
    pluckString(parsed, ['toolInput', 'path']);
  if (typeof filePath !== 'string' || filePath.trim().length === 0) return { blocked: false };
  const rootCheck = isRootWrite({ projectRoot, filePath });
  if (rootCheck.allowed) return { blocked: false };
  return { blocked: true, reason: rootCheck.denyReason };
}
