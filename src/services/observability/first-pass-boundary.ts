/**
 * `src/services/observability/first-pass-boundary.ts`
 *
 * The slice-boundary hook for the first-pass projection, in the same shape as
 * the codegraph autorefresh hook: it runs at a completed slice boundary, it
 * never throws, and a failure is a note the caller surfaces as a warning —
 * never a transition failure. The artifact is derived data; losing it must
 * not lose the transition that produced it.
 */

import { runFirstPassProjection, type FirstPassRunResult } from './first-pass-artifact.js';
import type { FirstPassVerdict } from './first-pass-projection.js';

export type FirstPassBoundaryResult =
  | {
      readonly recorded: true;
      readonly artifactPath: string;
      readonly verdict: FirstPassVerdict;
    }
  | { readonly recorded: false; readonly note: string };

/** The operator-facing line for a projection that did not happen, or null. */
export function firstPassBoundaryNotice(result: FirstPassBoundaryResult): string | null {
  return result.recorded ? null : result.note;
}

export function refreshFirstPassAtSliceBoundary(projectRoot: string): FirstPassBoundaryResult {
  try {
    const result: FirstPassRunResult = runFirstPassProjection(projectRoot);
    return {
      recorded: true,
      artifactPath: result.artifactPath,
      verdict: result.artifact.verdict
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      recorded: false,
      note: `auto first-pass projection failed: ${message}. Re-run \`peaks observability first-pass --json\` after the transition.`
    };
  }
}
