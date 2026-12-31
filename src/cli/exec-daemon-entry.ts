// src/cli/exec-daemon-entry.ts
//
// Detached process entry for the session exec daemon. It loads only the exec
// daemon modules (not the CLI command graph) and is spawned by
// `exec-daemon-spawn.ts` with the project root and session id in the
// environment. An EADDRINUSE loss in a concurrent first-call race exits 0 so
// the winner keeps serving.

import { startExecDaemon } from '../services/exec/exec-daemon-server.js';

function requiredEnv(key: string): string {
  const value = process.env[key];
  if (value === undefined || value.length === 0) {
    process.stderr.write(`exec-daemon: missing environment variable ${key}\n`);
    process.exit(1);
  }
  return value;
}

async function main(): Promise<void> {
  const projectRoot = requiredEnv('PEAKS_EXEC_DAEMON_PROJECT_ROOT');
  const sessionId = requiredEnv('PEAKS_EXEC_DAEMON_SESSION_ID');
  try {
    await startExecDaemon({
      projectRoot,
      sessionId,
      onShutdown: () => {
        process.exit(0);
      }
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EADDRINUSE') {
      process.exit(0);
    }
    throw error;
  }
}

await main();
