// tests/unit/services/code/_compact-event-settle-helpers.ts
//
// Shared fixtures for the compact-event-settle unit tests. Split out of
// compact-event-settle.test.ts (5.0.8); the fixture values are unchanged.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PostCompactMeasurement } from '~/src/services/code/compact-event-settle';
import { writeCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';
import type { CompactHistoryEvent } from '~/src/services/compact-history/compact-history-service';

const tmpRoots: string[] = [];

/** A fresh throwaway project root, tracked for the per-file cleanup hook. */
export function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-compact-settle-'));
  tmpRoots.push(root);
  return root;
}

/** Remove every project root a test created (registered via `makeProject`). */
export function cleanupProjects(): void {
  for (const root of tmpRoots) {
    try {
      if (existsSync(root)) rmSync(root, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
  tmpRoots.length = 0;
}

/** Open a `compacting` run at `ratio`, which is what a dispatch leaves behind. */
export function openRun(
  projectRoot: string,
  sessionId: string,
  ratio: number,
  runId = 'compact-test-run'
): void {
  writeCompactLifecycle({
    projectRoot,
    sessionId,
    record: {
      schemaVersion: 1,
      runId,
      stage: 'compacting',
      updatedAt: new Date().toISOString(),
      triggerRatio: ratio,
      redLine: false
    }
  });
}

export function historyPath(projectRoot: string, sessionId: string): string {
  return join(projectRoot, '.peaks', '_runtime', sessionId, 'compact-history.jsonl');
}

export function readHistory(projectRoot: string, sessionId: string): CompactHistoryEvent[] {
  const path = historyPath(projectRoot, sessionId);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as CompactHistoryEvent);
}

/** A ruler that answers with `measurement`, or throws when that is the point. */
export const ruler = (measurement: PostCompactMeasurement | null) => () => measurement;

/** The env a real probe reads its ratio from — copied from QA's measurement. */
export function envAtRatio(ratio: number): NodeJS.ProcessEnv {
  return { CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CONTEXT_USAGE_PERCENT: String(ratio) };
}
