/**
 * CLI dispatch for the slice-D measurement kinds, kept apart from the main
 * quality command to keep that module under the source line cap.
 */

import {
  QualityInputError,
  type QualityCheckReport,
  type QualityConfig,
  type QualityStage
} from '../../services/quality/quality-types.js';
import { runApiLatencyCheck } from '../../services/quality/quality-api-latency.js';
import { runContractCheck } from '../../services/quality/quality-contract.js';
import { runWebPerfCheck } from '../../services/quality/quality-web-perf.js';

export type MeasurementKind = 'api-latency' | 'web-perf' | 'contract';

export type MeasurementCommandContext = {
  readonly root: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: QualityStage;
  readonly url: string | undefined;
  readonly owner: string | undefined;
};

/** Run one measurement kind; the caller maps the report status to an exit code. */
export async function runMeasurementKind(
  kind: MeasurementKind,
  context: MeasurementCommandContext
): Promise<QualityCheckReport> {
  const { root, config, releaseId, stage, url, owner } = context;
  const common = {
    projectRoot: root,
    config,
    releaseId,
    stage,
    ...(owner === undefined ? {} : { owner })
  };
  if (kind === 'api-latency') return runApiLatencyCheck(common);
  if (kind === 'contract') return runContractCheck(common);
  if (url === undefined || url.length === 0) {
    throw new QualityInputError(
      'QUALITY_WEB_PERF_URL_UNSAFE',
      '--url <page-url> is required for web-perf'
    );
  }
  return runWebPerfCheck({ ...common, url });
}
