// tests/unit/code/_auto-compact-orchestrator-helpers.ts
//
// Shared fixtures for the auto-compact-orchestrator unit tests, split out of
// auto-compact-orchestrator.test.ts (5.0.8). The fixture values are unchanged.

import { readCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';

export const SID = '2026-07-31-mac-transcript-estimate-trigger';
export const LIFECYCLE_SID = '2026-08-01-lifecycle-task5';

/** Read the lifecycle record with a generous freshness window (never stalled). */
export function readLifecycle(projectRoot: string): ReturnType<typeof readCompactLifecycle> {
  return readCompactLifecycle({
    projectRoot,
    sessionId: LIFECYCLE_SID,
    nowMs: Date.now(),
    staleAfterMs: 60_000
  });
}

/** Env that makes the reader report an exact ratio via the P1 env path. */
export function envAtRatio(ratio: number): NodeJS.ProcessEnv {
  return {
    CLAUDE_CODE_ENTRYPOINT: 'cli',
    CLAUDE_CONTEXT_USAGE_PERCENT: String(ratio)
  };
}
