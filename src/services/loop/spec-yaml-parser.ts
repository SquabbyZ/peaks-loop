// src/services/loop/spec-yaml-parser.ts
//
// The block-structure half of the minimal hand-rolled spec YAML parser:
// classify one indented line at a time and consume nested blocks. Split out of
// `spec-service.ts` so neither half exceeds the raw-line cap; the state machine
// is unchanged.
import { buildSpec } from './spec-service-build.js';
import type { LoopSpec } from './spec-service-types.js';
import {
  hasInlineObjectShape,
  leadingSpaces,
  parseInlineObject,
  parseScalar,
  parseValueOrInlineObject,
  splitTopLevel
} from './spec-yaml-scalars.js';

// ─── minimal hand-rolled YAML parser ────────────────────────────────────

/**
 * Tiny subset of YAML: indented objects + nested arrays of inline objects.
 * Mirrors the workflow yaml parser's shape, with two extensions:
 *  - tolerates inline `{ key: value, key: value }` objects (used for
 *    evaluator entries and termination.strategy/maxCycles), and
 *  - accepts `- kind: foo, gate: bar, scope: baz` (inline objects on
 *    array items).
 *
 * Karpathy §2: hand-rolled to avoid a new dep, same approach as
 * `src/services/workflow/workflow-spec.ts`.
 */
export function parseSpecYaml(raw: string, expectedRid: string): LoopSpec {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('spec yaml: input is empty');
  }
  // Tolerate `---` frontmatter.
  const lines = raw.split(/\r?\n/).filter((l, idx) => !(idx === 0 && l.trim() === '---'));
  const root = parseObjectBlock(lines, 0, 0).value as Record<string, unknown>;
  return buildSpec(root, expectedRid);
}

type ParseResult = { value: unknown; next: number };

/** Discriminated line kinds emitted by `classifyObjectLine`. Drives the
 *  `parseObjectBlock` state machine (PRD-002b slice 3 Commit C —
 *  table-dispatch). Order matters: `indent-back` short-circuits the loop. */
type ObjectLine =
  | { kind: 'blank' }
  | { kind: 'comment' }
  | { kind: 'indent-back' }
  | { kind: 'indent-forward' }
  | { kind: 'kv-inline-object'; key: string; value: string }
  | { kind: 'kv-nested-block'; key: string; value: '' | '|' | '>' }
  | { kind: 'kv-scalar'; key: string; value: string };

function parseObjectBlock(lines: string[], start: number, baseIndent: number): ParseResult {
  const obj: Record<string, unknown> = {};
  let i = start;
  for (; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const cls = classifyObjectLine(line, baseIndent);
    switch (cls.kind) {
      case 'blank':
      case 'comment':
      case 'indent-forward':
        continue;
      case 'indent-back':
        return { value: obj, next: i };
      case 'kv-inline-object':
        obj[cls.key] = parseInlineObject(`${cls.key}: ${cls.value}`);
        continue;
      case 'kv-nested-block': {
        const consumed = consumeNestedBlock(lines, i, line, cls.value);
        obj[cls.key] = consumed.value;
        i = consumed.next - 1;
        continue;
      }
      case 'kv-scalar':
        obj[cls.key] = parseValueOrInlineObject(cls.value);
        continue;
    }
  }
  return { value: obj, next: i };
}

/** Classify a single line at `baseIndent` into a token kind. Pure —
 *  no mutation of the loop index. */
function classifyObjectLine(line: string, baseIndent: number): ObjectLine {
  const trimmed = line.trim();
  if (trimmed === '') return { kind: 'blank' };
  if (trimmed.startsWith('#')) return { kind: 'comment' };
  const indent = leadingSpaces(line);
  if (indent < baseIndent) return { kind: 'indent-back' };
  if (indent > baseIndent) return { kind: 'indent-forward' };
  if (!trimmed.includes(':')) return { kind: 'comment' }; // noise: no `:` → skip
  return classifyKeyValue(trimmed);
}

/** Inspect a trimmed, colon-bearing line and classify its key/value
 *  payload. Delegates the value-shape triage to `classifyValueKind`. */
function classifyKeyValue(trimmed: string): ObjectLine {
  const parts = splitTopLevel(trimmed, ':');
  const key = parts[0] ?? '';
  const value = (parts[1] ?? '').trim();
  switch (classifyValueKind(value)) {
    case 'inline-object':
      return { kind: 'kv-inline-object', key, value };
    case 'nested-block':
      return { kind: 'kv-nested-block', key, value: value as '' | '|' | '>' };
    case 'scalar':
      return { kind: 'kv-scalar', key, value };
  }
}

/** Triage the post-colon value string. Returns the kind that the
 *  caller should produce. The inline-object check delegates to
 *  `hasInlineObjectShape`; the nested-block check covers YAML's
 *  three block-scalar placeholders. */
function classifyValueKind(value: string): 'inline-object' | 'nested-block' | 'scalar' {
  if (value.length > 0 && hasInlineObjectShape(value)) return 'inline-object';
  if (value === '' || value === '|' || value === '>') return 'nested-block';
  return 'scalar';
}

/** Consume the nested block (array or object) under a `kv-nested-block`
 *  line. Returns the parsed value plus the index past the last consumed
 *  line (caller subtracts 1 before the for-loop increment). When the
 *  next line is NOT indented further, returns a null / empty scalar and
 *  `next = i + 1` so the caller lands on the line after the kv marker. */
function consumeNestedBlock(
  lines: string[],
  i: number,
  line: string,
  value: '' | '|' | '>'
): { value: unknown; next: number } {
  const next = lines[i + 1] ?? '';
  const nextIndent = leadingSpaces(next);
  const ownIndent = leadingSpaces(line);
  if (nextIndent > ownIndent) {
    if (next.trim().startsWith('- ')) {
      const arrRes = parseArrayBlock(lines, i + 1, nextIndent);
      return { value: arrRes.value, next: arrRes.next };
    }
    const objRes = parseObjectBlock(lines, i + 1, nextIndent);
    return { value: objRes.value, next: objRes.next };
  }
  // Block-style scalar placeholder with no children — keep the original
  // behaviour: `|` / `>` collapse to `''`, empty value to `null`.
  return { value: value === '|' || value === '>' ? '' : null, next: i + 1 };
}

function parseArrayBlock(lines: string[], start: number, baseIndent: number): ParseResult {
  const arr: unknown[] = [];
  let i = start;
  for (; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (shouldSkipArrayLine(line, baseIndent)) continue;
    if (leadingSpaces(line) < baseIndent) return { value: arr, next: i };
    const trimmed = line.trim();
    if (!trimmed.startsWith('- ')) continue;
    arr.push(parseArrayItem(trimmed.slice(2).trim()));
  }
  return { value: arr, next: i };
}

function shouldSkipArrayLine(line: string, baseIndent: number): boolean {
  if (line.trim() === '' || line.trim().startsWith('#')) return true;
  if (leadingSpaces(line) > baseIndent) return true; // tolerate noise
  return false;
}

function parseArrayItem(item: string): unknown {
  if (item.startsWith('{') && item.endsWith('}')) {
    return parseInlineObject(item.slice(1, -1).trim());
  }
  if (item.includes(':')) {
    // Inline object on array item (e.g. `- kind: foo, gate: bar`).
    return parseInlineObject(item);
  }
  return parseScalar(item);
}
