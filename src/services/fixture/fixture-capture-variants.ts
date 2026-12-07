/**
 * `src/services/fixture/fixture-capture-variants.ts`
 *
 * Infers an envelope kind from a fixture body and derives the edge-case tags a
 * captured body already exhibits. Split out of `fixture-capture-service.ts` in
 * the size-debt batch: every pattern and returned kind/tag is unchanged.
 */
import type { EdgeCaseVariant, EnvelopeKind } from './fixture-capture-types.js';

export function inferEnvelopeFromBody(body: string): EnvelopeKind {
  if (/^---\n[\s\S]*?verdict\s*:/m.test(body) && /security-audit|## Findings/i.test(body))
    return 'audit-security';
  if (/^---\n[\s\S]*?verdict\s*:/m.test(body) && /perf|baseline|threshold/i.test(body))
    return 'audit-perf';
  if (
    /^## Karpathy-Gate[\s\S]*?gateAction\s*:/m.test(body) ||
    /gateAction\s*:\s*(pass|warn|block)/m.test(body)
  )
    return 'karpathy-review';
  if (/^---$|schemaVersion.*2|sha256\s*:/m.test(body)) return 'prd-handoff';
  if (/^verdict\s*:\s*(pass|return-to-rd|blocked)/m.test(body)) return 'qa-report';
  return 'audit-security';
}

export function deriveEdgeCasesFromRaw(raw: string): ReadonlyArray<EdgeCaseVariant> {
  const cases: EdgeCaseVariant[] = [];
  if (/[：]/.test(raw)) cases.push('chinese-colon');
  if (/\r\n|\uFEFF/.test(raw)) cases.push('yaml-frontmatter-variation');
  if (cases.length === 0) cases.push('historical-canonical');
  return cases;
}
