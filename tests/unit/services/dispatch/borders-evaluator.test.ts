// tests/unit/services/dispatch/borders-evaluator.test.ts
//
// Pure determinism tests for the bounded-subtask border evaluator: step and
// cost budget decisions, tool-face membership, and the violation skeleton.
//
// Dimensions covered: behavior, integration (imports only).
// Omitted: render (structured data), a11y (no user-visible text).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildBorderViolation,
  evaluateBorders,
  evaluateToolFace
} from '../../../../src/services/dispatch/borders-evaluator.js';
import { DEF_DEFAULTS, makeBorders } from './_borders-fixtures.js';

declareDimensions(
  'tests/unit/services/dispatch/borders-evaluator.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'evaluators return structured data, not text surfaces' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

describe('Scenario: behavior — step-budget border', () => {
  it('when observed steps equal the cap, should stay ok and deterministic', () => {
    // given: a declaration with maxSteps 2
    // when:  the evaluator runs twice with observedSteps 2
    // then:  both runs return the same ok verdict with no violation
    const borders = makeBorders({ maxSteps: 2 });
    const input = { role: 'rd', borders, observedSteps: 2, observedCostUsd: null };
    const first = evaluateBorders(input);
    const second = evaluateBorders(input);
    expect(first).toEqual(second);
    expect(first.decision).toBe('ok');
    expect(first.violated).toBe(false);
    expect(first.border).toBeNull();
  });

  it('when observed steps exceed the cap by one, should report limit and observed', () => {
    // given: a declaration with maxSteps 2 and observedSteps 3
    // when:  the evaluator runs twice
    // then:  both runs report the step-budget decision with exact text
    const borders = makeBorders({ maxSteps: 2 });
    const input = { role: 'rd', borders, observedSteps: 3, observedCostUsd: null };
    const first = evaluateBorders(input);
    const second = evaluateBorders(input);
    expect(first).toEqual(second);
    expect(first.decision).toBe('step-budget-exceeded');
    expect(first.violated).toBe(true);
    expect(first.border).toBe('step-budget');
    expect(first.limit).toBe(2);
    expect(first.observed).toBe(3);
    expect(first.message).toBe('step-budget exceeded: observed 3 > max 2');
  });
});

describe('Scenario: behavior — cost-budget border', () => {
  it('when observed cost equals the cap, should stay ok', () => {
    // given: a declaration with maxCostUsd 1
    // when:  the evaluator runs with observed cost 1
    // then:  the verdict is ok and not violated
    const borders = makeBorders({ maxCostUsd: 1 });
    const result = evaluateBorders({
      role: 'rd',
      borders,
      observedSteps: 0,
      observedCostUsd: 1
    });
    expect(result.decision).toBe('ok');
    expect(result.violated).toBe(false);
  });

  it('when observed cost exceeds the cap, should report limit and observed', () => {
    // given: a declaration with maxCostUsd 1 and observed cost 1.01
    // when:  the evaluator runs
    // then:  it reports the cost-budget decision with exact text
    const borders = makeBorders({ maxCostUsd: 1 });
    const result = evaluateBorders({
      role: 'rd',
      borders,
      observedSteps: 0,
      observedCostUsd: 1.01
    });
    expect(result.decision).toBe('cost-budget-exceeded');
    expect(result.border).toBe('cost-budget');
    expect(result.limit).toBe(1);
    expect(result.observed).toBe(1.01);
    expect(result.message).toBe('cost-budget exceeded: observed 1.01 > max 1');
  });

  it('when cost usage is unavailable, should not fabricate a violation and keep the cap note', () => {
    // given: a declaration with maxCostUsd 2 and null observed cost
    // when:  the evaluator runs
    // then:  it reports ok and notes the cap is kept
    const borders = makeBorders({ maxCostUsd: 2 });
    const result = evaluateBorders({
      role: 'rd',
      borders,
      observedSteps: 0,
      observedCostUsd: null
    });
    expect(result.violated).toBe(false);
    expect(result.decision).toBe('ok');
    expect(result.message).toContain('cost usage unavailable (cap 2 kept)');
  });

  it('when both budgets are exceeded, should report the step budget first', () => {
    // given: a declaration whose step and cost budgets are both exceeded
    // when:  the evaluator runs
    // then:  the step-budget violation is the deterministic first finding
    const borders = makeBorders({ maxSteps: 2, maxCostUsd: 1 });
    const result = evaluateBorders({
      role: 'rd',
      borders,
      observedSteps: 3,
      observedCostUsd: 9
    });
    expect(result.border).toBe('step-budget');
    expect(result.limit).toBe(2);
    expect(result.observed).toBe(3);
  });
});

describe('Scenario: behavior — tool-face membership', () => {
  it('when the tool is in the declared face, should allow canonical and raw aliases', () => {
    // given: a face holding only read
    // when:  canonical and raw read spellings are evaluated
    // then:  both are allowed and the normalized tool is read
    const upper = evaluateToolFace(['read'], 'Read', 'rd');
    const lower = evaluateToolFace(['read'], 'read', 'rd');
    expect(upper.allowed).toBe(true);
    expect(upper.tool).toBe('read');
    expect(lower.allowed).toBe(true);
  });

  it('when the tool is outside the face, should deny with role and allowed list', () => {
    // given: a face holding only read and raw tool names with whitespace
    // when:  each out-of-face tool is evaluated twice
    // then:  each is denied with deterministic message naming tool, face and role
    const first = evaluateToolFace(['read'], 'Write', 'rd');
    const second = evaluateToolFace(['read'], 'Write', 'rd');
    expect(first).toEqual(second);
    expect(first.allowed).toBe(false);
    expect(first.tool).toBe('write');
    expect(first.message).toContain('tool "write"');
    expect(first.message).toContain('[read]');
    expect(first.message).toContain('role "rd"');
    const spaced = evaluateToolFace(['read'], 'Write ', 'rd');
    expect(spaced.allowed).toBe(false);
  });

  it('when an unknown tool name is checked, should match it lowercase verbatim', () => {
    // given: a face explicitly whitelisting a custom lowercase token
    // when:  the custom name is evaluated in mixed case
    // then:  it is allowed by exact normalized membership
    const allowed = evaluateToolFace(['custom-tool'], 'Custom-Tool', 'rd');
    const denied = evaluateToolFace(['read'], 'Custom-Tool', 'rd');
    expect(allowed.allowed).toBe(true);
    expect(denied.allowed).toBe(false);
    expect(denied.message).toContain('custom-tool');
  });
});

describe('Scenario: integration — violation skeleton', () => {
  it('when a violation skeleton is built, should be deterministic and leave at empty', () => {
    // given: a border kind, role, limit, observed and message
    // when:  the skeleton is built twice
    // then:  both match and the id encodes kind plus observed
    const first = buildBorderViolation('step-budget', 'rd', 2, 3, 'step-budget exceeded');
    const second = buildBorderViolation('step-budget', 'rd', 2, 3, 'step-budget exceeded');
    expect(first).toEqual(second);
    expect(first.id).toBe('step-budget:3');
    expect(first.at).toBe('');
    expect(first.failureExit).toBeUndefined();
  });
});

describe('Scenario: behavior — fixture defaults', () => {
  it('when the fixture builder defaults are read, should expose the finite caps', () => {
    // given: the borders fixture defaults
    // when:  they are read
    // then:  they are finite and positive
    expect(DEF_DEFAULTS.maxSteps).toBeGreaterThan(0);
    expect(DEF_DEFAULTS.maxCostUsd).toBeGreaterThan(0);
  });
});
