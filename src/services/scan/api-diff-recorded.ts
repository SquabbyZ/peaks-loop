/**
 * The RECORDED sources for `peaks scan api-diff`: the recorded-interface
 * extractor, re-exporting the source discovery, pairing and name-grep
 * siblings. All three sources are OPTIONAL — absence is reported in the
 * report's `notes`, never silently. `typescript` is not available at runtime,
 * so recorded interfaces are read by the line-based extractor below, whose
 * limits its doc and tests name.
 */

import type { RecordedInterface } from './api-diff-types.js';
import {
  absorbedExtraMember,
  braceBalance,
  hasInlineObject,
  stripComments,
  truncate
} from './api-diff-recorded-extract.js';

export * from './api-diff-recorded-sources.js';
export * from './api-diff-recorded-pairing.js';
export * from './api-diff-recorded-grep.js';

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
      const keywordName = DECLARATION_KEYWORD.exec(line)?.[1];
      if (keywordName !== undefined) {
        // A declaration we cannot read must still be RECORDED as incomplete:
        // ignoring it silently produces no suppression, no note and no line.
        found.push(unreadableDeclaration(keywordName, file));
      }
      i += 1;
      continue;
    }

    const block = readDeclarationBlock(lines, i, match);
    found.push({
      name: match[1] ?? '',
      file,
      members: block.members,
      incompleteReason: fileReason ?? (block.reasons.length > 0 ? block.reasons.join('; ') : null)
    });
    i = block.nextIndex;
  }
  return found;
}

function unreadableDeclaration(name: string, file: string): RecordedInterface {
  return {
    name,
    file,
    members: new Map(),
    incompleteReason:
      'its declaration could not be fully parsed (a nested generic, an intersection, an alias, or a brace on a following line)'
  };
}

function readDeclarationBlock(
  lines: readonly string[],
  startIndex: number,
  match: RegExpExecArray
): { members: Map<string, string>; reasons: string[]; nextIndex: number } {
  const line = lines[startIndex] ?? '';
  const members = new Map<string, string>();
  const reasons: string[] = [];
  if (match[2] !== undefined) {
    reasons.push(
      'it extends a base type, whose inherited members cannot be resolved without a compiler'
    );
  }

  let i = startIndex;
  let depth = braceBalance(line);
  if (depth === 0) {
    reasons.push(
      'its body is written on a single line, which the line-based extractor cannot read'
    );
    return { members, reasons, nextIndex: i + 1 };
  }

  i += 1;
  while (i < lines.length && depth > 0) {
    const bodyLine = lines[i] ?? '';
    if (depth === 1) readMemberLine(bodyLine, members, reasons);
    depth += braceBalance(bodyLine);
    i += 1;
  }
  if (depth > 0) reasons.push('its body never closes, so the file structure collapsed');
  return { members, reasons, nextIndex: i };
}

function readMemberLine(bodyLine: string, members: Map<string, string>, reasons: string[]): void {
  const trimmed = bodyLine.trim();
  if (trimmed === '' || /^[};,]+$/.test(trimmed)) return;
  const member = MEMBER.exec(bodyLine);
  if (member === null) {
    reasons.push(
      `it has a body line the extractor cannot classify (\`${truncate(trimmed)}\`), which may be a member it failed to read`
    );
    return;
  }
  const raw = member[3] ?? '';
  const memberName = member[1] ?? '';
  if (absorbedExtraMember(raw)) {
    reasons.push(
      `it has a body line carrying more than one member (\`${truncate(trimmed)}\`), which the line-based extractor cannot split`
    );
    return;
  }
  const optional = member[2] === '?';
  if (hasInlineObject(raw)) {
    reasons.push('it has a nested inline object member, whose inner fields are not visible');
    members.set(memberName, optional ? 'object | undefined' : 'object');
  } else {
    members.set(memberName, optional ? `${raw} | undefined` : raw);
  }
}
