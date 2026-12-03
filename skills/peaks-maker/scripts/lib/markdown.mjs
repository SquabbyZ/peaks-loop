/**
 * Deterministic markdown helpers for the skill-quality scorer.
 *
 * Dependency-free ESM. Everything here reads a SKILL.md as text — no parser,
 * no LLM, no network. The hygiene block is blanked with the same markers the
 * repo's `loop-engineering-readiness` lint uses, so a shared insert cannot
 * change a skill's score.
 */

export const HYGIENE_OPEN = '<!-- peaks:loop-hygiene';
export const HYGIENE_CLOSE = '<!-- /peaks:loop-hygiene -->';

/**
 * Blank the shared loop-hygiene block, preserving line numbers and every
 * character outside it. A malformed block (one marker, no pair) strips
 * nothing: a scorer that one bad edit can switch off is worse than a false
 * positive.
 */
export function stripHygieneBlock(text) {
  const start = text.indexOf(HYGIENE_OPEN);
  const closeAt = start === -1 ? -1 : text.indexOf(HYGIENE_CLOSE, start);
  if (start === -1 || closeAt === -1) return text;
  const end = closeAt + HYGIENE_CLOSE.length;
  return text.slice(0, start) + text.slice(start, end).replace(/[^\r\n]/g, '') + text.slice(end);
}

/**
 * Remove the shared loop-hygiene block outright, marker lines included.
 *
 * `stripHygieneBlock` blanks to preserve line numbers, which the readiness
 * lint needs. A line COUNT must not inherit that: the block is one shared
 * insert, and an 80-line copy would otherwise move a 530-line skill past the
 * rubric's 600-line cap. This variant is for measurement only.
 */
export function removeHygieneBlock(text) {
  const start = text.indexOf(HYGIENE_OPEN);
  const closeAt = start === -1 ? -1 : text.indexOf(HYGIENE_CLOSE, start);
  if (start === -1 || closeAt === -1) return text;
  const end = closeAt + HYGIENE_CLOSE.length;
  return text.slice(0, start) + text.slice(end);
}

/** Split `---` frontmatter from the markdown body. */
export function splitFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (match === null) {
    return { raw: '', body: text, hasFrontmatter: false };
  }
  return {
    raw: match[1] ?? '',
    body: text.slice((match[0] ?? '').length),
    hasFrontmatter: true
  };
}

/** Strip surrounding single/double quotes from a scalar. */
function unquote(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Apply one `key: value` frontmatter line; returns the last line consumed. */
function applyFrontmatterKey(lines, index, keyMatch, result) {
  const key = keyMatch[1] ?? '';
  const inline = keyMatch[2] ?? '';
  if (key === 'name') result.name = unquote(inline);
  else if (key === 'visibility') result.visibility = unquote(inline);
  else if (key === 'metadata') {
    result.metadataPresent = true;
    result.metadataValid = hasIndentedMapping(lines, index);
  } else if (key === 'description') {
    if (/^[|>][+-]?[ \t]*$/.test(inline.trim())) return readBlockScalar(lines, index, result);
    result.description = unquote(inline);
  }
  return index;
}

/** Read a `description: |` block; returns the last line consumed. */
function readBlockScalar(lines, index, result) {
  const block = [];
  let cursor = index + 1;
  while (cursor < lines.length) {
    const candidate = lines[cursor] ?? '';
    if (candidate.trim().length > 0 && !/^[ \t]/.test(candidate)) break;
    if (candidate.trim().length > 0) block.push(candidate.trim());
    cursor += 1;
  }
  result.description = block.join(' ');
  return cursor - 1;
}

/**
 * Minimal frontmatter reader. It understands the three frontmatter values the
 * rubric scores (`name`, `description`, `visibility`) plus whether `metadata`
 * is a non-empty mapping. It deliberately does not try to be a YAML parser.
 */
export function parseFrontmatter(raw) {
  const lines = raw.split(/\r?\n/);
  const result = {
    name: '',
    description: '',
    visibility: '',
    metadataPresent: false,
    metadataValid: true,
    valid: true
  };

  for (let index = 0; index < lines.length; index += 1) {
    const keyMatch = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/.exec(lines[index] ?? '');
    if (keyMatch !== null) index = applyFrontmatterKey(lines, index, keyMatch, result);
  }

  if (result.description.trim().length === 0) result.valid = false;
  return result;
}

/** Does `metadata:` have at least one indented `key: value` line? */
function hasIndentedMapping(lines, index) {
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const candidate = lines[cursor] ?? '';
    if (candidate.trim().length === 0) continue;
    if (!/^[ \t]/.test(candidate)) return false;
    if (/^[ \t]+[A-Za-z][A-Za-z0-9_-]*:\s*\S/.test(candidate)) return true;
  }
  return false;
}

/**
 * All inline-code spans with their 1-based line number. Only single-line
 * spans: a multi-line span is a code sample, not a path reference.
 */
export function inlineCodeSpans(text) {
  const spans = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const pattern = /`([^`\n]+)`/g;
    let match = pattern.exec(line);
    while (match !== null) {
      spans.push({ token: (match[1] ?? '').trim(), line: index + 1 });
      match = pattern.exec(line);
    }
  }
  return spans;
}

/** Fence state after one line: null outside, or the opening marker character. */
function nextFenceState(line, fence) {
  const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
  if (fenceMatch === null) return fence;
  const marker = (fenceMatch[1] ?? '')[0];
  if (fence === null) return marker;
  return marker === fence ? null : fence;
}

/** Headings outside fenced code blocks, with level and 1-based line number. */
export function headings(text) {
  const found = [];
  let fence = null;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const nextFence = nextFenceState(line, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      continue;
    }
    if (fence !== null) continue;
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch === null) continue;
    found.push({
      level: (headingMatch[1] ?? '').length,
      text: (headingMatch[2] ?? '').trim(),
      line: index + 1
    });
  }
  return found;
}

/** Paragraphs (blank-line separated) that span at least `minLines` lines. */
export function multiLineParagraphs(text, minLines = 2) {
  const blocks = text.split(/\r?\n[ \t]*\r?\n/);
  const paragraphs = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (lines.length >= minLines) paragraphs.push(lines.join('\n').trim());
  }
  return paragraphs;
}

/**
 * Physical line count. A single trailing newline terminates the last line; it
 * does not start another one, so a 600-line file with a final newline is 600
 * lines, not 601 — the difference matters at the rubric's `<= 600` boundary.
 */
export function countLines(text) {
  if (text.length === 0) return 0;
  return text.replace(/\r?\n$/, '').split(/\r?\n/).length;
}
