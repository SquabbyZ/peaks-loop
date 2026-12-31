// src/cli/argv-route.ts
//
// Classifies a CLI argv into one of three startup routes:
//   - `command`: a top-level command in the lazy table — load only its modules
//   - `version`: a bare `--version` / `-v` / `-V` — root options only, no commands
//   - `full`:    everything else (no args, bare `--help`, `help <cmd>`, unknown
//                command, super-command catalog, ambiguous argv) — the full program
//
// The classifier is deliberately conservative: anything it cannot confidently
// route falls back to the full program, because the full program is the
// byte-identical baseline for every CLI contract.

import { isLazyRoutableCommand } from './lazy-routes.js';

export type CliRoute =
  | { readonly kind: 'full' }
  | { readonly kind: 'version' }
  | { readonly kind: 'command'; readonly command: string };

const VERSION_FLAGS: ReadonlySet<string> = new Set(['-v', '--version', '-V']);
const HELP_FLAGS: ReadonlySet<string> = new Set(['-h', '--help']);
const GLOBAL_FLAGS: ReadonlySet<string> = new Set(['--verbose', ...VERSION_FLAGS, ...HELP_FLAGS]);

interface OptionOutcome {
  readonly route?: CliRoute;
  readonly versionFlag: boolean;
}

function evaluateOptionToken(token: string, hasPositional: boolean): OptionOutcome {
  if (HELP_FLAGS.has(token)) {
    // Help before any command (including bare `--help`) is root help: full.
    return hasPositional ? { versionFlag: false } : { route: { kind: 'full' }, versionFlag: false };
  }
  if (VERSION_FLAGS.has(token)) return { versionFlag: true };
  if (GLOBAL_FLAGS.has(token)) return { versionFlag: false };
  // Unknown option before the command cannot be attributed; after it, the
  // option belongs to the command and is left for Commander to name.
  return hasPositional ? { versionFlag: false } : { route: { kind: 'full' }, versionFlag: false };
}

function routeFromPositional(firstPositional: string, sawVersionFlag: boolean): CliRoute {
  if (sawVersionFlag) return { kind: 'full' };
  if (firstPositional === 'help') return { kind: 'full' };
  if (!isLazyRoutableCommand(firstPositional)) return { kind: 'full' };
  return { kind: 'command', command: firstPositional };
}

export function classifyCliArgv(argv: readonly string[]): CliRoute {
  let firstPositional: string | undefined;
  let sawVersionFlag = false;

  for (const token of argv) {
    // `--` changes option parsing; let Commander decide the whole invocation.
    if (token === '--') return { kind: 'full' };
    if (token.startsWith('-')) {
      const outcome = evaluateOptionToken(token, firstPositional !== undefined);
      if (outcome.versionFlag) sawVersionFlag = true;
      if (outcome.route !== undefined) return outcome.route;
      continue;
    }
    if (firstPositional === undefined) firstPositional = token;
  }

  if (firstPositional === undefined) {
    return sawVersionFlag ? { kind: 'version' } : { kind: 'full' };
  }
  return routeFromPositional(firstPositional, sawVersionFlag);
}
