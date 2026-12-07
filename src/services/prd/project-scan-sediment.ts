/**
 * peaks-prd project-scan sediment writer.
 *
 * Appends new business concepts to
 * `.peaks/project-scan/business-knowledge.md` AND new audit-inventory
 * rows to the three audit templates (security-template.md /
 * perf-template.md / audit-output-schema.md). Idempotent on the
 * `(concept, sourceRid)` tuple for `appendBusinessConcept` and on the
 * `(value, sourceRid)` tuple for the three audit-inventory appenders —
 * re-running with the same input does not duplicate.
 *
 * The on-disk format mirrors the bootstrap templates: a YAML
 * frontmatter carrying `schemaVersion: 1` (with `templateKind` for the
 * audit templates) plus a markdown table in the body whose rows are the
 * sediment tuples. The table format is human-readable (grep-friendly).
 *
 * The audit-template tables are **append-only inventories**: the `#` column is
 * auto-incremented, the body of the file is not re-rendered wholesale — the
 * writer locates the placeholder row `| (empty) |` and replaces it with the
 * first real row, then appends subsequent rows after the table.
 *
 * Companion to `project-scan-reader.ts`. The reader and the writer
 * agree on the same on-disk format for `business-knowledge.md`. The
 * three audit-inventory writers preserve the frontmatter verbatim and
 * use a generic internal row parser (not a typed reader) — those
 * tables are write-mostly and not consumed by `readBusinessKnowledge`.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { BusinessKnowledge } from './project-scan-types.js';
import type {
  AuditPatternAppendOptions,
  AuditPatternAppendResult,
  SedimentAppendOptions,
  SedimentAppendResult
} from './project-scan-sediment-types.js';
import { readBusinessKnowledge } from './project-scan-reader.js';
import { renderBusinessKnowledgeBody } from './project-scan-sediment-markdown.js';
import { appendAuditPatternInventory } from './project-scan-sediment-inventory.js';

export type {
  AuditPatternAppendOptions,
  AuditPatternAppendResult,
  AuditPatternRow,
  SedimentAppendOptions,
  SedimentAppendResult
} from './project-scan-sediment-types.js';

const BUSINESS_KNOWLEDGE_RELATIVE = join('.peaks', 'project-scan', 'business-knowledge.md');

const SECURITY_TEMPLATE_RELATIVE = join('.peaks', 'project-scan', 'security-template.md');
const PERF_TEMPLATE_RELATIVE = join('.peaks', 'project-scan', 'perf-template.md');
const AUDIT_OUTPUT_SCHEMA_RELATIVE = join('.peaks', 'project-scan', 'audit-output-schema.md');

/**
 * Append (or create) a business concept row in
 * `.peaks/project-scan/business-knowledge.md`.
 *
 * Idempotency contract (matches the bootstrap file's design intent):
 * - same `(concept, sourceRid)` tuple → skip (return `written: false`)
 * - same `concept`, DIFFERENT `sourceRid` → append (re-definition from a new source)
 * - new concept → append
 *
 * Throws when the existing file has malformed frontmatter or markdown
 * table (no silent corruption). Caller should fix the file before retrying.
 */
export async function appendBusinessConcept(
  opts: SedimentAppendOptions
): Promise<SedimentAppendResult> {
  const existing = await readBusinessKnowledge(opts.projectRoot);
  const absolutePath = join(opts.projectRoot, BUSINESS_KNOWLEDGE_RELATIVE);

  if (existing === null) {
    const fresh: BusinessKnowledge = {
      schemaVersion: 1,
      concepts: [opts.concept]
    };
    await writeBusinessKnowledgeFile(absolutePath, fresh);
    return { written: true, created: true, totalConcepts: 1 };
  }

  const duplicateIndex = existing.concepts.findIndex(
    (c) => c.concept === opts.concept.concept && c.sourceRid === opts.concept.sourceRid
  );
  if (duplicateIndex >= 0) {
    return {
      written: false,
      created: false,
      totalConcepts: existing.concepts.length
    };
  }

  const updated: BusinessKnowledge = {
    schemaVersion: 1,
    concepts: [...existing.concepts, opts.concept]
  };
  await writeBusinessKnowledgeFile(absolutePath, updated);
  return {
    written: true,
    created: false,
    totalConcepts: updated.concepts.length
  };
}

// ── internal helpers ─────────────────────────────────────────────────

async function writeBusinessKnowledgeFile(
  absolutePath: string,
  knowledge: BusinessKnowledge
): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  const body = renderBusinessKnowledgeBody(knowledge);
  await writeFile(absolutePath, body, 'utf8');
}

/**
 * Append (or create) a security-audit risk-pattern row in
 * `.peaks/project-scan/security-template.md` "Known risks inventory".
 *
 * The on-disk format is a 5-column markdown table (auto-incremented `#`
 * + 4 string fields). Idempotency: same `(value, sourceRid)` tuple is a
 * no-op; the frontmatter is preserved verbatim. The first append replaces
 * the `| (empty) |` placeholder row; subsequent appends go after the
 * table footer.
 */
export async function appendSecurityPattern(
  opts: AuditPatternAppendOptions
): Promise<AuditPatternAppendResult> {
  return appendAuditPatternInventory({
    projectRoot: opts.projectRoot,
    relativePath: SECURITY_TEMPLATE_RELATIVE,
    templateKind: 'security-audit',
    tableHeading: 'Known risks inventory',
    columnHeader: 'Risk pattern',
    row: opts.row
  });
}

/**
 * Append (or create) a perf-audit baseline row in
 * `.peaks/project-scan/perf-template.md` "Known baselines inventory".
 *
 * Same contract as `appendSecurityPattern` (5-column markdown table,
 * auto-incremented `#`, idempotent on `(value, sourceRid)`,
 * frontmatter preserved verbatim).
 */
export async function appendPerfPattern(
  opts: AuditPatternAppendOptions
): Promise<AuditPatternAppendResult> {
  return appendAuditPatternInventory({
    projectRoot: opts.projectRoot,
    relativePath: PERF_TEMPLATE_RELATIVE,
    templateKind: 'perf-audit',
    tableHeading: 'Known baselines inventory',
    columnHeader: 'Baseline',
    row: opts.row
  });
}

/**
 * Append (or create) an audit-output-schema variant row in
 * `.peaks/project-scan/audit-output-schema.md` "Known schema variants".
 *
 * Same contract as `appendSecurityPattern` (5-column markdown table,
 * auto-incremented `#`, idempotent on `(value, sourceRid)`,
 * frontmatter preserved verbatim).
 */
export async function appendAuditSchemaVariant(
  opts: AuditPatternAppendOptions
): Promise<AuditPatternAppendResult> {
  return appendAuditPatternInventory({
    projectRoot: opts.projectRoot,
    relativePath: AUDIT_OUTPUT_SCHEMA_RELATIVE,
    templateKind: 'audit-output-schema',
    tableHeading: 'Known schema variants',
    columnHeader: 'Variant',
    row: opts.row
  });
}
