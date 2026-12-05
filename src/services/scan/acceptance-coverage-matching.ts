/**
 * Reference resolution for `peaks scan acceptance-coverage`.
 *
 * Split out of `acceptance-coverage-service.ts` (file-size cap). Two id
 * vocabularies name the same criterion: the positional id the extractor mints,
 * and the explicit label a PRD writes in the criterion's own text. A reference
 * that resolves to neither is still an INVALID reference — the alias support
 * widens what is accepted, never what is judged.
 */
import type { AcceptanceItem, CoverageEntry, TestCase } from './acceptance-coverage-service.js';

export type InvalidReference = { testCaseTitle: string; reference: string };

export type CoverageBuild = {
  coverage: CoverageEntry[];
  uncovered: AcceptanceItem[];
  invalidReferences: InvalidReference[];
};

/** An explicit label a criterion carries in its own text (prefix + alphanumeric segments). */
const LEADING_AC_LABEL = /^(A\d+|AC-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\b/i;

/** The bare and acceptance-prefixed id shapes both name the same positional item. */
const POSITIONAL_REF = /^(?:A|AC)-?(\d+)$/;

/**
 * Map every explicit label a criterion declares to its positional id. PRDs
 * write the acceptance-prefixed vocabulary while the extractor numbers items
 * positionally; the labels are aliases, not replacements, so the positional
 * id stays stable.
 */
function criterionAliases(items: readonly AcceptanceItem[]): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const item of items) {
    const label = LEADING_AC_LABEL.exec(item.text.trim());
    const raw = label?.[1];
    if (raw === undefined) continue;
    const key = raw.toUpperCase();
    if (!aliases.has(key)) aliases.set(key, item.id);
  }
  return aliases;
}

/**
 * Resolve a QA reference to a canonical item id, or `null` when it names no
 * criterion. A reference to a criterion that does not exist stays invalid.
 */
function canonicalAcceptanceId(
  ref: string,
  items: readonly AcceptanceItem[],
  aliases: ReadonlyMap<string, string>
): string | null {
  const upper = ref.trim().toUpperCase();
  if (upper.length === 0) return null;
  const explicit = aliases.get(upper);
  if (explicit !== undefined) return explicit;
  const positional = POSITIONAL_REF.exec(upper);
  const digits = positional?.[1];
  if (digits === undefined) return null;
  const id = `A${digits}`;
  return items.some((item) => item.id === id) ? id : null;
}

export function buildCoverage(items: AcceptanceItem[], cases: TestCase[]): CoverageBuild {
  const coverageMap = new Map<string, string[]>();
  for (const item of items) coverageMap.set(item.id, []);
  const aliases = criterionAliases(items);

  const invalidReferences: InvalidReference[] = [];

  for (const testCase of cases) {
    for (const ref of testCase.acceptanceIds) {
      const canonical = canonicalAcceptanceId(ref, items, aliases);
      if (canonical === null) {
        invalidReferences.push({ testCaseTitle: testCase.title, reference: ref });
        continue;
      }
      coverageMap.get(canonical)?.push(testCase.title);
    }
  }

  const coverage: CoverageEntry[] = items.map((item) => ({
    acceptanceId: item.id,
    acceptanceText: item.text,
    testCases: coverageMap.get(item.id) ?? []
  }));
  const uncovered = items.filter((item) => (coverageMap.get(item.id) ?? []).length === 0);
  return { coverage, uncovered, invalidReferences };
}
