/**
 * Public input/result shapes for the project-scan sediment writer.
 *
 * Business concepts land in `.peaks/project-scan/business-knowledge.md`; the
 * audit-inventory rows land in the v2.12.0 audit templates
 * (security-template.md / perf-template.md / audit-output-schema.md).
 */
import type { BusinessConcept } from './project-scan-types.js';

export interface SedimentAppendOptions {
  readonly projectRoot: string;
  readonly concept: BusinessConcept;
}

export interface SedimentAppendResult {
  /** `true` when the file was rewritten; `false` when the (concept, sourceRid) tuple was already present. */
  readonly written: boolean;
  /** `true` when a new file was created (vs. appended to an existing file). */
  readonly created: boolean;
  /** Total concept rows after the operation. */
  readonly totalConcepts: number;
}

/**
 * Single row of the audit-template inventory tables. The 4-tuple shape
 * mirrors the table layout in `.peaks/project-scan/{security-template,
 * perf-template, audit-output-schema}.md`:
 *
 *   security-template.md  Known risks inventory    Risk pattern
 *   perf-template.md      Known baselines inventory Baseline description
 *   audit-output-schema.md Known schema variants    Variant description
 *
 * The `status` enum follows each template's own status vocabulary:
 *   - security:   active | mitigated | accepted | deprecated
 *   - perf:       active | superseded | deprecated
 *   - audit-schema: active | superseded | deprecated
 *
 * Callers pass the field set appropriate for the table they're
 * appending to; the writer does not enforce which `status` values are
 * legal (the audit skill that wrote the row is authoritative).
 */
export interface AuditPatternRow {
  /** Natural-language description of the pattern (the second column). */
  readonly value: string;
  /** Request-id that first surfaced / established the pattern. */
  readonly sourceRid: string;
  /** Human-readable source pointer (e.g. memory file path). */
  readonly source: string;
  /** Status enum value (template-specific — see docstring above). */
  readonly status: string;
}

export interface AuditPatternAppendOptions {
  readonly projectRoot: string;
  readonly row: AuditPatternRow;
}

export interface AuditPatternAppendResult {
  /** `true` when the file was rewritten; `false` when the (value, sourceRid) tuple was already present. */
  readonly written: boolean;
  /** `true` when a new file was created (vs. appended to an existing file). */
  readonly created: boolean;
  /** Auto-incremented row number assigned to the new row. */
  readonly assignedIndex: number;
  /** Total inventory rows after the operation (excludes the placeholder `| (empty) |` row). */
  readonly totalRows: number;
}
