/**
 * Route to and build the advisory `screenshot-review` result. Split out of
 * `design-check.ts` to keep that module under the file-size cap.
 *
 * The path applies only when there is no frontend app root AND screenshots were
 * supplied. Without screenshots the old `not-applicable`/`DESIGN_NOT_FRONTEND`
 * behavior is untouched. The returned object is the result override; the
 * caller wraps it with the shared result envelope.
 */
import type { DesignCheckResult } from './design-check.js';
import { buildScreenshotReview, type ScreenshotReviewEvidence } from './screenshot-review.js';

export type ScreenshotResultOverrides = {
  verdict: DesignCheckResult['verdict'];
  surface: DesignCheckResult['surface'];
  errorCode?: string;
  message?: string;
  screenshotReview?: ScreenshotReviewEvidence;
};

type ResolvedLike = { ok: boolean; code?: string };

export type ScreenshotPathInput = {
  projectRoot: string;
  screenshots?: readonly string[] | undefined;
  screenshotReview?: string | undefined;
};

/** Null when the screenshot path does not apply; overrides otherwise. */
export function screenshotReviewResult(
  input: ScreenshotPathInput,
  resolved: ResolvedLike
): ScreenshotResultOverrides | null {
  if ((input.screenshots?.length ?? 0) === 0) return null;
  if (resolved.ok || resolved.code !== 'DESIGN_NOT_FRONTEND') return null;
  const surface = {
    isUi: 'unknown' as const,
    reasons: ['screenshot-review: no frontend app root']
  } satisfies DesignCheckResult['surface'];
  const built = buildScreenshotReview({
    projectRoot: input.projectRoot,
    screenshots: input.screenshots ?? [],
    ...(input.screenshotReview === undefined ? {} : { screenshotReview: input.screenshotReview })
  });
  if (!built.ok) {
    return {
      verdict: 'blocked',
      errorCode: built.failure.code,
      message: built.failure.message,
      surface
    };
  }
  return { verdict: 'screenshot-review', surface, screenshotReview: built.evidence };
}
