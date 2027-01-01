/**
 * Karpathy scan service (Slice 5/6 — karpathy-enforcement).
 *
 * Surface-level structural scan for the 4 Karpathy-guidelines
 * sections. Detects simple textual signals in `rd/karpathy-review.md`
 * (or a manually-supplied karpathy review blob) and reports
 * violation counts per guideline. This is a STRUCTURAL scanner, not
 * a semantic reviewer; the semantic review happens in the
 * `karpathy-reviewer` sub-agent (5-way fanout). Pattern follows
 * `orphan-service.ts` and `api-surface-service.ts`.
 *
 * karpathy §2: minimum code, no abstractions, no speculative
 * features.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type {
  KarpathyScanOptions,
  KarpathyScanReport,
  KarpathyViolation,
  KarpathyViolationKind
} from './karpathy-types.js';

export type { KarpathyScanOptions, KarpathyScanReport, KarpathyViolation, KarpathyViolationKind };
export { escapeMarkdown, formatKarpathyMarkdown } from './karpathy-format.js';

const SNIPPET_MAX_CHARS = 120;

/** 4 Karpathy-guidelines heading markers (case-insensitive, prefix-matched). */
const GUIDELINE_MARKERS: Record<KarpathyViolationKind, RegExp> = {
  'think-before-coding': /^#{1,3}\s*(?:§?\s*1\s*[-.)]?\s*)?think\s+before\s+coding/im,
  'simplicity-first': /^#{1,3}\s*(?:§?\s*2\s*[-.)]?\s*)?simplicity\s+first/im,
  'surgical-changes': /^#{1,3}\s*(?:§?\s*3\s*[-.)]?\s*)?surgical\s+changes/im,
  'goal-driven-execution': /^#{1,3}\s*(?:§?\s*4\s*[-.)]?\s*)?goal[-\s]*driven\s+execution/im
};

/** Violation hints keyed by guideline. */
const VIOLATION_HINTS: Record<KarpathyViolationKind, string> = {
  'think-before-coding': 'State assumptions explicitly. Surface tradeoffs. Do not hide confusion.',
  'simplicity-first': 'If 200 lines could be 50, rewrite. No features beyond what was asked.',
  'surgical-changes':
    'Touch only what the user asked. Clean up only your own mess. Every changed line must trace to the request.',
  'goal-driven-execution':
    'Define verifiable success criteria. For multi-step work, state plan + verify checkpoints.'
};

const DEFAULT_REVIEW_FILE = 'rd/karpathy-review.md';

const ANTI_PATTERNS: Array<{ kind: KarpathyViolationKind; re: RegExp; hint: string }> = [
  {
    kind: 'surgical-changes',
    re: /\b(?:TODO|FIXME|XXX|HACK)\b/i,
    hint: 'Found an unresolved TODO/FIXME. Per karpathy §3, complete the work or remove the marker.'
  },
  {
    kind: 'simplicity-first',
    re: /\b(?:temporar(?:y|ily)|workaround|for now|just in case)\b/i,
    hint: 'Found speculative-flexibility language. Per karpathy §2, remove unless the request asked for it.'
  },
  {
    kind: 'goal-driven-execution',
    re: /\b(?:maybe|perhaps|probably|should be fine|we'll see)\b/i,
    hint: 'Weak success criteria. Per karpathy §4, replace with a verifiable check.'
  }
];

export async function scanKarpathy(options: KarpathyScanOptions): Promise<KarpathyScanReport> {
  const reviewRel = options.reviewFile ?? DEFAULT_REVIEW_FILE;
  const abs = join(options.projectRoot, reviewRel);
  const scope = options.scope ?? 'working-tree';

  const violations: KarpathyViolation[] = [];
  const counts = createViolationCounts();
  const sectionCoverage = createSectionCoverage();
  const warnings: string[] = [];

  let body: string;
  try {
    body = await readFile(abs, 'utf8');
  } catch {
    // Per karpathy §1, "surface assumptions" — when the review file is missing
    // we report the gap explicitly. Hard gate behaviour is determined by scope.
    return missingReviewReport(options.projectRoot, reviewRel, scope, {
      counts,
      violations,
      sectionCoverage
    });
  }

  // Section coverage: each of the 4 guidelines should have a heading.
  checkSectionCoverage(body, violations, counts, sectionCoverage);

  // Heuristic violation detection: any line that contains the
  // anti-pattern markers. Single pass over the file; O(n) total.
  collectAntiPatternViolations(body, violations, counts);

  if (violations.length === 0) {
    warnings.push('No anti-patterns detected. Karpathy-Gate passes.');
  }

  return {
    projectRoot: options.projectRoot,
    reviewFile: reviewRel,
    scannedAt: new Date().toISOString(),
    present: true,
    counts,
    totalViolations: violations.length,
    violations,
    sectionCoverage,
    gateAction: violations.length === 0 ? 'pass' : 'warn',
    warnings
  };
}

function createViolationCounts(): Record<KarpathyViolationKind, number> {
  return {
    'think-before-coding': 0,
    'simplicity-first': 0,
    'surgical-changes': 0,
    'goal-driven-execution': 0
  };
}

function createSectionCoverage(): Record<KarpathyViolationKind, boolean> {
  return {
    'think-before-coding': false,
    'simplicity-first': false,
    'surgical-changes': false,
    'goal-driven-execution': false
  };
}

interface MissingReviewInput {
  readonly counts: Record<KarpathyViolationKind, number>;
  readonly violations: KarpathyViolation[];
  readonly sectionCoverage: Record<KarpathyViolationKind, boolean>;
}

function missingReviewReport(
  projectRoot: string,
  reviewRel: string,
  scope: string,
  { counts, violations, sectionCoverage }: MissingReviewInput
): KarpathyScanReport {
  if (scope === 'all') {
    return {
      projectRoot,
      reviewFile: reviewRel,
      scannedAt: new Date().toISOString(),
      present: false,
      counts,
      totalViolations: 0,
      violations,
      sectionCoverage,
      gateAction: 'block',
      warnings: [
        `Karpathy review file missing: ${reviewRel}`,
        'Per karpathy §1 Think Before Coding: state your assumptions. Without a review file, no 5-way fanout evidence is available.',
        'Per karpathy §3 Surgical Changes: touch only what the request requires. The rd:qa-handoff gate is satisfied by rd/karpathy-review-<rid>.md; this scanner has no rid and reads only the back-compat name rd/karpathy-review.md, so a rid-scoped-only slice still reads as missing here. `peaks request transition --state qa-handoff` is the authoritative gate.'
      ]
    };
  }
  return {
    projectRoot,
    reviewFile: reviewRel,
    scannedAt: new Date().toISOString(),
    present: false,
    counts,
    totalViolations: 0,
    violations,
    sectionCoverage,
    gateAction: 'warn',
    warnings: [
      `Karpathy review file missing: ${reviewRel} (scope=${scope}; not blocking).`,
      'Per karpathy §1 Think Before Coding: surface the missing file to the user.'
    ]
  };
}

function checkSectionCoverage(
  body: string,
  violations: KarpathyViolation[],
  counts: Record<KarpathyViolationKind, number>,
  sectionCoverage: Record<KarpathyViolationKind, boolean>
): void {
  for (const kind of Object.keys(GUIDELINE_MARKERS) as KarpathyViolationKind[]) {
    sectionCoverage[kind] = GUIDELINE_MARKERS[kind].test(body);
    if (!sectionCoverage[kind]) {
      violations.push({
        kind,
        line: 1,
        snippet: '(missing section)',
        hint: `Add a heading that matches ${VIOLATION_HINTS[kind]}`
      });
      counts[kind] += 1;
    }
  }
}

// Slice 2.6.1.B: skip lines inside fenced code blocks. Anti-pattern
// phrases like "TODO" or "should be fine" appear legitimately inside
// illustrative code snippets, and flagging them creates noise that
// erodes trust in the structural scanner.
function collectAntiPatternViolations(
  body: string,
  violations: KarpathyViolation[],
  counts: Record<KarpathyViolationKind, number>
): void {
  const lines = body.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const ap of ANTI_PATTERNS) {
      if (ap.re.test(line)) {
        violations.push({
          kind: ap.kind,
          line: i + 1,
          snippet: line.trim().slice(0, SNIPPET_MAX_CHARS),
          hint: ap.hint
        });
        counts[ap.kind] += 1;
      }
    }
  }
}
