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
import { runAiEvalCheck } from '../../services/quality/quality-ai-eval.js';
import { runApiLatencyCheck } from '../../services/quality/quality-api-latency.js';
import { runContractCheck } from '../../services/quality/quality-contract.js';
import { runDesignCheck } from '../../services/quality/quality-design.js';
import { runE2eCheck } from '../../services/quality/quality-e2e.js';
import { runLoadCheck } from '../../services/quality/quality-load.js';
import { runSideEffectsCheck } from '../../services/quality/quality-side-effects.js';
import { runCliCheck } from '../../services/quality/quality-cli-check.js';
import { runWebPerfCheck } from '../../services/quality/quality-web-perf.js';

export type MeasurementKind =
  'api-latency' | 'web-perf' | 'contract' | 'load' | 'e2e' | 'ai-eval' | 'side-effects' | 'cli';

export type MeasurementCommandContext = {
  readonly root: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: QualityStage;
  readonly url: string | undefined;
  readonly owner: string | undefined;
  readonly allowLiveAi?: boolean;
  readonly allowLive?: boolean;
  readonly replay?: boolean;
};

export type DesignCommandContext = MeasurementCommandContext & {
  readonly expected: string | undefined;
  readonly actual: string | undefined;
};

/** Run the design-fidelity kind; the caller maps the report status to an exit code. */
export async function runDesignKind(context: DesignCommandContext): Promise<QualityCheckReport> {
  const { root, config, releaseId, stage, expected, actual, url, owner } = context;
  return runDesignCheck({
    projectRoot: root,
    config,
    releaseId,
    stage,
    expected: expected ?? '',
    actual: actual ?? '',
    ...(url === undefined ? {} : { url }),
    ...(owner === undefined ? {} : { owner })
  });
}

type CommonMeasurementOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly stage: QualityStage;
  readonly owner?: string;
};

async function runExtendedMeasurement(
  kind: MeasurementKind,
  common: CommonMeasurementOptions,
  context: MeasurementCommandContext
): Promise<QualityCheckReport | null> {
  if (kind === 'side-effects') return runSideEffectsCheck(common);
  if (kind === 'cli') return runCliCheck(common);
  if (kind === 'e2e') return runE2eCheck({ ...common, allowLiveAi: context.allowLiveAi === true });
  if (kind === 'ai-eval') {
    return runAiEvalCheck({
      ...common,
      allowLive: context.allowLive === true,
      replay: context.replay === true
    });
  }
  return null;
}

/** Run one measurement kind; the caller maps the report status to an exit code. */
export async function runMeasurementKind(
  kind: MeasurementKind,
  context: MeasurementCommandContext
): Promise<QualityCheckReport> {
  const { root, config, releaseId, stage, url, owner } = context;
  const common: CommonMeasurementOptions = {
    projectRoot: root,
    config,
    releaseId,
    stage,
    ...(owner === undefined ? {} : { owner })
  };
  if (kind === 'api-latency') return runApiLatencyCheck(common);
  if (kind === 'contract') return runContractCheck(common);
  if (kind === 'load') return runLoadCheck(common);
  const extended = await runExtendedMeasurement(kind, common, context);
  if (extended !== null) return extended;
  if (url === undefined || url.length === 0) {
    throw new QualityInputError(
      'QUALITY_WEB_PERF_URL_UNSAFE',
      '--url <page-url> is required for web-perf'
    );
  }
  return runWebPerfCheck({ ...common, url });
}
