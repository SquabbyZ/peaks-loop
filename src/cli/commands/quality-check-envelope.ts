/**
 * The `quality check` envelope.
 *
 * The route and style kinds share the exit-code mapping and the fail envelope,
 * but keep their own stable codes so a caller can branch without parsing text.
 */

import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import type { QualityCheckReport } from '../../services/quality/quality-types.js';

export function exitForStatus(status: QualityCheckReport['status']): 0 | 1 | 2 {
  return status === 'pass' ? 0 : status === 'fail' ? 1 : 2;
}

function styleCode(report: QualityCheckReport): string {
  if (report.status === 'pass') return 'QUALITY_STYLE_PASS';
  if (report.status === 'fail') return 'QUALITY_STYLE_VIOLATIONS';
  return report.reasonCode ?? 'QUALITY_NOT_RUN';
}

function testCaseCode(report: QualityCheckReport): string {
  if (report.status === 'pass') return 'QUALITY_TESTCASES_PASS';
  if (report.status === 'fail') return 'QUALITY_TESTCASES_FAIL';
  return report.reasonCode ?? 'QUALITY_TESTCASES_NOT_RUN';
}

const MEASUREMENT_PREFIXES: Readonly<Record<string, string>> = {
  'api-latency': 'QUALITY_API_LATENCY',
  'web-perf': 'QUALITY_WEB_PERF',
  contract: 'QUALITY_CONTRACT',
  load: 'QUALITY_LOAD',
  e2e: 'QUALITY_E2E',
  'ai-eval': 'QUALITY_AI_EVAL',
  'side-effects': 'QUALITY_SIDE_EFFECT',
  cli: 'QUALITY_CLI',
  design: 'QUALITY_DESIGN'
};

function measurementCode(report: QualityCheckReport): string {
  const prefix = MEASUREMENT_PREFIXES[report.kind] ?? 'QUALITY_DESIGN';
  if (report.status === 'pass') return `${prefix}_PASS`;
  if (report.status === 'fail') return `${prefix}_FAIL`;
  return report.reasonCode ?? `${prefix}_NOT_RUN`;
}

function routeCode(report: QualityCheckReport): string {
  if (report.status === 'pass') {
    return report.stage === 'pre-release' ? 'QUALITY_ROUTE_PREVIEW_PASS' : 'QUALITY_ROUTE_PASS';
  }
  if (report.status === 'fail') {
    return report.stage === 'pre-release' ? 'QUALITY_ROUTE_PREVIEW_EXTRA' : 'QUALITY_ROUTE_FAIL';
  }
  return report.reasonCode ?? 'QUALITY_NOT_RUN';
}

function checkCode(report: QualityCheckReport): string {
  if (report.kind === 'style') return styleCode(report);
  if (report.kind === 'testcases') return testCaseCode(report);
  if (isMeasurementKind(report)) return measurementCode(report);
  return routeCode(report);
}

function isMeasurementKind(report: QualityCheckReport): boolean {
  return (
    report.kind === 'api-latency' ||
    report.kind === 'web-perf' ||
    report.kind === 'contract' ||
    report.kind === 'design' ||
    report.kind === 'load' ||
    report.kind === 'e2e' ||
    report.kind === 'ai-eval' ||
    report.kind === 'side-effects' ||
    report.kind === 'cli'
  );
}

function nounFor(report: QualityCheckReport): string {
  if (report.kind === 'style') return 'style';
  if (report.kind === 'testcases') return 'test-case';
  if (report.kind === 'design') return 'design';
  if (isMeasurementKind(report)) return 'measurement';
  return 'route';
}

function nextActionFor(report: QualityCheckReport): string {
  if (report.kind === 'style') {
    return 'Replace the literal with a token, remove !important, or add an exact allowlist entry with an owner and an expiry.';
  }
  if (report.kind === 'testcases') {
    return 'Fix the deductions by case id, then re-run; a lowered threshold needs a recorded confirmation.';
  }
  if (report.kind === 'design') {
    return 'Fix the layout or styling difference, recapture the screenshot, and re-run; a developer can hand off to peaks-code or peaks-race-code, a non-developer should register a style issue with the evidence.';
  }
  if (report.kind === 'e2e') {
    return 'Fix the failing step or refresh the recording, then re-run in replay; a live or healed step is supplemental evidence and cannot pass the gate on its own.';
  }
  if (report.kind === 'ai-eval') {
    return 'Review the failing samples and their reasons; fix the feature or the rubric wording, then replay the stored samples or re-run with consent. Do not lower the minimum pass rate to pass.';
  }
  if (report.kind === 'side-effects') {
    return 'Compare the observed value with the expected one and fix the data, message or endpoint the probe reads, or correct the probe; a refused write means the probe must become a read-only query. Do not change the expected value just to pass.';
  }
  if (report.kind === 'cli') {
    return 'Compare the failing case exit code, stdout and stderr with its expectation; fix the command or correct the case, then re-run. Do not loosen an exact exit code just to pass.';
  }
  if (isMeasurementKind(report)) {
    return 'Fix the budget breach, restore a stable environment, or provide the missing confirmed baseline, then re-run.';
  }
  return 'Fix the ticket status or the route, or run the check again with a complete input.';
}

export function checkEnvelope(report: QualityCheckReport): ResultEnvelope<QualityCheckReport> {
  const code = checkCode(report);
  if (report.status === 'pass') return { ...ok('quality.check', report), code };
  const noun = nounFor(report);
  const message =
    report.status === 'fail'
      ? `${report.findings?.length ?? 0} ${noun} finding(s) block this stage`
      : (report.warnings[0] ?? `the ${noun} check did not run; not-run is treated as failure`);
  return { ...fail('quality.check', code, message, report, [nextActionFor(report)]), code };
}
