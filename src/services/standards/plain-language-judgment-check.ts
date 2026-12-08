/**
 * Plain language at judgment points — the fourth loop-engineering readiness rule.
 *
 * WHAT IT READS. Only a judgment question and the labels of the options under it:
 * an `AskUserQuestion` `question:` / `label:` field (inside its fenced block or
 * outside one), a quoted confirmation question, an option-table row, or a list
 * item introduced by a choice line. A description, a rationale, a fenced block
 * that is not an `AskUserQuestion` block, and ordinary prose are never inspected,
 * because those are exactly where a term is legitimately explained.
 *
 * WHAT IT FLAGS. A term from the canonical term map, matched case-insensitively
 * on word boundaries, in a judgment string that carries no gloss for it. The map,
 * the gloss rule and the exception workflow are written down once in
 * `.peaks/standards/common/plain-language.md`; this module is their executable
 * form. The bundled scorer's dependency-free mirror must produce byte-identical
 * findings, and the parity test holds the two together.
 *
 * ADVISORY HERE, HARD IN THE RATCHET. The readiness lint keeps `ok` true when
 * plain-language findings are the only findings, so existing skill debt never
 * turns the shared readiness gate red. The whole-tree ratchet test in
 * `tests/unit/standards/plain-language-judgment.test.ts` is the hard gate, and
 * it compares findings by file + term + moment + excerpt digest, never by line.
 */

import { createHash } from 'node:crypto';

/** Which judgment string carried the term. */
export type PlainLanguageMoment = 'question' | 'option-label';

/** One finding. `line` is 1-based and never part of the baseline identity. */
export type PlainLanguageFinding = {
  readonly line: number;
  readonly term: string;
  readonly moment: PlainLanguageMoment;
  readonly excerpt: string;
};

import { PLAIN_LANGUAGE_TERMS, type PlainLanguageTerm } from './plain-language-terms.js';

export { PLAIN_LANGUAGE_TERMS };
export type { PlainLanguageTerm };

/** The finding prefix every rule-5 line starts with. */
export const PLAIN_LANGUAGE_FINDING_PREFIX = 'plain-language-at-judgment:';

type TermMatcher = PlainLanguageTerm & { readonly pattern: RegExp };

/** One word-bounded, case-insensitive matcher per map row. */
const TERM_MATCHERS: ReadonlyArray<TermMatcher> = PLAIN_LANGUAGE_TERMS.map((entry) => ({
  ...entry,
  pattern: new RegExp(
    `\\b${entry.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}\\b`,
    'i'
  )
}));

/** Lead-ins that mark a one-sentence gloss in the same string. */
const GLOSS_LEAD_INS = ['即', '也就是', '意思是', 'means', '用大白话说', '简单说'] as const;

/** Any CJK character is enough to read a parenthetical as an explanation. */
const CJK = /[\u3400-\u9fff]/;

/** A backticked file path is not a label (matching rule 2). */
const BACKTICKED_PATH = /`[^`\n]*\/[^`\n]*`/g;

/** Excerpt cap, matching the other readiness findings. */
const EXCERPT_LIMIT = 100;

/** How far up an option list its introducing paragraph is searched for. */
const INTRO_LOOKBACK = 12;

const QUESTION_END = /[?？][\s*_`"'”’」』)）]*$/;
const FIELD_LINE = /^\s*-?\s*(?:question|label|header)\s*:\s*(.*)$/i;
const DESCRIPTION_FIELD = /^\s*-?\s*description\s*:/i;
const OPTION_TABLE_HEADER = /^\s*\|\s*(?:option|choice|选项)\s*\|/i;
const TABLE_ROW = /^\s*\|/;
const LIST_ITEM = /^\s*(?:[-*]|\d+[.)])\s+/;
const CONTINUATION = /^\s{2,}\S/;
const OPTION_INTRO = /AskUserQuestion|选项/i;
const FENCE = /^\s*```/;
const HEADING = /^\s*#{1,6}\s/;

/**
 * Is the parenthetical an explanation? It names the plain phrase, holds a CJK
 * character, or reads as more than one word. A one-word tag such as
 * `(Recommended)` explains nothing and opens no exception.
 */
function isExplanatory(content: string, plain: string): boolean {
  if (content.includes(plain)) return true;
  if (CJK.test(content)) return true;
  return content.trim().split(/\s+/).length > 1;
}

/**
 * Does the judgment string gloss `match`? A parenthetical adjoining the term, or
 * a recognised lead-in anywhere in the same string, is enough.
 */
function isGlossed(text: string, match: RegExpExecArray, plain: string): boolean {
  const after = text.slice(match.index + match[0].length).replace(/^[`\s:：]*/, '');
  const open = after[0];
  if (open === '(' || open === '（') {
    const close = open === '(' ? ')' : '）';
    const end = after.indexOf(close);
    if (end > 0 && isExplanatory(after.slice(1, end), plain)) return true;
  }
  const lowered = text.toLowerCase();
  return GLOSS_LEAD_INS.some((lead) => lowered.includes(lead.toLowerCase()));
}

/** A row's table is an option table when the table's header row says so. */
function isOptionTableRow(lines: readonly string[], index: number): boolean {
  if (!TABLE_ROW.test(lines[index] ?? '')) return false;
  let top = index;
  while (top > 0 && TABLE_ROW.test(lines[top - 1] ?? '')) top -= 1;
  return top !== index && OPTION_TABLE_HEADER.test(lines[top] ?? '');
}

/** Does this line end the paragraph an option list is introduced by? */
function endsParagraph(line: string): boolean {
  return (
    line.trim().length === 0 || HEADING.test(line) || LIST_ITEM.test(line) || TABLE_ROW.test(line)
  );
}

/** The paragraph above an option list. Sibling items and blank lines are skipped. */
function introducingText(lines: readonly string[], index: number): string {
  const at = (cursor: number): string => lines[cursor] ?? '';
  let cursor = index - 1;
  while (
    cursor >= 0 &&
    (LIST_ITEM.test(at(cursor)) || CONTINUATION.test(at(cursor)) || at(cursor).trim().length === 0)
  ) {
    cursor -= 1;
  }
  const block: string[] = [];
  while (cursor >= 0 && block.length < INTRO_LOOKBACK && !endsParagraph(at(cursor))) {
    block.push(at(cursor));
    cursor -= 1;
  }
  return block.reverse().join(' ');
}

/** Is this question line one of the skill's own self-check questions? */
function isSelfCheck(lines: readonly string[], index: number): boolean {
  let start = index;
  while (start > 0) {
    const above = lines[start - 1] ?? '';
    if (above.trim().length === 0 || HEADING.test(above) || LIST_ITEM.test(above)) break;
    start -= 1;
  }
  return /^\s*(?:\*\*)?Self-check\b/i.test(lines[start] ?? '');
}

/** Blank backticked file paths so a path segment is never read as a label. */
function withoutBacktickedPaths(text: string): string {
  return text.replace(BACKTICKED_PATH, (span) => ' '.repeat(span.length));
}

/** An `AskUserQuestion`-style field value, or null when the line is not one. */
function fieldText(line: string): string | null {
  const field = FIELD_LINE.exec(line);
  return field === null ? null : (field[1] ?? '');
}

/**
 * Which fenced blocks are `AskUserQuestion` blocks. Only those are read; every
 * other fence is skipped, so a `question:` key in a YAML or JSON sample is not
 * a judgment string.
 */
function askFenceLines(lines: readonly string[]): boolean[] {
  const ask = lines.map(() => false);
  let open = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (!FENCE.test(lines[index] ?? '')) continue;
    if (open < 0) {
      open = index;
      continue;
    }
    const block = lines.slice(open, index + 1).join('\n');
    const isAsk = block.includes('AskUserQuestion');
    for (let cursor = open; cursor <= index; cursor += 1) ask[cursor] = isAsk;
    open = -1;
  }
  return ask;
}
/** The option label a line carries, or null when the line carries none. */
function optionLabelText(lines: readonly string[], index: number, line: string): string | null {
  if (isOptionTableRow(lines, index)) {
    return (/^[^|]*\|([^|]*)/.exec(line)?.[1] ?? '').trim();
  }
  if (!LIST_ITEM.test(line)) return null;
  const intro = introducingText(lines, index);
  return /[:：]\s*$/.test(intro) && OPTION_INTRO.test(intro) ? line : null;
}

/** The judgment string on this line, with the moment it belongs to. */
function judgmentMomentOf(
  lines: readonly string[],
  index: number,
  inFence: boolean
): { text: string; moment: PlainLanguageMoment } | null {
  const line = lines[index] ?? '';
  const field = fieldText(line);
  if (field !== null) return { text: field, moment: 'question' };
  if (inFence || DESCRIPTION_FIELD.test(line)) return null;
  const isQuestion = !LIST_ITEM.test(line) && !isSelfCheck(lines, index) && QUESTION_END.test(line);
  if (isQuestion) return { text: line, moment: 'question' };
  const label = optionLabelText(lines, index, line);
  return label === null ? null : { text: label, moment: 'option-label' };
}

/** Every plain-language finding in a SKILL.md text. */
export function findPlainLanguageFindings(skillMdText: string): PlainLanguageFinding[] {
  const lines = skillMdText.split(/\r?\n/);
  const askFences = askFenceLines(lines);
  const findings: PlainLanguageFinding[] = [];
  let inFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence && askFences[index] !== true) continue;
    const judged = judgmentMomentOf(lines, index, inFence);
    if (judged === null) continue;
    const excerpt = line.trim().slice(0, EXCERPT_LIMIT);
    const subject = withoutBacktickedPaths(judged.text);
    for (const matcher of TERM_MATCHERS) {
      const match = matcher.pattern.exec(subject);
      if (match === null || isGlossed(subject, match, matcher.plain)) continue;
      findings.push({ line: index + 1, term: matcher.term, moment: judged.moment, excerpt });
    }
  }
  return findings;
}

/** The rule-5 rendering of one finding, including the judgment moment it came
 * from, so a reader sees file (from the caller), line, term and moment. */
export function formatPlainLanguageFinding(finding: PlainLanguageFinding): string {
  const moment = finding.moment === 'question' ? 'question' : 'option';
  return `${PLAIN_LANGUAGE_FINDING_PREFIX} line ${finding.line} ${finding.term} [${moment}] — ${finding.excerpt}`;
}

/** Push every plain-language finding into a caller's finding list. */
export function checkPlainLanguageAtJudgment(text: string, findings: string[]): void {
  for (const finding of findPlainLanguageFindings(text)) {
    findings.push(formatPlainLanguageFinding(finding));
  }
}

/** The baseline identity: file + term + moment + normalised excerpt digest.
 * Line numbers are deliberately absent, so a pure line shift stays accepted. */
export function plainLanguageFindingKey(file: string, finding: PlainLanguageFinding): string {
  const excerpt = finding.excerpt.replace(/\s+/g, ' ').trim();
  const digest = createHash('sha256').update(excerpt).digest('hex');
  return `${file}|${finding.term}|${finding.moment}|${digest}`;
}
