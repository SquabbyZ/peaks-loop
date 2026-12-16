/**
 * How a candidate plan reaches the person: six plain cards, one plain pick.
 *
 * Contract 8 of the request. Each candidate is one card in a fixed order —
 * the outcome as a plain label, what it does, what it costs, what could go
 * wrong, and when it is the wrong choice. The dimension stays metadata and is
 * never a label. The picker holds at most four options; all six labels are
 * printed in the same turn, and the two outside the picker stay selectable by
 * name in the person's own words.
 *
 * Dependency-free by design: this file imports one sibling module and performs
 * no I/O.
 */

import { DIMENSIONS } from './plan.mjs';

/** The one plain label per dimension. Outcome first, never the internal name. */
export const DIMENSION_LABELS = Object.freeze({
  correctness: '先把最容易出错的地方查清楚',
  completeness: '一次把能想到的都做完',
  'scope-minimal': '只做最小的一步，先看效果',
  'risk-minimal': '先走最稳、最不容易返工的路',
  'alternatives-first': '先把几种做法摊开比较，再定',
  'constraint-first': '先按你给的限制来，别越界'
});

/** The card sections, in the order the person reads them. */
export const CARD_SECTIONS = Object.freeze([
  ['plainLabel', ''],
  ['plainSummary', '它做什么：'],
  ['costLine', '要花多少力气：'],
  ['riskLine', '可能出什么问题：'],
  ['dieOn', '什么情况下别选它：']
]);

/** The runtime's own option cap, the same one the dispatcher uses. */
export const PICKER_MAX_OPTIONS = 4;

/** Text that may never appear in an option label. */
const FORBIDDEN_LABEL_PATTERNS = Object.freeze([
  { id: 'dag', pattern: /\bDAG\b/i },
  { id: 'lane', pattern: /\blane\b/i },
  { id: 'intent-profile', pattern: /IntentProfile/i },
  { id: 'slice', pattern: /\bslice\b/i },
  { id: 'rid', pattern: /\brid\b/i },
  { id: 'bee', pattern: /\bbee\b/i },
  { id: 'handoff', pattern: /\bhandoff\b/i },
  { id: 'gate-code', pattern: /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/ },
  { id: 'skill-name', pattern: /peaks-[a-z0-9-]+/i },
  { id: 'cli-verb', pattern: /(?:^|\s)peaks\s+[a-z]/i }
]);

/** Why `label` may not be shown as an option, or `null` when it is plain. */
export function optionLabelProblem(label) {
  if (typeof label !== 'string' || label.trim().length === 0) return 'empty';
  const lowered = label.toLowerCase();
  const dimension = DIMENSIONS.find((name) => lowered.includes(name));
  if (dimension !== undefined) return `dimension:${dimension}`;
  const hit = FORBIDDEN_LABEL_PATTERNS.find((entry) => entry.pattern.test(label));
  return hit === undefined ? null : hit.id;
}

/** Validate a set of option labels: one to four plain labels, no internal term. */
export function validateOptionLabels(labels) {
  const errors = [];
  if (!Array.isArray(labels) || labels.length === 0) {
    errors.push({ code: 'NO_OPTIONS', message: 'the picker needs at least one option' });
    return { ok: false, errors };
  }
  if (labels.length > PICKER_MAX_OPTIONS) {
    errors.push({
      code: 'TOO_MANY_OPTIONS',
      message: `the picker holds at most ${PICKER_MAX_OPTIONS} options`
    });
  }
  for (const label of labels) {
    const problem = optionLabelProblem(label);
    if (problem !== null) {
      errors.push({
        code: 'IMPURE_LABEL',
        message: `option label "${String(label)}" carries ${problem}`
      });
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Build the picker from all six labels.
 *
 * The first four fit the picker; the remaining two stay in `overflow` and are
 * selectable by name. `multiSelect` is false: the person picks one route.
 */
export function buildPicker(labels) {
  const all = Array.isArray(labels) ? labels : [];
  return {
    multiSelect: false,
    maxOptions: PICKER_MAX_OPTIONS,
    options: all.slice(0, PICKER_MAX_OPTIONS),
    overflow: all.slice(PICKER_MAX_OPTIONS),
    allLabels: all
  };
}

/** The six labels, in the fixed dimension order. */
export function labelsInDimensionOrder() {
  return DIMENSIONS.map((dimension) => DIMENSION_LABELS[dimension]);
}

/** One card's lines, in the contract's order. */
export function renderCardLines(candidate) {
  return CARD_SECTIONS.map(([field, prefix]) => `${prefix}${String(candidate?.[field] ?? '')}`);
}

/** All six cards, in the fixed dimension order. */
export function renderCards(candidates) {
  const byDimension = new Map(
    (Array.isArray(candidates) ? candidates : []).map((card) => [card.dimension, card])
  );
  return DIMENSIONS.map((dimension) => {
    const card = byDimension.get(dimension) ?? {};
    return renderCardLines({ ...card, plainLabel: `【${DIMENSION_LABELS[dimension]}】` }).join(
      '\n'
    );
  });
}

/** Every dimension has exactly one label, and every label is plain. */
export function validateLabels() {
  const errors = [];
  for (const dimension of DIMENSIONS) {
    if (
      typeof DIMENSION_LABELS[dimension] !== 'string' ||
      DIMENSION_LABELS[dimension].length === 0
    ) {
      errors.push({ code: 'MISSING_LABEL', message: `dimension ${dimension} has no plain label` });
    }
  }
  for (const label of Object.values(DIMENSION_LABELS)) {
    if (optionLabelProblem(label) !== null) {
      errors.push({ code: 'IMPURE_LABEL', message: `label "${label}" is not plain` });
    }
  }
  return { ok: errors.length === 0, errors };
}

/** The prefix of the one plain method line each node shows the person. */
export const METHOD_LINE_PREFIX = '这一步的做法：';

/** The two keep-or-revert outcomes, in plain language. */
export const KEEP_CHOICE_LABEL = '保留这个改法';
export const REVERT_CHOICE_LABEL = '退回原来的做法';

/**
 * One plain line per node naming what the step's method helps with.
 *
 * The card ids stay metadata: the line is built from each card's own plain
 * sentence, never from its id or kind.
 */
export function renderNodeMethodLine(node, cardRows) {
  const ids = Array.isArray(node?.methodologyCardIds) ? node.methodologyCardIds : [];
  const byId = new Map((Array.isArray(cardRows) ? cardRows : []).map((row) => [row.cardId, row]));
  const lines = ids
    .map((id) => byId.get(id)?.oneLine)
    .filter((line) => typeof line === 'string' && line.trim().length > 0);
  return lines.length === 0 ? '' : `${METHOD_LINE_PREFIX}${lines.join('；')}`;
}

/** Refuse a method line that leaks a card id, a kind name or a CLI verb. */
export function validateMethodLine(line, cardRows) {
  const errors = [];
  const text = typeof line === 'string' ? line : '';
  if (text.trim().length === 0) {
    errors.push({ code: 'EMPTY_LINE', message: 'the method line is empty' });
  }
  for (const row of Array.isArray(cardRows) ? cardRows : []) {
    if (text.includes(row.cardId)) {
      errors.push({ code: 'CARD_ID_IN_LINE', message: `the method line names card ${row.cardId}` });
    }
    if (text.includes(row.kind)) {
      errors.push({ code: 'KIND_IN_LINE', message: `the method line names kind ${row.kind}` });
    }
  }
  if (/(?:^|\s)peaks\s+[a-z]/i.test(text)) {
    errors.push({ code: 'CLI_VERB_IN_LINE', message: 'the method line names a CLI verb' });
  }
  return { ok: errors.length === 0, errors };
}

/** The keep-or-revert picker: one plain choice, the person decides. */
export function buildKeepRevertPicker() {
  return { multiSelect: false, options: [KEEP_CHOICE_LABEL, REVERT_CHOICE_LABEL] };
}

/** Both keep-or-revert labels are plain and carry no internal term. */
export function validateKeepRevertLabels() {
  const errors = [];
  for (const label of [KEEP_CHOICE_LABEL, REVERT_CHOICE_LABEL]) {
    const problem = optionLabelProblem(label);
    if (problem !== null) {
      errors.push({
        code: 'IMPURE_LABEL',
        message: `keep/revert label "${label}" carries ${problem}`
      });
    }
  }
  return { ok: errors.length === 0, errors };
}
