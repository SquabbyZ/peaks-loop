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
  return routeCode(report);
}

export function checkEnvelope(report: QualityCheckReport): ResultEnvelope<QualityCheckReport> {
  const code = checkCode(report);
  if (report.status === 'pass') return { ...ok('quality.check', report), code };
  const noun =
    report.kind === 'style' ? 'style' : report.kind === 'testcases' ? 'test-case' : 'route';
  const message =
    report.status === 'fail'
      ? `${report.findings?.length ?? 0} ${noun} finding(s) block this stage`
      : (report.warnings[0] ?? `the ${noun} check did not run; not-run is treated as failure`);
  const next =
    report.kind === 'style'
      ? 'Replace the literal with a token, remove !important, or add an exact allowlist entry with an owner and an expiry.'
      : report.kind === 'testcases'
        ? 'Fix the deductions by case id, then re-run; a lowered threshold needs a recorded confirmation.'
        : 'Fix the ticket status or the route, or run the check again with a complete input.';
  return { ...fail('quality.check', code, message, report, [next]), code };
}
