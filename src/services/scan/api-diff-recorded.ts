/**
 * The RECORDED sources for `peaks scan api-diff`: the recorded-interface
 * extractor, re-exporting the source discovery, pairing and name-grep
 * siblings. All three sources are OPTIONAL — absence is reported in the
 * report's `notes`, never silently. `typescript` is not available at runtime,
 * so recorded interfaces are read by the line-based extractor below, whose
 * limits its doc and tests name.
 */

import type { RecordedInterface } from './api-diff-types.js';

export * from './api-diff-recorded-sources.js';
export * from './api-diff-recorded-pairing.js';
export * from './api-diff-recorded-grep.js';

// ---------------------------------------------------------------------------
// Recorded interface extraction (NO TypeScript compiler)
// ---------------------------------------------------------------------------

/** Removes `//` and block comments while preserving string literals. Regex literals are NOT modelled (documented limit). */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  let inString: string | null = null;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (inString !== null) {
      if (ch === '\\') {
        out += ch + (next ?? '');
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Brace balance, counting neither braces inside string literals nor escapes.
 * Without the string-literal awareness a member like `tpl: '{';` pushed the
 * depth to 2, hid every later member, and swallowed every later interface in
 * the file. Multi-line template literals are tracked across lines.
 *
 * LIMIT: a regex literal containing a brace is still mis-counted; recorded
 * `*-api.types.ts` interfaces do not contain regex literals in practice.
 */
function braceBalance(text: string): number {
  let delta = 0;
  let inString: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '{') delta += 1;
    else if (ch === '}') delta -= 1;
  }
  return delta;
}

const DECLARATION =
  /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)\s*(?:<[^{>]*>)?\s*(?:=\s*)?(?:(extends)\s+[^{]+)?\{/;
/**
 * The fail-safe, anchored on the DECLARATION KEYWORD rather than on the shape
 * of what follows. `<[^{>}]*>` cannot span a nested generic, so
 * `interface X<T extends Record<string, unknown>> {` matched nothing and was
 * dropped in total silence. A declaration we cannot read must still be
 * RECORDED as incomplete.
 */
const DECLARATION_KEYWORD =
  /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)/;
const MEMBER = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*(\??)\s*:\s*(.+?)\s*;?\s*$/;

/**
 * Top-level skeleton of a type text: string literals blanked, bracketed
 * sub-terms collapsed, bracket depth tracked. What remains sits at depth 0 —
 * where a stray member separator can only have come from a SECOND member the
 * line-based reader swallowed into the type.
 */
function typeSkeleton(typeText: string): string {
  let out = '';
  let inString: string | null = null;
  let depth = 0;
  for (let i = 0; i < typeText.length; i += 1) {
    const ch = typeText[i]!;
    if (inString !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '<' || ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      continue;
    }
    if (ch === '>' || ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) out += ch;
  }
  return out;
}

/**
 * True when a captured member type absorbed a second member.
 *
 * `MEMBER` anchors its type capture to `$`, so `id: string; name: string;` on
 * one line was classified cleanly with type `string; name: string` — the member
 * `name` vanished, the type was garbage, and nothing was reported. A member
 * line counts only if it is FULLY consumed: no top-level `;`, and no second
 * `identifier:` at depth 0. A function type like `(a: string) => void` keeps its
 * colon inside parentheses, so it is not flagged.
 */
function absorbedExtraMember(typeText: string): boolean {
  const skeleton = typeSkeleton(typeText);
  if (skeleton.includes(';')) return true;
  return /[A-Za-z_$][\w$]*\s*\??\s*:/.test(skeleton);
}

/** True when a type text contains an object literal opener OUTSIDE a string literal (`Array<{ a: string }>` counts; `'{'` does not). */
function hasInlineObject(typeText: string): boolean {
  let inString: string | null = null;
  for (let i = 0; i < typeText.length; i += 1) {
    const ch = typeText[i]!;
    if (inString !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '{') return true;
  }
  return false;
}

function truncate(text: string, max = 40): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/**
 * Line-based extractor for recorded `*-api.types.ts` interfaces.
 *
 * INVERTED DEFAULT (QA round 2): a line-based reader cannot tell "this line is
 * not a member" from "I failed to read this member", so the model is not
 * "exact unless I found a reason to suppress". It is the opposite — **an
 * interface is COMPLETE only while every depth-1 line in its body is
 * classified**. The first line the extractor cannot classify makes the whole
 * interface INCOMPLETE, which suppresses every exact line for it and emits one
 * note naming it and the reason.
 *
 * That is what catches, without needing to enumerate them in advance: quoted
 * keys, index signatures, multi-line unions (the continuation line is the
 * unclassifiable one), intersections and mapped types (which never reach a body
 * at all — see `DECLARATION_LIKE`), and nested inline objects.
 *
 * KNOWN LIMITS, stated rather than papered over:
 *   - members are matched at depth 1 only; a nested shape is `object` and makes
 *     the interface incomplete rather than being half-read;
 *   - `extends` is unresolvable without a compiler, so such an interface is
 *     incomplete by construction;
 *   - a regex literal containing a brace would still mis-count (`braceBalance`).
 */
export function parseRecordedInterfaces(source: string, file: string): RecordedInterface[] {
  const lines = stripComments(source).split(/\r?\n/);
  const fileBalanced = braceBalance(lines.join('\n')) === 0;
  const fileReason = fileBalanced
    ? null
    : 'the file has unbalanced braces, so its structure could not be read';
  const found: RecordedInterface[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const match = DECLARATION.exec(line);
    if (!match) {
      const keyword = DECLARATION_KEYWORD.exec(line);
      if (keyword) {
        // A declaration we cannot read must still be RECORDED as incomplete:
        // ignoring it silently produces no suppression, no note and no line.
        found.push({
          name: keyword[1]!,
          file,
          members: new Map(),
          incompleteReason:
            'its declaration could not be fully parsed (a nested generic, an intersection, an alias, or a brace on a following line)'
        });
      }
      i += 1;
      continue;
    }

    const name = match[1]!;
    const members = new Map<string, string>();
    const reasons: string[] = [];
    if (match[2] !== undefined) {
      reasons.push(
        'it extends a base type, whose inherited members cannot be resolved without a compiler'
      );
    }

    let depth = braceBalance(line);
    if (depth === 0) {
      reasons.push(
        'its body is written on a single line, which the line-based extractor cannot read'
      );
      i += 1;
    } else {
      i += 1;
      while (i < lines.length && depth > 0) {
        const bodyLine = lines[i] ?? '';
        if (depth === 1) {
          const trimmed = bodyLine.trim();
          if (trimmed !== '' && !/^[};,]+$/.test(trimmed)) {
            const member = MEMBER.exec(bodyLine);
            if (member === null) {
              reasons.push(
                `it has a body line the extractor cannot classify (\`${truncate(trimmed)}\`), which may be a member it failed to read`
              );
            } else if (absorbedExtraMember(member[3]!)) {
              reasons.push(
                `it has a body line carrying more than one member (\`${truncate(trimmed)}\`), which the line-based extractor cannot split`
              );
            } else {
              const optional = member[2] === '?';
              const raw = member[3]!;
              if (hasInlineObject(raw)) {
                reasons.push(
                  'it has a nested inline object member, whose inner fields are not visible'
                );
                members.set(member[1]!, optional ? 'object | undefined' : 'object');
              } else {
                members.set(member[1]!, optional ? `${raw} | undefined` : raw);
              }
            }
          }
        }
        depth += braceBalance(bodyLine);
        i += 1;
      }
      if (depth > 0) reasons.push('its body never closes, so the file structure collapsed');
    }

    found.push({
      name,
      file,
      members,
      incompleteReason: fileReason ?? (reasons.length > 0 ? reasons.join('; ') : null)
    });
  }
  return found;
}
