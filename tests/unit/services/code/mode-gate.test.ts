// tests/unit/services/code/mode-gate.test.ts
//
// Decision coverage for the D5 mode gate: mode/vocabulary predicates,
// hard-floor and commit-boundary precedence, hard-pause mode-selection steps,
// commit-boundary action detection and the audit log formatter.
//
// Dimensions covered: behavior, integration, render, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  CODE_MODES,
  COMMIT_BOUNDARY_ACTIONS,
  GATED_STEPS,
  HARD_FLOOR_CATEGORIES,
  detectCommitBoundaryAction,
  formatAutoProceedLogLine,
  isCodeMode,
  isCommitBoundaryAction,
  isHardFloorCategory,
  shouldAutoProceed,
  shouldPauseAtGate,
  type CodeMode,
  type GatedStepId,
  type HardFloorCategory
} from '../../../../src/services/code/mode-gate.js';

declareDimensions('tests/unit/services/code/mode-gate.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const NORMAL_STEP: GatedStepId = 'phase-6-qa-gate-d';

describe('Scenario: behavior — vocabulary guards and auto-proceed rules', () => {
  it('when checking the four code modes, should accept only the declared values', () => {
    // given: the declared mode list and several unknown strings
    // when: isCodeMode runs over each
    // then: only the four declared modes are accepted
    expect(CODE_MODES).toEqual(['full-auto', 'assisted', 'strict', '24h']);
    for (const mode of CODE_MODES) expect(isCodeMode(mode)).toBe(true);
    expect(isCodeMode('auto')).toBe(false);
    expect(isCodeMode('FULL-AUTO')).toBe(false);
    expect(isCodeMode('')).toBe(false);
  });

  it('when checking hard-floor categories and commit actions, should match exact values', () => {
    // given: the declared category and action vocabularies plus unknown strings
    // when: the predicate guards run over each
    // then: only declared values pass and unknown values are rejected
    for (const category of HARD_FLOOR_CATEGORIES) expect(isHardFloorCategory(category)).toBe(true);
    expect(isHardFloorCategory('commit')).toBe(false);
    for (const action of COMMIT_BOUNDARY_ACTIONS) expect(isCommitBoundaryAction(action)).toBe(true);
    expect(isCommitBoundaryAction('git-commit')).toBe(false);
  });

  it('when shouldAutoProceed is asked, should allow only full-auto and 24h', () => {
    // given: the four modes
    // when: shouldAutoProceed evaluates each
    // then: full-auto and 24h proceed while assisted and strict pause
    expect(shouldAutoProceed('full-auto')).toBe(true);
    expect(shouldAutoProceed('24h')).toBe(true);
    expect(shouldAutoProceed('assisted')).toBe(false);
    expect(shouldAutoProceed('strict')).toBe(false);
  });

  it('when a valid hard-floor category is present, should pause even in full-auto', () => {
    // given: each hard-floor category with full-auto and a normal step
    // when: shouldPauseAtGate runs
    // then: the hard-floor decision wins over the mode
    for (const category of HARD_FLOOR_CATEGORIES) {
      const decision = shouldPauseAtGate({
        mode: 'full-auto',
        step: NORMAL_STEP,
        hardFloorCategory: category
      });
      expect(decision.shouldPause).toBe(true);
      expect(decision.hardFloorCategory).toBe(category);
      expect(decision.gateKind).toBe('hard-floor');
      expect(decision.reason).toContain(`hard-floor category "${category}"`);
    }
  });

  it('when the hard-floor category is invalid or absent, should fall back to the mode', () => {
    // given: an unknown category string cast to the type, and an omitted category
    // when: shouldPauseAtGate runs in full-auto
    // then: neither pauses and the gate kind is mode-driven
    const invalid = shouldPauseAtGate({
      mode: 'full-auto',
      step: NORMAL_STEP,
      hardFloorCategory: 'not-a-category' as HardFloorCategory
    });
    const absent = shouldPauseAtGate({ mode: 'full-auto', step: NORMAL_STEP });
    expect(invalid.shouldPause).toBe(false);
    expect(invalid.gateKind).toBe('mode-driven');
    expect(invalid.hardFloorCategory).toBeUndefined();
    expect(absent.shouldPause).toBe(false);
  });

  it('when a commit-boundary action is flagged, should pause with the hard-floor override', () => {
    // given: full-auto with commitBoundaryAction true, false and omitted
    // when: shouldPauseAtGate runs
    // then: only true pauses and stamps the commit-boundary category
    const flagged = shouldPauseAtGate({
      mode: 'full-auto',
      step: NORMAL_STEP,
      commitBoundaryAction: true
    });
    expect(flagged.shouldPause).toBe(true);
    expect(flagged.hardFloorCategory).toBe('commit-boundary-side-effect');
    expect(flagged.gateKind).toBe('hard-floor');
    expect(flagged.reason).toContain('commit-boundary side effect');
    const unflagged = shouldPauseAtGate({
      mode: 'full-auto',
      step: NORMAL_STEP,
      commitBoundaryAction: false
    });
    expect(unflagged.shouldPause).toBe(false);
  });

  it('when a hard-floor category and commit boundary both apply, should prefer the category', () => {
    // given: a valid hard-floor category plus commitBoundaryAction and a mode-selection step
    // when: shouldPauseAtGate runs
    // then: the explicit category is preserved as the deciding reason
    const decision = shouldPauseAtGate({
      mode: 'full-auto',
      step: 'step-1-mode-select',
      hardFloorCategory: 'authentication-credential',
      commitBoundaryAction: true
    });
    expect(decision.hardFloorCategory).toBe('authentication-credential');
    expect(decision.gateKind).toBe('hard-floor');
  });

  it('when the step is a mode-selection step, should always pause even in full-auto', () => {
    // given: the three hard-pause steps and full-auto mode
    // when: shouldPauseAtGate runs for each
    // then: each pauses as mode-selection-itself without a hard-floor category
    for (const step of [
      'step-1-mode-select',
      'step-0.5-openspec-opt-in',
      'step-0.7-resume-detection'
    ] as const) {
      const decision = shouldPauseAtGate({ mode: 'full-auto', step });
      expect(decision.shouldPause).toBe(true);
      expect(decision.gateKind).toBe('mode-selection-itself');
      expect(decision.hardFloorCategory).toBeUndefined();
      expect(decision.reason).toContain(step);
    }
  });

  it('when a normal step is reached in auto modes or pause modes, should split by mode', () => {
    // given: full-auto and 24h beside assisted and strict at a normal step
    // when: shouldPauseAtGate runs for each mode
    // then: auto modes proceed and assisted/strict pause, all mode-driven
    for (const mode of ['full-auto', '24h'] as const) {
      const decision = shouldPauseAtGate({ mode, step: NORMAL_STEP });
      expect(decision.shouldPause).toBe(false);
      expect(decision.gateKind).toBe('mode-driven');
      expect(decision.reason).toContain('recommended = chosen');
    }
    for (const mode of ['assisted', 'strict'] as const) {
      const decision = shouldPauseAtGate({ mode, step: NORMAL_STEP });
      expect(decision.shouldPause).toBe(true);
      expect(decision.gateKind).toBe('mode-driven');
      expect(decision.reason).toContain('assisted/strict default');
    }
  });

  it('when commands are empty, non-string or unrelated, should detect no boundary action', () => {
    // given: an empty string, non-string casts and harmless commands
    // when: detectCommitBoundaryAction runs
    // then: each returns null
    expect(detectCommitBoundaryAction('')).toBeNull();
    expect(detectCommitBoundaryAction(null as unknown as string)).toBeNull();
    expect(detectCommitBoundaryAction(42 as unknown as string)).toBeNull();
    expect(detectCommitBoundaryAction('   ')).toBeNull();
    expect(detectCommitBoundaryAction('ls -la')).toBeNull();
    expect(detectCommitBoundaryAction('git commit -m smoke')).toBeNull();
  });

  it('when commands match boundary patterns, should return the first matching action', () => {
    // given: commands covering every commit-boundary pattern and precedence
    // when: detectCommitBoundaryAction runs on each
    // then: the declared action id is returned in pattern order
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['npm install -g peaks-loop', 'peaks-global-install'],
      ['pnpm add -g peaks-loop', 'peaks-global-install'],
      ['git push origin main', 'git-push'],
      ['git push --tags', 'git-push'],
      ['git tag v2.15.0', 'git-tag'],
      ['npm publish --access public', 'npm-publish'],
      ['npm pub', 'npm-publish'],
      ['npm install -g typescript', 'npm-install-global'],
      ['npm i --global foo', 'npm-install-global'],
      ['npm add -g foo', 'npm-install-global']
    ];
    for (const [command, action] of cases) {
      expect(detectCommitBoundaryAction(command)).toBe(action);
    }
  });
});

describe('Scenario: integration — detected boundary actions feed the gate', () => {
  it('when a command is detected as boundary or harmless, should pause or proceed accordingly', () => {
    // given: four commands with actions and one harmless command
    // when: each is detected then passed to shouldPauseAtGate in full-auto
    // then: boundary commands pause and the harmless command proceeds
    const actions = [
      ['npm install -g peaks-loop', 'peaks-global-install'],
      ['git push origin main', 'git-push'],
      ['git tag v1.0.0', 'git-tag'],
      ['npm publish', 'npm-publish']
    ] as const;
    for (const [command, expected] of actions) {
      const action = detectCommitBoundaryAction(command);
      expect(action).toBe(expected);
      const decision = shouldPauseAtGate({
        mode: 'full-auto',
        step: NORMAL_STEP,
        commitBoundaryAction: action !== null
      });
      expect(decision.shouldPause).toBe(true);
      expect(decision.hardFloorCategory).toBe('commit-boundary-side-effect');
    }
    const harmless = detectCommitBoundaryAction('echo hello');
    expect(harmless).toBeNull();
    const proceed = shouldPauseAtGate({
      mode: 'full-auto',
      step: NORMAL_STEP,
      commitBoundaryAction: harmless !== null
    });
    expect(proceed.shouldPause).toBe(false);
  });
});

describe('Scenario: render — audit log line formatting and re-exported vocabularies', () => {
  it('when formatting log lines, should emit auto-pause for valid hard-floor categories', () => {
    // given: a valid hard-floor category and an invalid cast beside it
    // when: formatAutoProceedLogLine runs
    // then: the valid category yields an auto-pause line and the others auto-proceed
    expect(
      formatAutoProceedLogLine({
        mode: 'full-auto',
        step: 'step-1-mode-select',
        recommendedOption: 'commit',
        hardFloorCategory: 'commit-boundary-side-effect'
      })
    ).toBe(
      'auto-pause (full-auto, hard-floor:commit-boundary-side-effect): step-1-mode-select → commit'
    );
    expect(
      formatAutoProceedLogLine({
        mode: 'assisted',
        step: NORMAL_STEP,
        recommendedOption: 'yes',
        hardFloorCategory: 'bogus' as HardFloorCategory
      })
    ).toBe(`auto-proceed (assisted): ${NORMAL_STEP} → yes`);
    expect(
      formatAutoProceedLogLine({
        mode: '24h',
        step: NORMAL_STEP,
        recommendedOption: 'go'
      })
    ).toBe(`auto-proceed (24h): ${NORMAL_STEP} → go`);
  });

  it('when the vocabulary re-exports are read, should expose all gated steps and patterns', () => {
    // given: the module re-exports from mode-gate-types
    // when: the constant collections are inspected
    // then: all thirteen steps are present and the pattern map has five actions
    expect(GATED_STEPS).toHaveLength(13);
    expect(GATED_STEPS).toContain('standards-preflight');
    expect(COMMIT_BOUNDARY_ACTIONS).toHaveLength(5);
  });
});

describe('Scenario: a11y — every gate reason names the deciding rule in plain words', () => {
  it('when the gate pauses, should explain why in the returned reason', () => {
    // given: the four pause paths (hard floor, commit boundary, mode step, strict mode)
    // when: each decision is produced
    // then: each reason names the deciding rule for a reader
    const hardFloor = shouldPauseAtGate({
      mode: 'full-auto',
      step: NORMAL_STEP,
      hardFloorCategory: 'multi-day-investment'
    });
    const commit = shouldPauseAtGate({
      mode: 'full-auto',
      step: NORMAL_STEP,
      commitBoundaryAction: true
    });
    const modeStep = shouldPauseAtGate({ mode: 'full-auto', step: 'step-0.5-openspec-opt-in' });
    const strict = shouldPauseAtGate({ mode: 'strict' as CodeMode, step: NORMAL_STEP });
    expect(hardFloor.reason).toContain('always pauses regardless of mode');
    expect(commit.reason).toContain('always pause regardless of mode');
    expect(modeStep.reason).toContain('mode/context-selection step');
    expect(strict.reason).toContain('pause for AskUserQuestion');
  });
});
