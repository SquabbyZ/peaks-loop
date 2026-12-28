/**
 * Package-local copy of `resolveNpxInvocation` from the main repo's
 * `src/services/lint/npx-resolver.ts`.
 *
 * On Windows, `npx` is an `npx.cmd` shim that Node refuses to spawn without
 * `shell: true`; this resolves npm's own `npx-cli.js` and invokes it through
 * `node <cli.js>` with the same argv. Behaviour is identical to the canonical
 * helper.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

export type NpxInvocation = {
  readonly command: string;
  readonly args: readonly string[];
  readonly baseEnv: NodeJS.ProcessEnv;
};

/** Locate `<npm install>/bin/npx-cli.js`, or `null` when not on disk. */
function locateNpmCliScript(scriptFile: 'npx-cli.js'): string | null {
  const candidates: ReadonlyArray<string> =
    process.platform === 'win32'
      ? [
          join(process.execPath, '..', 'node_modules', 'npm', 'bin', scriptFile),
          join(process.execPath, '..', '..', 'node_modules', 'npm', 'bin', scriptFile),
          `C:/nvm4w/nodejs/node_modules/npm/bin/${scriptFile}`,
          `C:/Program Files/nodejs/node_modules/npm/bin/${scriptFile}`
        ]
      : [join(process.execPath, '..', '..', 'lib', 'node_modules', 'npm', 'bin', scriptFile)];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolveNpxInvocation(npxArgs: readonly string[]): NpxInvocation {
  if (process.platform === 'win32') {
    const cliScript = locateNpmCliScript('npx-cli.js');
    if (cliScript !== null) {
      return {
        command: process.execPath,
        args: [cliScript, ...npxArgs],
        baseEnv: process.env
      };
    }
  }
  return {
    command: 'npx',
    args: npxArgs,
    baseEnv: process.env
  };
}
