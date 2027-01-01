/**
 * format-md-compact — single source of truth for whitespace / decoration
 * normalization across every CLI body-output path.
 *
 * and `peaks request show` (per-artifact) all funnel their `body` field through
 * this helper so the LLM-consumed output is free of blank-line padding,
 * decorative `---` rules, and frontmatter `description:` field-name repeats
 * while preserving every semantically meaningful construct (code fences,
 * setext heading underlines, GFM table syntax, frontmatter, list indentation,
 * inline emphasis, code spans).
 *
 * Pure function: no fs, no I/O. Easy to unit-test (see
 */

export interface FormatMdCompactOptions {
  /** Preserve code-fence (``` ... ```) and frontmatter (--- ... ---) content. Default true. */
  preserveCodeBlocks?: boolean;
  /** Preserve setext heading underlines (===, --- under a text line). Default true. */
  preserveSetextHeadings?: boolean;
  /** Preserve GFM table syntax (| ... | rows). Default true. */
  preserveTables?: boolean;
  /** Collapse 3+ blank lines to 1. Default true. */
  collapseBlankLines?: boolean;
  /** Strip trailing whitespace per line. Default true. */
  stripTrailingWhitespace?: boolean;
  /** Strip decorative `---` lines (lines surrounded by blanks OR trailing final line). Default true. */
  stripDecorativeHorizontalRules?: boolean;
  /** Strip frontmatter `description:` field-name repeat when same value already in body header. Default true. */
  stripFrontmatterDescriptionRepeat?: boolean;
}

import {
  ATX_HEADING_RE,
  collapseMultiBlanks,
  computeSetextUnderlines,
  isDecorativeHorizontalRule,
  isFenceOpenLine,
  isTableLine,
  splitFrontmatter
} from './format-md-compact-internals.js';

function defaultFormatOptions(options: FormatMdCompactOptions): Required<FormatMdCompactOptions> {
  return {
    preserveCodeBlocks: options.preserveCodeBlocks ?? true,
    preserveSetextHeadings: options.preserveSetextHeadings ?? true,
    preserveTables: options.preserveTables ?? true,
    collapseBlankLines: options.collapseBlankLines ?? true,
    stripTrailingWhitespace: options.stripTrailingWhitespace ?? true,
    stripDecorativeHorizontalRules: options.stripDecorativeHorizontalRules ?? true,
    stripFrontmatterDescriptionRepeat: options.stripFrontmatterDescriptionRepeat ?? true
  };
}

export function formatMdCompact(input: string, options: FormatMdCompactOptions = {}): string {
  if (input.length === 0) return input;

  const opts: Required<FormatMdCompactOptions> = defaultFormatOptions(options);

  // 1. Split frontmatter from body (if any). The YAML block lives between
  //    the first line `---` and the second line `---`. We carry it through
  //    unchanged.
  const fm = splitFrontmatter(input);
  const body = fm.body;

  // 2. Walk the body line-by-line, applying the protected-zone rules.
  const normalizedBody = normalizeBody(body, opts);

  // 3. Optional frontmatter `description:` repeat strip. The body's
  //    first ATX heading is compared to the frontmatter `description:`
  //    value; if the description text repeats the heading, the leading
  //    paragraph is dropped. Implemented as a one-shot post-pass.
  const finalBody = opts.stripFrontmatterDescriptionRepeat
    ? stripDescriptionRepeat(normalizedBody, fm.description)
    : normalizedBody;

  // 4. Re-assemble. The frontmatter stays verbatim; the body carries the
  //    normalized text. Match the original layout: if the input had
  //    frontmatter, output is `frontmatter + blank + body`; otherwise
  //    the body is the whole output.
  if (fm.raw === '') {
    return finalBody;
  }
  return fm.raw + '\n' + finalBody;
}

type Protection = 'fence' | 'setext' | 'table' | 'plain';

const HR_REMOVED_SENTINEL = '__PEAKS_HR_REMOVED__';

/**
 * Pre-pass: classify every line into a protected zone (fence / setext
 * underline / table) or `plain`, so the decorative-`---` strip and the
 * trailing-whitespace strip can skip semantic content. We keep three flag
 * bits:
 *   insideFence:   toggled on ``` / ~~~ lines
 *   insideFrontmatterYAML: handled by splitFrontmatter; body has none.
 *   insideTable:   detected by leading-pipe; carried until first non-pipe
 *                  line.
 */
function advanceTableState(
  insideTable: boolean,
  line: string,
  opts: Required<FormatMdCompactOptions>
): { insideTable: boolean; tableZone: boolean } {
  // Entering / continuing a table — first row that looks like a table
  // starts the table zone; the alignment row (|---|) is included.
  if (opts.preserveTables && isTableLine(line)) {
    return { insideTable: true, tableZone: true };
  }
  if (insideTable && !isTableLine(line) && line.trim() !== '') {
    return { insideTable: false, tableZone: false };
  }
  return { insideTable, tableZone: insideTable };
}

function computeProtection(lines: string[], opts: Required<FormatMdCompactOptions>): Protection[] {
  // Compute the `setextUnderlined` markers so the decorative `---` strip can
  // know when a line is a setext H2 underline (semantic) vs a decoration.
  const setextUnderlined = computeSetextUnderlines(lines);

  const protection: Protection[] = [];
  let insideFence = false;
  let insideTable = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (opts.preserveCodeBlocks && isFenceOpenLine(line)) {
      insideFence = !insideFence;
      protection.push('fence');
      continue;
    }
    if (insideFence) {
      protection.push('fence');
      continue;
    }
    if (opts.preserveSetextHeadings && setextUnderlined.has(index)) {
      protection.push('setext');
      continue;
    }
    const tableState = advanceTableState(insideTable, line, opts);
    insideTable = tableState.insideTable;
    protection.push(tableState.tableZone ? 'table' : 'plain');
  }
  return protection;
}

function stripTrailingFor(
  zone: Protection,
  line: string,
  opts: Required<FormatMdCompactOptions>
): string {
  if (zone === 'fence' || !opts.stripTrailingWhitespace) return line;
  return line.replace(/[ \t]+$/u, '');
}

function markDecorativeRule(
  zone: Protection,
  line: string,
  opts: Required<FormatMdCompactOptions>
): string {
  if (zone === 'fence' || zone === 'setext' || zone === 'table') return line;
  if (!opts.stripDecorativeHorizontalRules) return line;
  // Mark for removal: push a sentinel. The blank-line collapse step
  // will merge surrounding blanks.
  return isDecorativeHorizontalRule(line) ? HR_REMOVED_SENTINEL : line;
}

/**
 * Per-line transforms: strip trailing whitespace outside protected zones;
 * mark decorative `---` outside setext / table / fence zones for removal.
 */
function transformLines(
  lines: string[],
  protection: Protection[],
  opts: Required<FormatMdCompactOptions>
): string[] {
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const zone = protection[index] ?? 'plain';
    const trimmed = stripTrailingFor(zone, line, opts);
    out.push(markDecorativeRule(zone, trimmed, opts));
  }
  return out;
}

function normalizeBody(body: string, opts: Required<FormatMdCompactOptions>): string {
  // Walk line-by-line, tracking the protected-zone flags and emitting a
  // transformed line stream.
  const lines = body.split('\n');

  // 1. Pre-pass: classify each line's protected zone.
  const protection = computeProtection(lines, opts);

  // 2. Per-line transforms (trailing whitespace, decorative `---` marking).
  const out = transformLines(lines, protection, opts);

  // 3. Drop the sentinel lines (decorative `---` after classification).
  let collapsed = out.filter((line) => line !== HR_REMOVED_SENTINEL);

  // 4. Collapse 3+ consecutive blank lines into 1. Two blank lines
  //    between two non-blank lines are also collapsed to 1 (matches PRD
  //    R2's "decorative `---` is redundant" rule — the original visual
  //    gap that surrounded the `---` collapses with it).
  if (opts.collapseBlankLines) {
    collapsed = collapseMultiBlanks(collapsed);
  }

  return collapsed.join('\n');
}

function findFirstAtxHeadingIndex(lines: string[]): number {
  let firstHeadingIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line.trim() === '') continue;
    if (ATX_HEADING_RE.test(line)) {
      firstHeadingIndex = index;
    }
    break;
  }
  return firstHeadingIndex;
}

function skipDescriptionParagraph(tail: string[], description: string): number {
  let cursor = 0;
  // Skip blanks.
  while (cursor < tail.length && (tail[cursor] ?? '') === '') {
    cursor += 1;
  }
  // Read the first non-blank paragraph.
  const paragraphStart = cursor;
  while (cursor < tail.length && (tail[cursor] ?? '') !== '') {
    cursor += 1;
  }
  const paragraph = tail.slice(paragraphStart, cursor);
  if (paragraph.join(' ').trim() !== description) {
    // The paragraph doesn't match the description — don't drop it.
    return paragraphStart;
  }
  return cursor;
}

function stripDescriptionRepeat(body: string, description: string | null): string {
  if (description === null || description.length === 0) return body;

  // Find the first ATX heading line. If it equals the frontmatter
  // description text, drop it. Also drop a description-matching paragraph
  // that immediately follows the heading (PRD's "frontmatter description
  // already in body header" case). All other content is preserved.
  const lines = body.split('\n');
  const firstHeadingIndex = findFirstAtxHeadingIndex(lines);
  if (firstHeadingIndex < 0) return body;

  const headingText = (lines[firstHeadingIndex] ?? '').replace(/^#{1,6}\s+/, '').trim();
  if (headingText !== description) return body;

  // Walk past the heading, then past any blank lines, then past the
  // matching description paragraph (if present). Anything after the
  // description paragraph is the body we want to keep.
  const tail = lines.slice(firstHeadingIndex + 1);
  const kept = tail.slice(skipDescriptionParagraph(tail, description));
  if (kept.length === 0) return '';
  return kept.join('\n');
}
