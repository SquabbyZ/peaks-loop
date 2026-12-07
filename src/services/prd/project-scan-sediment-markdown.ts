/**
 * Markdown-table rendering for the project-scan sediment writer.
 *
 * The table format is human-readable (grep-friendly) and mirrors the bootstrap
 * templates: a YAML frontmatter carrying `schemaVersion: 1` plus a markdown
 * table whose rows are the sediment tuples.
 */
import type { BusinessConcept, BusinessKnowledge } from './project-scan-types.js';

/** Escape pipe characters + newlines for safe markdown-table cells. */
export function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function formatRow(c: BusinessConcept): string {
  return `| ${escapeCell(c.concept)} | ${escapeCell(c.definition)} | ${escapeCell(c.sourceRid)} | ${escapeCell(c.decidedAt)} | ${escapeCell(c.evidence)} |`;
}

/** Serialize a `BusinessKnowledge` to the markdown-table body format.
 *  Matches the bootstrap template at `.peaks/project-scan/business-knowledge.md`. */
export function renderBusinessKnowledgeBody(knowledge: BusinessKnowledge): string {
  const header = [
    '# Business Knowledge',
    '',
    '> Auto-managed by `peaks-prd` sediment step (v2.11.0 D3 / Group C Tier 5).',
    '> Schema: `BusinessKnowledge { schemaVersion: 1; concepts: BusinessConcept[] }`.',
    '> Idempotency key: `(concept, sourceRid)` — re-running with the same tuple does not duplicate.',
    '',
    '| Concept | Definition | Source | Decided | Evidence |',
    '|---|---|---|---|---|'
  ];
  const rows = knowledge.concepts.map(formatRow);
  const footer = [
    '',
    '## How to append',
    '',
    '```bash',
    '# programmatic (peaks-txt sediment step):',
    '#   appendBusinessConcept({ projectRoot, concept })',
    '#   see src/services/prd/project-scan-sediment.ts',
    '```',
    '',
    '## How to consume',
    '',
    '```bash',
    'peaks project knowledge --project <repo> --json',
    'peaks project knowledge --project <repo> --filter <concept-substr> --json',
    '```',
    ''
  ];
  return ['---\nschemaVersion: 1\n---\n', ...header, ...rows, ...footer].join('\n');
}
