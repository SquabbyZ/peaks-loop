/**
 * Resolve the two project roots the code gate judges against.
 *
 * The named root is the caller's explicit `--project`, else the hook
 * payload's top-level `cwd`, else the process cwd. The canonical root is the
 * enclosing peaks workspace when one exists (a nested git sub-app in a
 * multi-repo workspace must keep reading the workspace's session and leases),
 * else the repository root the CLI already resolves.
 */

import { resolve } from 'node:path';

import { findPeaksWorkspaceRoot } from '../../services/config/config-safety.js';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { readToolCallCwd } from '../../services/hooks/hook-payload-cwd.js';

export function resolveGateRoots(
  projectOption: string | undefined,
  payload: Readonly<Record<string, unknown>>
): { readonly namedRoot: string; readonly canonicalRoot: string } {
  const projectArg =
    typeof projectOption === 'string' && projectOption.trim().length > 0 ? projectOption : null;
  const namedRoot = resolve(projectArg ?? readToolCallCwd(payload) ?? process.cwd());
  const canonicalRoot = findPeaksWorkspaceRoot(namedRoot) ?? resolveCanonicalProjectRoot(namedRoot);
  return { namedRoot, canonicalRoot };
}
