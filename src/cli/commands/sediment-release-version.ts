// src/cli/commands/sediment-release-version.ts
//
// The shared `--version` resolver for the sediment release verbs. It lives in
// its own module so `sediment-release-commands.ts` stays under the source
// file cap; behavior is identical to the in-file copy it replaced.

import type { ParsedFlags } from './sediment-argv-flags.js';

/** A version token the global `--version` swallow may have left behind. */
const VERSION_TOKEN_RE = /^\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?$/;

/**
 * Resolve `--version` for the release verbs.
 *
 * WHY THE POSITIONAL FALLBACK EXISTS. `src/cli/program.ts` declares
 * `-v, --version` on the ROOT command. Commander's default (non-positional)
 * option parsing recognises a parent's options ANYWHERE on the line, so the
 * root consumes `--version` before the `skill sediment` passthrough sees it.
 * The value token that followed the flag survives as the positional argument
 * immediately after the verb's own arguments — `release-show bee-y --version
 * 0.1.0` reaches the action as `['release-show','bee-y','0.1.0']`. Without
 * this fallback `dispose` silently used its default version and
 * `release-show` refused with MISSING_ARG. Do not "fix" this by enabling
 * positional options on the root program: the CLI accepts inherited global
 * flags after a subcommand (`peaks code context-now --verbose`), and an
 * existing test pins that behaviour.
 */
export function resolveVersion(
  positional: readonly string[],
  flags: ParsedFlags
): string | undefined {
  const explicit = flags.maybeString('version');
  if (explicit !== undefined) return explicit;
  const candidate = positional[2];
  return candidate !== undefined && VERSION_TOKEN_RE.test(candidate) ? candidate : undefined;
}
