/**
 * P2-b Themes H-K + M-P — references/*.md shape enforcers.
 *
 * Slice #7 L2.4. Each enforcer is a pure function that walks
 * `references/*.md` and returns `readonly LintHit[]`. The audit
 * service (`red-lines-service.ts`) is responsible for the
 * walk; this file is pattern-only.
 *
 * Themes covered here:
 *   H — reference structural shape (3 enforcers)
 *   I — reference cross-references (3 enforcers)
 *   J — reference size + structure (3 enforcers)
 *   K — loadStrategy behavior (2 enforcers)  [re-exported from -content]
 *   M — inline shell patterns (3 enforcers)   [re-exported from -content]
 *   N — code blocks (3 enforcers)             [re-exported from -content]
 *   O — permissions + numbers (2 enforcers)   [re-exported from -content]
 *   P — dogfooding (2 enforcers)              [re-exported from -content]
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { LintHit } from './lint-style.js';
import { findLine, hit, type ReferenceFile } from './lint-reference-shape-helpers.js';

export type { ReferenceFile } from './lint-reference-shape-helpers.js';
export {
  lintCodeBlockLanguage,
  lintLoadStrategyAlwaysCacheable,
  lintLoadStrategyMatchesSize,
  lintLoadStrategyOnDemandFallback,
  lintNoAbsolutePaths,
  lintNoBashHeredoc,
  lintNoChmod777,
  lintNoCurlPipeBash,
  lintNoFakePrompt,
  lintNoMagicNumbers,
  lintNoSudo,
  lintSkillCitesEveryReference,
  readReferenceFiles
} from './lint-reference-shape-content.js';

const H1_TITLE_PATTERN = /^#\s+\S/m;
const TASK_LEVELS_PATTERN = /(applicableTaskLevels|task levels:|applies to (L1a|L1b|L2|L3|L4))/i;
const SEE_ALSO_HEADING = /^##\s+(See also|Related|References)\b/im;
const H2_HEADING = /^##\s+\S/gm;
const OVERVIEW_HEADING = /^##\s+Overview\b/im;

/**
 * PRD-002b slice 2 — extract cross-cutting thresholds used by
 * multiple enforcers (file-size cap, magic-number digit floor).
 * The ≤800-line and ≤12-H2 caps live in named constants below; the
 * remaining per-rule spec literals (≤10 magic digits, top-N
 * aggregation cap) stay inline because they ARE the rule spec. Names
 * here describe the role only.
 */
const OVERVIEW_TOP_SEARCH_LINES = 30;
const OVERVIEW_MIN_LINE_COUNT = 200;
const MAX_REFERENCE_LINES = 800;
const MAX_H2_HEADINGS = 12;

// ==================== Theme H — structural shape ====================

export function lintH1TitleRequired(ref: ReferenceFile): readonly LintHit[] {
  if (H1_TITLE_PATTERN.test(ref.body)) return [];
  return [
    hit({
      catalogId: 'rl-ref-h1-title-required-001',
      rule: 'every references/*.md starts with `# <title>`',
      file: ref.path,
      line: 1,
      matchedText: '(missing `# <title>` first-line heading)'
    })
  ];
}

export function lintApplicableTaskLevels(ref: ReferenceFile): readonly LintHit[] {
  if (TASK_LEVELS_PATTERN.test(ref.body)) return [];
  return [
    hit({
      catalogId: 'rl-ref-applicable-task-levels-declared-001',
      rule: 'every references/*.md declares applicableTaskLevels',
      file: ref.path,
      line: 1,
      matchedText: '(missing applicableTaskLevels declaration)'
    })
  ];
}

export function lintSeeAlsoSection(ref: ReferenceFile): readonly LintHit[] {
  if (SEE_ALSO_HEADING.test(ref.body)) return [];
  return [
    hit({
      catalogId: 'rl-ref-see-also-section-001',
      rule: 'every references/*.md has a `## See also` section',
      file: ref.path,
      line: 1,
      matchedText: '(missing `## See also` (or `## Related` / `## References`) section)'
    })
  ];
}

// ==================== Theme I — cross-references ====================

export function lintCrossRefResolves(
  ref: ReferenceFile,
  refsDir: string,
  siblings: readonly string[]
): readonly LintHit[] {
  const hits: LintHit[] = [];
  // Match `../<file>.md` or `references/<file>.md` or `<file>.md` style.
  const linkPattern =
    /\[([^\]]+)\]\((?:\.\/|\.\.\/)?(?:references\/)?([\w./-]+\.md)(?:#[\w-]+)?\)/g;
  let m: RegExpExecArray | null;
  while ((m = linkPattern.exec(ref.body)) !== null) {
    const target = m[2] ?? '';
    if (!target) continue;
    const candidates = [
      join(refsDir, target),
      join(refsDir, '..', target),
      join(refsDir, '..', '..', target)
    ];
    const exists = candidates.some((c) => existsSync(c)) || siblings.includes(target);
    if (!exists) {
      const line = ref.body.slice(0, m.index ?? 0).split('\n').length;
      hits.push(
        hit({
          catalogId: 'rl-ref-cross-ref-resolves-001',
          rule: 'every `../<file>.md` link from a reference resolves',
          file: ref.path,
          line,
          matchedText: target
        })
      );
    }
  }
  return hits;
}

export function lintNoSelfReference(ref: ReferenceFile): readonly LintHit[] {
  const basename = ref.name;
  // Match `[text](<basename>)` (exact or with section fragment).
  const re = new RegExp(`\\]\\(${basename}(?:#[\\w-]+)?\\)`);
  if (!re.test(ref.body)) return [];
  const line = findLine(ref.lines, re);
  return [
    hit({
      catalogId: 'rl-ref-no-self-reference-001',
      rule: 'no reference file links to itself',
      file: ref.path,
      line: line === -1 ? 1 : line,
      matchedText: `(self-link to ${basename})`
    })
  ];
}

function isOrphanLinkTarget(target: string): boolean {
  if (!target || target.startsWith('http') || target.startsWith('mailto:')) return false;
  if (target.endsWith('.md') || target.endsWith('.json') || target.endsWith('.ts')) return false;
  // Bare word: probably an anchor link; skip.
  return target.includes('/') || target.includes('.');
}

export function lintNoOrphanLink(ref: ReferenceFile): readonly LintHit[] {
  // Heuristic: a markdown link to a non-.md URL with no protocol
  // and no recognized image extension is an orphan. We do a soft
  // pass here — the strict version is `lintCrossRefResolves`
  // above; this one is a defensive backstop for paths the strict
  // version doesn't catch.
  const hits: LintHit[] = [];
  const linkPattern = /\[([^\]]+)\]\(([\w./-]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = linkPattern.exec(ref.body)) !== null) {
    const target = m[2] ?? '';
    if (!isOrphanLinkTarget(target)) continue;
    const line = ref.body.slice(0, m.index ?? 0).split('\n').length;
    hits.push(
      hit({
        catalogId: 'rl-ref-no-orphan-link-001',
        rule: 'no link to a non-existent file or section',
        file: ref.path,
        line,
        matchedText: target
      })
    );
  }
  return hits;
}

// ==================== Theme J — size + structure ====================

export function lintLineCountLe800(ref: ReferenceFile): readonly LintHit[] {
  if (ref.lines.length <= MAX_REFERENCE_LINES) return [];
  return [
    hit({
      catalogId: 'rl-ref-line-count-le-800-001',
      rule: 'each reference ≤ 800 lines (Karpathy 4 原则 §2.3)',
      file: ref.path,
      line: 1,
      matchedText: `(line count ${ref.lines.length} > 800)`
    })
  ];
}

export function lintH2CountLe12(ref: ReferenceFile): readonly LintHit[] {
  const matches = ref.body.match(H2_HEADING) ?? [];
  if (matches.length <= MAX_H2_HEADINGS) return [];
  return [
    hit({
      catalogId: 'rl-ref-h2-count-le-12-001',
      rule: 'at most 12 `## <heading>` per reference',
      file: ref.path,
      line: 1,
      matchedText: `(h2 count ${matches.length} > 12)`
    })
  ];
}

export function lintOverviewNearTop(ref: ReferenceFile): readonly LintHit[] {
  if (ref.lines.length <= OVERVIEW_MIN_LINE_COUNT) return [];
  if (findLine(ref.lines.slice(0, OVERVIEW_TOP_SEARCH_LINES), OVERVIEW_HEADING) !== -1) return [];
  return [
    hit({
      catalogId: 'rl-ref-overview-section-near-top-001',
      rule: 'long references (>200 lines) must have `## Overview` within the first 30 lines',
      file: ref.path,
      line: 1,
      matchedText: '(missing `## Overview` near top of long reference)'
    })
  ];
}
