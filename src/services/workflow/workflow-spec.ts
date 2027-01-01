/**
 * peaks-workflow v3.0.0 — Slice A.1 + Slice B.1
 *
 * Schema for `.peaks/workflows/<id>.yaml` (text + git, reviewable per ADR
 * 0007 v2 concern #1). Workflows are the WHO/HOW/WITH-WHAT layer; SOPs
 * remain the WHAT layer (gate definitions). Workflows reference SOPs
 * for their gates — never duplicate gate logic.
 *
 * The schema is intentionally narrow on v3.0.0:
 *  - phases[] (ordered or grouped for parallelism)
 *  - gates[] (sop-id references — the leaf primitive)
 *  - evaluators[] (native evaluator types the runtime can call directly
 *    without LLM scheduling)
 *  - contextSnapshot (files + scope the LLM/worker should preload)
 *  - budget (token + wall + cycle caps)
 *
 * Karpathy §2 Simplicity First: no external framework, no DSL, no new
 * IO. Pure types + a single `parseWorkflowYaml` / `lintWorkflowSpec`
 * pair. Anything more elaborate (e.g. conditionals on outputs) belongs
 * in a future minor.
 *
 * File budget: 300 raw lines (the cap decided by
 * `src/services/scan/file-size-policy.ts`). This file holds the parser;
 * the private constants and build helpers live in
 * `workflow-spec-builders.ts` (wave-5 hoist); types live in
 * `workflow-spec-types.ts`; YAML field helpers live in
 * `workflow-spec-yaml.ts`; lint lives in `workflow-spec-lint.ts`.
 * The re-export shim at the bottom preserves the original public surface
 * so external callers (`workflow-loader.ts`, `loop-eval-commands.ts`,
 * `evaluator-dispatcher.ts`) compile unchanged.
 */

import { leadingSpaces, parseScalar } from './workflow-spec-yaml.js';
import { buildSpec } from './workflow-spec-builders.js';
import type { WorkflowSpec } from './workflow-spec-types.js';

type Frame =
  | { kind: 'object'; container: Record<string, unknown>; key: string }
  | { kind: 'array'; container: unknown[]; key: string };

function pushChild(parent: Frame, childKey: string, child: unknown): void {
  if (parent.kind === 'object') {
    parent.container[childKey] = child;
  }
}

/** Pop the stack to the correct depth (indent 0 → root only). */
function popStackToIndent(stack: Frame[], indent: number): void {
  while (stack.length > 1) {
    const expectedIndent = (stack.length - 1) * 2;
    if (indent <= expectedIndent - 2) {
      stack.pop();
    } else {
      break;
    }
  }
}

/** Open a new top-level key as an object or array container. */
function openTopLevelKey(
  top: Frame,
  trimmed: string,
  lines: string[],
  { i, stack }: { i: number; stack: Frame[] }
): void {
  const key = trimmed.slice(0, -1);
  const peek = (lines[i + 1] ?? '').trim();
  if (peek.startsWith('- ') || peek === '-') {
    const arr: unknown[] = [];
    pushChild(top, key, arr);
    stack.push({ kind: 'array', container: arr, key });
  } else {
    const obj: Record<string, unknown> = {};
    pushChild(top, key, obj);
    stack.push({ kind: 'object', container: obj, key });
  }
}

/** A `<key>: <scalar>` line at column 0. */
function parseTopLevelScalar(top: Frame, trimmed: string): void {
  const key = trimmed.split(':')[0] ?? '';
  const value = trimmed.split(':').slice(1).join(':').trim();
  pushChild(top, key, parseScalar(value));
}

/**
 * Array item — peek the next line for a nested-key continuation. Detects
 * `- files:` (nested array), `- id: foo` (inline object) or `- src/foo`
 * (scalar).
 */
interface ArrayItemContext {
  readonly lines: string[];
  readonly i: number;
  readonly indent: number;
  readonly stack: Frame[];
}

function parseArrayItem(
  top: Frame & { kind: 'array' },
  itemText: string,
  context: ArrayItemContext
): void {
  const { lines, i, indent, stack } = context;
  const nextLine = (lines[i + 1] ?? '').trim();
  const nextIndent = leadingSpaces(lines[i + 1] ?? '');
  if (
    itemText.endsWith(':') &&
    (nextLine.startsWith('- ') || nextLine === '-') &&
    nextIndent > indent
  ) {
    // Nested array under object.
    const obj: Record<string, unknown> = {};
    const childKey = itemText.slice(0, -1);
    obj['__pendingArrayKey'] = childKey;
    top.container.push(obj);
    // We push a new frame so subsequent `- ` lines belong to the inner array.
    stack.push({
      kind: 'array',
      container: top.container,
      key: childKey
    });
    // Convert the last pushed object into { [childKey]: [] } and push the
    // array as a new frame.
    const arr: unknown[] = [];
    const placeholder = { [childKey]: arr } as Record<string, unknown>;
    top.container.pop();
    top.container.push(placeholder);
    stack[stack.length - 1] = { kind: 'array', container: arr, key: childKey };
  } else if (itemText.includes(':')) {
    // Inline object.
    const obj: Record<string, unknown> = {};
    const inlineParts = itemText.split(':');
    obj[inlineParts[0] ?? ''] = parseScalar(inlineParts.slice(1).join(':').trim());
    top.container.push(obj);
    stack.push({ kind: 'object', container: obj, key: inlineParts[0] ?? '' });
  } else {
    top.container.push(parseScalar(itemText));
  }
}

/** Continuation of the last array object. */
function parseArrayContinuation(top: Frame & { kind: 'array' }, trimmed: string): void {
  const lastItem = top.container[top.container.length - 1];
  if (
    lastItem !== undefined &&
    lastItem !== null &&
    typeof lastItem === 'object' &&
    !Array.isArray(lastItem)
  ) {
    const parts = trimmed.split(':');
    const key = parts[0] ?? '';
    const value = parts.slice(1).join(':').trim();
    (lastItem as Record<string, unknown>)[key] = parseScalar(value);
  }
}

/** Read a literal (`|`) or folded (`>`) block scalar starting after line `i`. */
function readBlockScalar(
  lines: string[],
  i: number,
  indent: number,
  value: string
): { text: string; nextIndex: number } {
  const blockLines: string[] = [];
  const blockIndent = indent + 2;
  let j = i + 1;
  while (j < lines.length) {
    const bl = lines[j] ?? '';
    if (bl.trim() === '') {
      blockLines.push('');
      j++;
      continue;
    }
    if (leadingSpaces(bl) < blockIndent && bl.trim() !== '') break;
    blockLines.push(bl.slice(blockIndent));
    j++;
  }
  const joined = value === '|' ? blockLines.join('\n') : blockLines.join(' ');
  return { text: joined.replace(/\n+$/, '').trim(), nextIndex: j - 1 };
}

/** A `key: value` line inside an object frame; returns the (possibly advanced) line index. */
function parseObjectEntry(
  top: Frame & { kind: 'object' },
  trimmed: string,
  lines: string[],
  { i, indent, stack }: { i: number; indent: number; stack: Frame[] }
): number {
  const parts = trimmed.split(':');
  const key = parts[0] ?? '';
  const value = parts.slice(1).join(':').trim();
  const peek = (lines[i + 1] ?? '').trim();
  const nextIndent = leadingSpaces(lines[i + 1] ?? '');
  if (value === '' && (peek.startsWith('- ') || peek === '-') && nextIndent > indent) {
    // Nested array under this object key.
    const arr: unknown[] = [];
    top.container[key] = arr;
    stack.push({ kind: 'array', container: arr, key });
    return i;
  }
  if (value === '|' || value === '>') {
    const block = readBlockScalar(lines, i, indent, value);
    top.container[key] = block.text;
    return block.nextIndex;
  }
  top.container[key] = parseScalar(value);
  return i;
}

function isBlankOrComment(line: string | undefined): boolean {
  const trimmed = (line ?? '').trim();
  return trimmed === '' || trimmed.startsWith('#');
}

interface LineContext {
  readonly top: Frame;
  readonly lines: string[];
  readonly stack: Frame[];
  readonly indent: number;
  readonly i: number;
}

function parseBodyLine(trimmed: string, context: LineContext): number {
  const { top, lines, stack, indent, i } = context;
  if (indent === 0) {
    if (trimmed.endsWith(':')) openTopLevelKey(top, trimmed, lines, { i, stack });
    else if (trimmed.includes(':')) parseTopLevelScalar(top, trimmed);
    return i;
  }
  if (top.kind === 'array') {
    if (trimmed.startsWith('- ')) {
      parseArrayItem(top, trimmed.slice(2), { lines, i, indent, stack });
    } else if (trimmed.includes(':')) {
      parseArrayContinuation(top, trimmed);
    }
    return i;
  }
  return trimmed.includes(':') ? parseObjectEntry(top, trimmed, lines, { i, indent, stack }) : i;
}

/** Parse a raw yaml string into a workflow spec. Pure (no IO), throws on
 *  unparseable input. Use `lintWorkflowSpec` after parsing for semantic checks. */
export function parseWorkflowYaml(raw: string, expectedId: string): WorkflowSpec {
  // Minimal hand-rolled YAML loader — we control the schema and want zero
  // new deps. The shape is flat-ish: nested objects only via indentation.
  // Indentation depth = 2 spaces (matches the default-fullauto-md.yaml we ship).
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('workflow yaml: input is empty');
  }
  const lines = raw.split(/\r?\n/);
  // Detect blank-header tolerance: skip leading blanks/comments.
  const root: Record<string, unknown> = {};
  let i = 0;
  while (i < lines.length && isBlankOrComment(lines[i])) i++;
  // Strip a leading `---` document marker (YAML frontmatter) if present.
  if (lines[i]?.trim() === '---') i++;

  // Path stack tracks the chain of object/array containers so we can
  // disambiguate `phases: [...]` (root array) from
  // `contextSnapshot: { files: [...] }` (nested array under an object).
  const stack: Frame[] = [{ kind: 'object', container: root, key: '__root__' }];

  for (; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (isBlankOrComment(line)) continue;
    const indent = leadingSpaces(line);
    const trimmed = line.trim();

    popStackToIndent(stack, indent);
    const top = stack[stack.length - 1];
    if (top === undefined) continue;
    i = parseBodyLine(trimmed, { top, lines, stack, indent, i });
  }

  // Build the typed spec.
  return buildSpec(root, expectedId);
}

// External callers (`workflow-loader.ts`, `loop-eval-commands.ts`,
// `evaluator-dispatcher.ts`) import the public types and the lint
// function from this module. Re-export them under their original names
// so the call sites compile unchanged. The lint function moved to
// `workflow-spec-lint.ts`; the types moved to `workflow-spec-types.ts`.

export { lintWorkflowSpec } from './workflow-spec-lint.js';
export type {
  EvaluatorKind,
  WorkflowBudget,
  WorkflowContextSnapshot,
  WorkflowEvaluator,
  WorkflowGate,
  WorkflowLintReport,
  WorkflowPhase,
  WorkflowSpec
} from './workflow-spec-types.js';
