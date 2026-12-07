import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { resolveHandoffPath } from '../prd/handoff-service.js';
import { handoffMissingRefusal } from './handoff-missing-refusal.js';
import type { PerfAuditDetectResult } from './perf-audit-service-types.js';
import { isPerfAuditEnvelope } from './perf-audit-service-validate.js';

/**
 * 5-state detector. The parent skill inspects the state and either
 * proceeds (when `ready`) or records a degradation note and falls
 * back (when any other state).
 *
 * Soft-fail policy mirrors `detectEcc` and `detectSecurityAudit`: the
 * CLI never throws; it returns a typed detect result.
 */
export function detectPerfAudit(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  /**
   * The slice whose capsule this run audits. The probe resolves the
   * handoff by the filename, so a caller that knows it must pass it.
   */
  readonly requestId?: string;
  readonly dispatchError?: unknown;
  readonly envelope?: unknown;
}): PerfAuditDetectResult {
  const warnings: string[] = [];
  const nextActions: string[] = [];

  const handoffPath = resolveHandoffPath({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    ...(input.requestId !== undefined ? { requestId: input.requestId } : {})
  });
  const handoffPresent = handoffPath !== null;

  const templatePath = join(input.projectRoot, '.peaks', 'project-scan', 'perf-template.md');
  const templatePresent = existsSync(templatePath);

  if (!handoffPresent) {
    const refusal = handoffMissingRefusal({
      role: 'perf',
      projectRoot: input.projectRoot,
      sessionId: input.sessionId,
      ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
      // Measured, not assumed: `detect` supplies no envelope at all.
      envelopeValidated: input.envelope !== undefined && isPerfAuditEnvelope(input.envelope)
    });
    return {
      state: 'handoff-missing',
      handoffPresent: false,
      templatePresent,
      warnings: refusal.warnings,
      nextActions: refusal.nextActions
    };
  }

  if (!templatePresent) {
    return templateMissingResult(templatePath);
  }

  if (input.dispatchError !== undefined) {
    return dispatchFailedResult(input.dispatchError);
  }

  if (input.envelope !== undefined && !isPerfAuditEnvelope(input.envelope)) {
    return envelopeMalformedResult();
  }

  return {
    state: 'ready',
    handoffPresent: true,
    templatePresent: true,
    warnings,
    nextActions
  };
}

function templateMissingResult(templatePath: string): PerfAuditDetectResult {
  return {
    state: 'template-missing',
    handoffPresent: true,
    templatePresent: false,
    warnings: [`perf-template.md not found at ${templatePath}`],
    nextActions: [
      'Run peaks project template init to bootstrap the 3 audit templates (security-template, perf-template, audit-output-schema).',
      'Until the template exists, peaks-perf-audit cannot start (gate fail).'
    ]
  };
}

function dispatchFailedResult(dispatchError: unknown): PerfAuditDetectResult {
  return {
    state: 'dispatch-failed',
    handoffPresent: true,
    templatePresent: true,
    warnings: [`Audit dispatch failed: ${formatDispatchError(dispatchError)}`],
    nextActions: [
      'Inspect the audit prompt template for the failure cause.',
      'peaks-perf-audit falls back to inline LLM review (degradation note: perf-audit-dispatch-failed).'
    ]
  };
}

function envelopeMalformedResult(): PerfAuditDetectResult {
  return {
    state: 'envelope-malformed',
    handoffPresent: true,
    templatePresent: true,
    warnings: [
      'Perf-audit returned a value that failed envelope validation (expected { verdict, violations, summary }).'
    ],
    nextActions: [
      'Verify the perf-audit skill prompt matches PRD AC-3.x output shape.',
      'If the envelope shape is intentionally different, file a bug at the peaks-loop repo.'
    ]
  };
}

/** Format an unknown dispatch error without relying on Object's default stringification. */
function formatDispatchError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    const json = JSON.stringify(error);
    return json === undefined ? '[unserializable]' : json;
  } catch {
    return '[unserializable]';
  }
}
