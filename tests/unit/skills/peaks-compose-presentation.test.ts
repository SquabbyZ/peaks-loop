// tests/unit/skills/peaks-compose-presentation.test.ts
//
// Contract 8, proved from the module: six plain labels in the contract's exact
// words, five card sections in the contract's order, a picker of at most four
// options, and no internal term as a label.
//
// Dimensions:
//   - behavior:    label purity, the picker cap, the card sections
//   - integration: the labels and the dimension order in the plan module
//   - render:      the six cards and all six labels in one turn
//   - a11y:        every label is plain (no internal term, no ASCII enum)

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { DIMENSIONS } from '../../../skills/peaks-compose/lib/plan.mjs';
import {
  CARD_SECTIONS,
  DIMENSION_LABELS,
  PICKER_MAX_OPTIONS,
  buildPicker,
  labelsInDimensionOrder,
  optionLabelProblem,
  renderCardLines,
  renderCards,
  validateLabels,
  validateOptionLabels
} from '../../../skills/peaks-compose/lib/presentation.mjs';
import { candidateOf, laneRows } from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-presentation.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ROWS = laneRows();

describe('(behavior) labels and the picker', () => {
  it('when the six labels are read, should be the contract words in order', () => {
    // given: the label map and the fixed dimension order
    // when: the labels are listed
    // then: they are exactly the six frozen plain labels
    expect(labelsInDimensionOrder()).toEqual([
      '先把最容易出错的地方查清楚',
      '一次把能想到的都做完',
      '只做最小的一步，先看效果',
      '先走最稳、最不容易返工的路',
      '先把几种做法摊开比较，再定',
      '先按你给的限制来，别越界'
    ]);
  });

  it('when a label carries an internal term, should reject it', () => {
    // given: labels that each name an internal term
    // when: each is checked
    // then: every one is rejected and a plain label is not
    expect(optionLabelProblem('run the DAG now')).not.toBeNull();
    expect(optionLabelProblem('pick a lane')).not.toBeNull();
    expect(optionLabelProblem('IntentProfile first')).not.toBeNull();
    expect(optionLabelProblem('correctness first')).not.toBeNull();
    expect(optionLabelProblem('open peaks-code')).not.toBeNull();
    expect(optionLabelProblem('finish the slice')).not.toBeNull();
    expect(optionLabelProblem('check the rid')).not.toBeNull();
    expect(optionLabelProblem('ask the bee')).not.toBeNull();
    expect(optionLabelProblem('read the handoff')).not.toBeNull();
    expect(optionLabelProblem('blocked GATE_ERROR_CODE')).not.toBeNull();
    expect(optionLabelProblem('先把最稳的路走完')).toBeNull();
  });

  it('when the picker is built from six labels, should keep four and leave two by name', () => {
    // given: all six labels
    // when: the picker is built
    // then: four fit, two overflow, and it is a single pick
    const picker = buildPicker(labelsInDimensionOrder());
    expect(picker.options).toHaveLength(PICKER_MAX_OPTIONS);
    expect(picker.overflow).toHaveLength(2);
    expect(picker.multiSelect).toBe(false);
    expect(picker.allLabels).toHaveLength(6);
  });

  it('when more than four options are offered, should reject the set', () => {
    // given: five plain labels
    // when: the set is validated
    // then: the cap is named
    const result = validateOptionLabels(['一', '二', '三', '四', '五']);
    expect(result.ok).toBe(false);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'TOO_MANY_OPTIONS'
    );
  });
});

describe('(integration) the labels and the dimension order', () => {
  it('when the label map and the dimension list are compared, should carry the same keys', () => {
    // given: the plan module's dimensions and the presentation labels
    // when: the key sets are compared
    // then: every dimension has exactly one label and no extra label exists
    expect(Object.keys(DIMENSION_LABELS).sort()).toEqual([...DIMENSIONS].sort());
  });

  it('when the label map is validated, should report no defect', () => {
    // given: the shipped label map
    // when: it is validated
    // then: every label is present and plain
    expect(validateLabels().ok).toBe(true);
  });
});

describe('(render) the cards', () => {
  it('when one candidate is rendered, should carry five sections in order', () => {
    // given: one candidate over the real lanes
    // when: its card lines are rendered
    // then: there are five lines in the contract's order
    const candidate = candidateOf(ROWS, 'correctness', {
      plainLabel: '先把最容易出错的地方查清楚',
      plainSummary: 'does the thing',
      costLine: 'costs the thing',
      riskLine: 'risks the thing',
      dieOn: 'dies on the thing'
    });
    const lines = renderCardLines(candidate);
    expect(lines).toHaveLength(CARD_SECTIONS.length);
    expect(lines[1]).toContain('does the thing');
    expect(lines[2]).toContain('costs the thing');
    expect(lines[3]).toContain('risks the thing');
    expect(lines[4]).toContain('dies on the thing');
  });

  it('when all six candidates are rendered, should print all six labels in one turn', () => {
    // given: one candidate per dimension
    // when: all cards are rendered together
    // then: every label appears in the same output
    const cards = renderCards(DIMENSIONS.map((dimension) => candidateOf(ROWS, dimension))).join(
      '\n'
    );
    for (const label of labelsInDimensionOrder()) {
      expect(cards).toContain(label);
    }
  });
});

describe('(a11y) the labels a person reads', () => {
  it('when each label is read, should contain no ASCII enum, skill name or verb', () => {
    // given: the six shipped labels
    // when: each is inspected
    // then: none carries an ASCII character, so none can leak an internal token
    for (const label of labelsInDimensionOrder()) {
      expect(label).not.toMatch(/[A-Za-z0-9]/);
    }
  });
});
