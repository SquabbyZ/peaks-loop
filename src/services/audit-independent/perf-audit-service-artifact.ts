/**
 * perf-audit-service-artifact — render and write the canonical
 * `.peaks/_runtime/<sid>/audit/perf-<rid>.md` artifact.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REQUEST_ID_PATTERN } from '../artifacts/request-artifact-service.js';
import { getSessionDir } from '../session/getSessionDir.js';
import type { PerfAuditEnvelope, PerfAuditVerdict } from './perf-audit-service-types.js';

function countBySeverity(env: PerfAuditEnvelope): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const v of env.violations) {
    counts[v.severity] = (counts[v.severity] ?? 0) + 1;
  }
  return counts;
}

function renderFindingsBullets(env: PerfAuditEnvelope): string {
  return env.violations.length === 0
    ? '- (none)'
    : env.violations
        .map((v) => `- [${v.severity}] ${v.dimension} @ ${v.file}:${v.line} — ${v.hint}`)
        .join('\n');
}

function renderRequiredFixes(env: PerfAuditEnvelope): string {
  return env.violations.length === 0
    ? ''
    : [
        '## Required fixes',
        '',
        ...env.violations.map((v) => `- [${v.severity}] ${v.file}:${v.line} — ${v.hint}`),
        ''
      ].join('\n');
}

function buildArtifactBody(input: {
  readonly env: PerfAuditEnvelope;
  readonly opts: { rid: string; handoffHash: string; generatedAt: string };
  readonly criticalCount: number;
  readonly findingsBullets: string;
  readonly requiredFixes: string;
}): string {
  const { env, opts, criticalCount, findingsBullets, requiredFixes } = input;
  return [
    '## Summary',
    '',
    env.summary,
    '',
    '## Baseline reference',
    '',
    'N/A — no prior baseline (slice v2.12.0 first-run bootstrap)',
    `audited at: ${opts.generatedAt}`,
    `verdict: ${env.verdict}`,
    `handoffHash: ${opts.handoffHash}`,
    '',
    '## Measurement result',
    '',
    '(see Findings; per-dimension method declared in template)',
    '',
    '## Threshold check',
    '',
    '(see Findings; per-dimension threshold table declared in template)',
    '',
    '## Findings',
    '',
    findingsBullets,
    '',
    requiredFixes,
    '## Verdict',
    '',
    `verdict: ${env.verdict}`,
    `CRITICAL: ${criticalCount}`,
    ''
  ]
    .filter((s) => s.length > 0)
    .join('\n');
}

/**
 * Render a PerfAuditEnvelope to the canonical audit artifact body
 * (markdown). Mirrors `renderSecurityAuditArtifact` in
 * `security-audit-service.ts` and `adaptEccEnvelopeToRdCodeReview`
 * in ecc-bridge.ts: produce a markdown body with all required
 * sections, ready to write to
 * `.peaks/_runtime/<sid>/audit/perf-<rid>.md`.
 */
export function renderPerfAuditArtifact(
  env: PerfAuditEnvelope,
  opts: { rid: string; handoffHash: string; generatedAt: string }
): { body: string; violationsCount: number; verdict: PerfAuditVerdict } {
  const counts = countBySeverity(env);
  const criticalCount = counts['CRITICAL'] ?? 0;
  const body = buildArtifactBody({
    env,
    opts,
    criticalCount,
    findingsBullets: renderFindingsBullets(env),
    requiredFixes: renderRequiredFixes(env)
  });
  return {
    body,
    violationsCount: env.violations.length,
    verdict: env.verdict
  };
}

/**
 * Write the rendered audit artifact to `.peaks/_runtime/<sid>/audit/perf-<rid>.md`.
 *
 * Atomic write (tmp + rename); returns the absolute path on success.
 */
export function writePerfAuditArtifact(
  projectRoot: string,
  sessionId: string,
  rid: string,
  body: string
): string {
  // The rid is a filename below, and the write is tmp+rename, so an
  // unvalidated rid can OVERWRITE an arbitrary `.md` rather than merely create
  // one. Guarded here (not only at the CLI boundary) so no caller can skip it.
  if (!REQUEST_ID_PATTERN.test(rid)) {
    throw new Error(
      `Invalid request id: ${rid} (expected letters, digits, dots, underscores, or dashes)`
    );
  }
  const targetDir = join(getSessionDir(projectRoot, sessionId), 'audit');
  mkdirSync(targetDir, { recursive: true });
  const targetPath = join(targetDir, `perf-${rid}.md`);
  // tmp + rename for atomicity
  const tmpPath = `${targetPath}.tmp`;
  writeFileSync(tmpPath, body, 'utf8');
  // Sync rename: on Windows, fs.renameSync overwrites if target exists (Node 22+)
  renameSync(tmpPath, targetPath);
  return targetPath;
}
