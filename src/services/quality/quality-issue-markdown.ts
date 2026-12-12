/**
 * The human-readable half of an issue draft evidence pair.
 */

import type { IssueDraft } from './quality-issue-types.js';

export function draftMarkdown(draft: IssueDraft): string {
  const analysis = draft.defectAnalysis;
  return [
    `# Issue draft — ${draft.title}`,
    '',
    `- fingerprint: ${draft.fingerprint}`,
    `- severity: ${draft.severity}`,
    `- role: ${draft.role} (${draft.issueClass})`,
    `- location: ${draft.location.api ?? draft.location.route ?? draft.location.file ?? '(unspecified)'}`,
    `- environment: ${draft.environment.environment} / ${draft.environment.buildId ?? '(unknown build)'}`,
    '',
    '## What happened',
    analysis.whatHappened,
    '',
    '## Facts',
    ...analysis.facts.map((fact) => `- ${fact}`),
    '',
    '## Inferences',
    ...analysis.inferences.map((inference) => `- ${inference}`),
    '',
    '## Hypotheses (never the deterministic verdict)',
    ...analysis.hypotheses.map(
      (hypothesis) => `- [hypothesis] ${hypothesis.statement} — verify: ${hypothesis.verification}`
    ),
    '',
    `## Chain\n${analysis.chain.join(' → ')} (located at: ${analysis.locatedAt.join(', ')})`,
    '',
    `## Fix scope\n${analysis.fixScope}`,
    '',
    `## Prevention\n${analysis.prevention}`,
    '',
    '## Closure conditions',
    ...analysis.closureConditions.map((condition) => `- ${condition}`),
    '',
    '## Evidence',
    ...draft.evidencePaths.map((path) => `- ${path}`)
  ].join('\n');
}
