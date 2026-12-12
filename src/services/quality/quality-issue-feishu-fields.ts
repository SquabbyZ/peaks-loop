/**
 * Map a draft onto the designated board's field names.
 *
 * Only keys the mapping names are sent. The values come from the sanitized
 * draft: evidence and screenshot entries are PATHS, never image bytes.
 */

import type { IssueDraft } from './quality-issue-types.js';

function locationOf(draft: IssueDraft): string {
  if (draft.location.api !== null) return `api ${draft.location.api}`;
  if (draft.location.route !== null) return `route ${draft.location.route}`;
  if (draft.location.file !== null) {
    return `${draft.location.file}${draft.location.line === null ? '' : `:${String(draft.location.line)}`}`;
  }
  return '(unspecified)';
}

export function buildIssueFields(
  mapping: Readonly<Record<string, string>>,
  draft: IssueDraft
): Record<string, unknown> {
  const values: Record<string, unknown> = {
    title: draft.title,
    severity: draft.severity,
    role: draft.role,
    impact: draft.impact,
    expected: draft.expected,
    actual: draft.actual,
    reproSteps: draft.reproSteps.join('\n'),
    evidencePaths: draft.evidencePaths.join('\n'),
    screenshots: draft.screenshots.join('\n'),
    location: locationOf(draft),
    environment: `${draft.environment.environment} / ${draft.environment.buildId ?? '(unknown build)'}`,
    whatHappened: draft.defectAnalysis.whatHappened,
    facts: draft.defectAnalysis.facts.join('\n'),
    hypotheses: draft.defectAnalysis.hypotheses
      .map(
        (hypothesis) => `[hypothesis] ${hypothesis.statement} — verify: ${hypothesis.verification}`
      )
      .join('\n'),
    chain: `${draft.defectAnalysis.chain.join(' → ')}; located at: ${draft.defectAnalysis.locatedAt.join(', ')}`,
    closureConditions: draft.defectAnalysis.closureConditions.join('; ')
  };
  const fields: Record<string, unknown> = {};
  for (const [key, fieldName] of Object.entries(mapping)) {
    if (key in values) fields[fieldName] = values[key];
  }
  return fields;
}
