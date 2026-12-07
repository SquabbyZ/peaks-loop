/**
 * `src/services/code-review/ecc-bridge-render.ts`
 *
 * Validates the ECC structured envelope and renders it into the canonical
 * `rd/code-review.md` markdown shape Gate B3 reads. Split out of
 * `ecc-bridge.ts` in the size-debt batch: the rendered text, section order and
 * `CRITICAL: <n>` marker are unchanged.
 */
import {
  DEFAULT_NATIVE_ECC_AGENT_ID,
  type EccEnvelope,
  type EccGateAction,
  type EccViolation,
  type RdCodeReviewDoc
} from './ecc-bridge-types.js';

function isEccGateAction(value: unknown): value is EccGateAction {
  return value === 'pass' || value === 'warn' || value === 'block';
}

function isEccViolation(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const vo = value as Record<string, unknown>;
  if (typeof vo.kind !== 'string') return false;
  if (typeof vo.line !== 'number' || !Number.isFinite(vo.line)) return false;
  if (typeof vo.snippet !== 'string') return false;
  return typeof vo.hint === 'string';
}

/**
 * Validate a raw value as an EccEnvelope. Accepts the strict shape
 * only — extra fields are tolerated (forward-compat for ECC adding
 * new top-level keys), but missing/typed-wrong fields reject.
 *
 * Defensive on purpose: ECC is external code, and a malformed envelope
 * must not propagate into `rd/code-review.md` (would corrupt Gate B3).
 */
export function isEccEnvelope(value: unknown): value is EccEnvelope {
  if (value === null || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.passed !== 'boolean') return false;
  if (!Array.isArray(obj.violations)) return false;
  if (!isEccGateAction(obj.gateAction)) return false;
  return obj.violations.every(isEccViolation);
}

function escapeMarkdownCell(value: string): string {
  // Defang characters that would break a markdown bullet or inject a
  // code fence. We render violations as bullet items, so the only
  // ones that matter are:
  //   - newlines (turn into spaces so a violation cannot span rows),
  //   - backtick runs (strip — three or more consecutive backticks
  //     would open a fenced code block),
  //   - the bullet marker `-` if it leads the cell.
  return value
    .replace(/\r?\n/g, ' ')
    .replace(/`{3,}/g, '')
    .replace(/^[-*+]\s+/, '')
    .trim();
}

function countByKind(violations: ReadonlyArray<EccViolation>): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const v of violations) {
    counts[v.kind] = (counts[v.kind] ?? 0) + 1;
  }
  return counts;
}

function renderFindings(violations: ReadonlyArray<EccViolation>): string {
  if (violations.length === 0) {
    return ['## Findings', '', '- (none)', ''].join('\n');
  }
  const bullets = violations.map((v) => {
    const safeSnippet = escapeMarkdownCell(v.snippet);
    const safeHint = escapeMarkdownCell(v.hint);
    return `- ${v.kind} @ line ${v.line}: ${safeHint} (snippet: \`${safeSnippet}\`)`;
  });
  return ['## Findings', '', ...bullets, ''].join('\n');
}

function renderRequiredFixes(env: EccEnvelope): string {
  return env.violations.length === 0
    ? ''
    : [
        '## Required Fixes',
        '',
        ...env.violations.map((v) => {
          const safeSnippet = escapeMarkdownCell(v.snippet);
          const safeHint = escapeMarkdownCell(v.hint);
          return `- [${v.kind} @ line ${v.line}] ${safeHint} (snippet: \`${safeSnippet}\`)`;
        }),
        ''
      ].join('\n');
}

/**
 * Render an ECC envelope to the canonical `rd/code-review.md` shape.
 * Verdict → sections:
 *   - `pass`  → Summary + Findings (empty) + Verdict: pass
 *   - `warn`  → Summary + Findings + Required Fixes + Recommended + Verdict: warn
 *   - `block` → Summary + Findings + Required Fixes + Recommended + Verdict: block
 *               + the `CRITICAL: <n>` marker that Gate B3's
 *               `mustContain: ['## Findings', 'CRITICAL']` requires
 */
export function adaptEccEnvelopeToRdCodeReview(
  env: EccEnvelope,
  opts: { rid: string; generatedAt: string }
): RdCodeReviewDoc {
  const counts = countByKind(env.violations);
  const summary = [
    `# Code review — ${opts.rid}`,
    '',
    `## Summary`,
    '',
    `- generatedAt: ${opts.generatedAt}`,
    `- source: ${DEFAULT_NATIVE_ECC_AGENT_ID} (Tier 7 bridge)`,
    `- gateAction: ${env.gateAction}`,
    `- passed: ${env.passed}`,
    `- violations: ${env.violations.length}`,
    ''
  ].join('\n');

  const findingsSection = renderFindings(env.violations);

  const requiredFixesSection = renderRequiredFixes(env);

  const recommendedSection =
    env.gateAction === 'pass'
      ? ''
      : [
          '## Recommended',
          '',
          '- Address each Required Fix before transitioning to `qa-handoff`.',
          '- For non-blocking (`gateAction: warn`) violations, fix or defer with a written rationale in `rd/requests/<rid>.md`.',
          ''
        ].join('\n');

  // Gate B3 contract: the file MUST contain both `## Findings` and `CRITICAL`.
  // `pass` envelope → emit `CRITICAL: 0` so the gate's substring check still
  // hits even when there are no violations.
  const criticalCount = env.gateAction === 'block' ? env.violations.length : 0;
  const verdictBlock = [
    '## Verdict',
    '',
    `verdict: ${env.gateAction}`,
    `CRITICAL: ${criticalCount}`,
    ''
  ].join('\n');

  const body = [summary, findingsSection, requiredFixesSection, recommendedSection, verdictBlock]
    .filter((s) => s.length > 0)
    .join('\n');

  return {
    body,
    verdict: env.gateAction,
    counts: { total: env.violations.length, byKind: counts }
  };
}
