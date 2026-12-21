// The stack-added audit dimensions a dispatched RD producer must name in its
// audit artifacts.
//
// The handoff gate (`src/services/rd/audit-plan-gate.ts`) refuses an existing
// audit artifact that does not name every `added` dimension of the session's
// dispatch plan, matching each id as a case-insensitive substring of the body.
// The prerequisite table the dispatch prompt is generated from carries markers
// but not these stack ids, so a producer following the table alone was refused
// on dimensions it was never shown — measured on the 2026-12-02..2026-12-21
// window: 16 of the 20 blocked evaluation keys failed `rd:qa-handoff` first on
// `AUDIT_PLAN_DIMENSION_UNCOVERED` (cli profile: path-traversal,
// command-injection, fs-trust; frontend: xss, csp). This renderer puts the same
// ids in front of the producer before the first handoff.
import { getPrerequisitesFor, type RequestType } from './artifact-prerequisites.js';
import {
  auditKindOfArtifact,
  splitDimensionKey,
  type AuditKind,
  type AuditPlan
} from '../rd/stack-dimensions.js';

function quoteAll(markers: readonly string[]): string {
  return markers.map((marker) => `\`${marker}\``).join(', ');
}

function resolveContractPath(relativePath: string, requestId: string): string {
  return relativePath.replace('<rid>', requestId);
}

/**
 * The block section, or `''` when there is no plan or the plan adds nothing.
 * Only the RD role has an audit plan (see `dispatch-audit-plan.ts`).
 */
export function renderStackAddedDimensions(
  plan: AuditPlan | null | undefined,
  requestType: RequestType,
  requestId: string
): string {
  if (plan === null || plan === undefined || plan.added.length === 0) return '';
  const byAudit = new Map<AuditKind, string[]>();
  for (const key of plan.added) {
    const split = splitDimensionKey(key);
    if (split === null) continue;
    const dimensions = byAudit.get(split.audit) ?? [];
    dimensions.push(split.dimension);
    byAudit.set(split.audit, dimensions);
  }
  const prerequisites = getPrerequisitesFor('rd', 'qa-handoff', requestType);
  const lines: string[] = [];
  for (const [audit, dimensions] of byAudit) {
    const row = prerequisites.find(
      (candidate) => auditKindOfArtifact(candidate.relativePath) === audit
    );
    if (row === undefined) continue;
    const path = resolveContractPath(row.relativePath, requestId);
    lines.push(`- \`${path}\` — must name: ${quoteAll(dimensions)}`);
  }
  if (lines.length === 0) return '';
  return (
    `\nStack-added audit dimensions (stack profile \`${plan.profile}\`). The handoff gate matches each id ` +
    'below as a case-insensitive substring of the audit artifact body, so name each one literally — for ' +
    'example a `Dimension coverage:` paragraph in the audit summary:\n' +
    `${lines.join('\n')}\n`
  );
}
