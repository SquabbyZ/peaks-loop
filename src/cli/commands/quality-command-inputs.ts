/**
 * Input resolution for the `peaks quality` actions.
 *
 * The stage flag is validated here; the release id is the explicit flag when
 * present, otherwise the frozen scope names it.
 */

import type { loadQualityConfig } from '../../services/quality/quality-config.js';
import { loadFrozenScope } from '../../services/quality/quality-scope-io.js';
import { QualityInputError, type QualityStage } from '../../services/quality/quality-types.js';

export function resolveCheckStage(raw: string | undefined): QualityStage {
  const stage = raw ?? 'build';
  if (stage === 'build' || stage === 'pre-release') return stage;
  throw new QualityInputError('QUALITY_STAGE_UNSUPPORTED', `unknown stage "${stage}"`);
}

export function resolveGateStage(raw: string | undefined): 'pre-release' | 'promote' {
  const stage = raw ?? 'pre-release';
  if (stage === 'pre-release' || stage === 'promote') return stage;
  throw new QualityInputError('QUALITY_STAGE_UNSUPPORTED', `unknown gate stage "${stage}"`);
}

/** The explicit flag wins; otherwise the frozen scope names the release. */
export function releaseIdOrLocal(
  root: string,
  config: ReturnType<typeof loadQualityConfig>,
  explicit: string | undefined
): string {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  try {
    return loadFrozenScope(root, config).releaseId;
  } catch (error) {
    if (error instanceof QualityInputError) return 'local';
    throw error;
  }
}
