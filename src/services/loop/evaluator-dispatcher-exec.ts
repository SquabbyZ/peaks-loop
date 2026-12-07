// src/services/loop/evaluator-dispatcher-exec.ts
//
// The one shell-out seam the evaluator dispatcher uses. Each evaluator maps to an
// existing peaks-loop CLI surface, and a non-zero exit is a degraded verdict
// rather than a hard throw. Split out of `evaluator-dispatcher.ts`; the argv and
// error handling below are unchanged.
import { execFileSync } from 'node:child_process';

import type { DispatchOptions } from './evaluator-dispatcher-types.js';

function peaksCommand(opts: DispatchOptions): [string, ...string[]] {
  if (opts.peaksBin !== undefined) {
    // Already a full command (e.g. `node bin/peaks.js` or `/usr/local/bin/peaks`).
    return [opts.peaksBin];
  }
  return ['node', 'bin/peaks.js'];
}

export function execPeaks(
  args: string[],
  cwd: string,
  peaksBin?: string
): { stdout: string; exitCode: number } {
  try {
    const cmd = peaksCommand({
      projectRoot: cwd,
      rid: '',
      ...(peaksBin !== undefined ? { peaksBin } : {})
    });
    const stdout = execFileSync(cmd[0], [...cmd.slice(1), ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      windowsHide: true
    });
    return { stdout, exitCode: 0 };
  } catch (error) {
    // Surface the error envelope as stdout so the dispatcher can still
    // parse it; treat non-zero exit as a degraded verdict (not a hard
    // throw — evaluators must always return an envelope).
    const err = error as { stdout?: Buffer | string; status?: number | null };
    return {
      stdout:
        typeof err.stdout === 'string'
          ? err.stdout
          : Buffer.isBuffer(err.stdout)
            ? err.stdout.toString('utf8')
            : '',
      exitCode: typeof err.status === 'number' ? err.status : 1
    };
  }
}
