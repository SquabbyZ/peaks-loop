/**
 * Pure helpers for the workflow skip service. Extracted from
 * `workflow-skip-service.ts` so that module stays under the 300 raw-line cap;
 * behaviour is unchanged.
 */

import type { CallerKind } from './workflow-skip-service-types.js';

export const SCRIPT_CALLER_IDS: ReadonlyArray<string> = ['ci', 'postinstall', 'cron'];

/** Parse the `--gates` CLI arg (e.g. "QA,slice-check") into string[]. */
export function parseGatesList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Determine the caller kind for Rule 3. CLI passes
 * `args.callerKind` directly when the user invoked the command
 * interactively; for script callers (CI / postinstall) the CLI
 * inspects `$PEAKS_CALLER_ID` and passes 'script'.
 */
export function detectCallerKind(envCallerId: string | undefined): CallerKind {
  if (envCallerId === undefined || envCallerId.length === 0) {
    return 'human';
  }
  return SCRIPT_CALLER_IDS.includes(envCallerId) ? 'script' : 'llm';
}

export function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const aSorted = [...a].sort();
  const bSorted = [...b].sort();
  return aSorted.every((v, i) => v === bSorted[i]);
}

export function pathFromStateFile(projectRoot: string, sessionId: string, rid: string): string {
  // Re-export the path-computation from the state store. We avoid
  // importing the internal helper to keep the public surface narrow.
  return `${projectRoot}/.peaks/_runtime/${sessionId}/workflow-state/${rid}.json`;
}
