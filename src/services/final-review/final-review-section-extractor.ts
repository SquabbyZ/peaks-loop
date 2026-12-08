// src/services/final-review/final-review-section-extractor.ts
//
// Deterministic markdown section extraction for section-aware evidence
// delivery. The final-review evidence allocator used to inline only the HEAD of
// an over-cap file, so a 14,842-byte PRD handoff and a 42 KB QA test-cases file
// arrived as front matter and could never back a verdict. For a source that
// declares a `sections` delivery rule this module reads the named headings and
// returns the required sections in declaration order, bounded by the caller's
// per-file cap. No LLM call: it is plain markdown parsing, and the same input
// always yields the same output.
//
// A prefix matches a heading whose OWN text starts with it, case-insensitively.
// A bare `**Goals**` line is not a heading and never matches; `## Goals` and
// `## **Goals**` do. CRLF input is normalised before parsing, so a Windows
// artifact reads the same as a POSIX one.

/** One required section of a source that declares a `sections` rule. */
export interface SectionSpec {
  /** Stable id quoted in the prompt's `SECTIONS:` / `MISSING SECTION:` lines. */
  readonly id: string;
  /** Heading prefixes that name this section (case-insensitive). */
  readonly headingPrefixes: readonly string[];
  /** A matched section shorter than this many bytes counts as missing. */
  readonly minBytes?: number;
}

export interface SectionExtraction {
  /** The required sections, concatenated in declaration order. */
  readonly text: string;
  readonly found: readonly string[];
  readonly missing: readonly string[];
  /** True when the concatenation was cut at the byte cap. */
  readonly truncated: boolean;
}

/** What one collected evidence source's `sections` rule resolved to. */
export interface EvidenceSections extends SectionExtraction {
  /** Every required section was present, so the excerpt is the source's unit. */
  readonly extracted: boolean;
}

/**
 * The PRD handoff's approved-scope evidence. The headings are the producer's
 * OWN: the real handoff carries `## Goals`, `## Non-goals` and
 * `## Acceptance criteria`; it does NOT carry a `## Scope` heading (the scope
 * is the front matter and the raw-input bullet, not a heading), so requiring
 * one made almost every real handoff report MISSING SECTION. `Preserved
 * behavior` belongs to the existing-functionality dimension, not to
 * completeness, and is deliberately not required here.
 */
export const PRD_HANDOFF_SECTIONS: readonly SectionSpec[] = [
  { id: 'goals', headingPrefixes: ['Goals', 'Goal'] },
  { id: 'non-goals', headingPrefixes: ['Non-goals', 'Non goals', 'Out of scope'] },
  { id: 'acceptance-criteria', headingPrefixes: ['Acceptance criteria', 'Acceptance'] }
];

export const QA_TEST_REPORT_SECTIONS: readonly SectionSpec[] = [
  {
    id: 'per-ac-verdict',
    headingPrefixes: ['Per-AC verdict', 'Per-AC', 'Verdict', 'AC results', 'Test results']
  },
  { id: 'blockers', headingPrefixes: ['Blockers', 'Failures', 'Failing'] },
  { id: 'commands', headingPrefixes: ['Commands', 'Test execution', 'Command'] }
];

/**
 * The QA test-cases mapping. The real file's heading is `## Test cases`, and
 * the AC mapping is the table inside it; `## AC→test mapping` is accepted as
 * an alternative prefix when a producer writes it instead, never as a second
 * requirement.
 */
export const QA_TEST_CASES_SECTIONS: readonly SectionSpec[] = [
  {
    id: 'test-cases',
    headingPrefixes: [
      'Test cases',
      'AC→test mapping',
      'AC to test mapping',
      'AC to test',
      'AC mapping',
      'Test mapping'
    ]
  }
];

export const RD_CODE_REVIEW_SECTIONS: readonly SectionSpec[] = [
  { id: 'findings', headingPrefixes: ['Findings'] },
  { id: 'verdict', headingPrefixes: ['Final state', 'Verdict', 'Conclusion'] },
  { id: 'regressions', headingPrefixes: ['What was checked', 'Regressions', 'Regression'] }
];

export const RD_SECURITY_REVIEW_SECTIONS: readonly SectionSpec[] = [
  { id: 'verdict', headingPrefixes: ['Verdict', 'Conclusion'] },
  { id: 'findings', headingPrefixes: ['Findings', 'Residual considerations'] }
];

/** The per-source section rules, keyed for the evidence-source table. */
export const SECTION_RULES = {
  prdHandoff: PRD_HANDOFF_SECTIONS,
  qaTestReport: QA_TEST_REPORT_SECTIONS,
  qaTestCases: QA_TEST_CASES_SECTIONS,
  rdCodeReview: RD_CODE_REVIEW_SECTIONS,
  rdSecurityReview: RD_SECURITY_REVIEW_SECTIONS
} as const;

/** `#` to `######` followed by whitespace; a bold line is deliberately not one. */
const HEADING_LINE = /^(#{1,6})[ \t]+(.+?)[ \t]*$/;

interface MarkdownHeading {
  readonly level: number;
  /** Offset of the heading line's first `#`. */
  readonly start: number;
  /** The heading text with trailing hashes and emphasis markers stripped. */
  readonly name: string;
}

/** Strip the closing hashes and any `**` / `__` emphasis around the heading. */
function normalizeHeadingName(raw: string): string {
  return raw
    .replace(/\s*#+\s*$/, '')
    .replace(/^[*_]+/, '')
    .replace(/[*_]+$/, '')
    .trim();
}

function headingsOf(markdown: string): readonly MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  let offset = 0;
  for (const line of markdown.split('\n')) {
    const match = HEADING_LINE.exec(line);
    if (match !== null) {
      headings.push({
        level: (match[1] as string).length,
        start: offset,
        name: normalizeHeadingName(match[2] as string)
      });
    }
    offset += line.length + 1;
  }
  return headings;
}

function headingMatches(name: string, prefixes: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return prefixes.some((prefix) => lower.startsWith(prefix.toLowerCase()));
}

/**
 * One section's text, heading included, ending at the next heading of the same
 * or a higher level (a nested sub-heading belongs to the section it sits in).
 */
function sectionText(
  markdown: string,
  headings: readonly MarkdownHeading[],
  index: number
): string {
  const heading = headings[index] as MarkdownHeading;
  const next = headings.slice(index + 1).find((candidate) => candidate.level <= heading.level);
  const end = next === undefined ? markdown.length : next.start;
  return markdown.slice(heading.start, end).trim();
}

/** Cut `text` to at most `maxBytes` UTF-8 bytes without splitting a code point. */
function boundText(
  text: string,
  maxBytes: number
): { readonly text: string; readonly truncated: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return { text, truncated: false };
  let used = 0;
  let bounded = '';
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (used + size > maxBytes) break;
    used += size;
    bounded += char;
  }
  return { text: bounded, truncated: true };
}

/**
 * Extract `required` from `markdown`, in declaration order.
 *
 * A section is `found` when a heading matches one of its prefixes and the
 * section meets `minBytes`; the heading line is part of the returned text, so
 * the reviewer can see which section each paragraph came from. When the joined
 * sections exceed `maxBytes`, the tail is cut (the last section is the one that
 * loses bytes, because the sections are concatenated in declaration order).
 */
export function extractSections(
  markdown: string,
  required: readonly SectionSpec[],
  maxBytes: number
): SectionExtraction {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const headings = headingsOf(normalized);
  const found: string[] = [];
  const missing: string[] = [];
  const pieces: string[] = [];

  for (const spec of required) {
    const index = headings.findIndex((heading) =>
      headingMatches(heading.name, spec.headingPrefixes)
    );
    const text = index < 0 ? '' : sectionText(normalized, headings, index);
    const tooShort = spec.minBytes !== undefined && Buffer.byteLength(text, 'utf8') < spec.minBytes;
    if (index < 0 || tooShort) {
      missing.push(spec.id);
      continue;
    }
    found.push(spec.id);
    pieces.push(text);
  }

  const bounded = boundText(pieces.join('\n\n'), maxBytes);
  return { text: bounded.text, found, missing, truncated: bounded.truncated };
}
