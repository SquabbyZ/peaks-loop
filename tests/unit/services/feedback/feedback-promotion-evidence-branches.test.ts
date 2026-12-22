// tests/unit/services/feedback/feedback-promotion-evidence-branches.test.ts
//
// Branch coverage for promotion-artifact-evidence: shell word splitting and
// escapes, hook-registration guards, and hard-floor vocabulary scanning
// (absent half-declarations, malformed arrays and non-member quoted text).
//
// Dimensions covered: behavior, render.
// Omitted: integration — the module is pure over text/JSON (real filesystem
// evidence is covered by the sibling feedback-promotion-artifact suites);
// a11y — failure strings are machine-readable reasons asserted under render.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  artifactEvidenceFailure,
  type PromotionArtifactCheck
} from '../../../../src/services/feedback/promotion-artifact-evidence.js';

declareDimensions(
  'tests/unit/services/feedback/feedback-promotion-evidence-branches.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the module is pure over text/JSON; filesystem evidence is covered by sibling suites'
    },
    { dim: 'a11y', reason: 'failure strings are machine-readable reasons asserted under render' }
  ]
);

const ID = 'rule-x';

function check(
  evidence: PromotionArtifactCheck['evidence'],
  id: string = ID
): PromotionArtifactCheck {
  return { path: 'artifact.json', evidence, id };
}

function hookJson(command: string, matcher?: unknown): string {
  const group: Record<string, unknown> = { hooks: [{ type: 'command', command }] };
  if (matcher !== undefined) group.matcher = matcher;
  return JSON.stringify({ hooks: { PreToolUse: [group] } });
}

function hookFailureFor(command: string, matcher?: unknown): string | null {
  return artifactEvidenceFailure(check('hook-registration'), hookJson(command, matcher));
}

describe('Scenario: behavior — hook registration JSON guards', () => {
  it('when the hook JSON is not an object or has no hooks object, should reject it', () => {
    // given: valid JSON values that are not an object or lack a hooks object
    // when: each is checked as hook evidence
    // then: the shape failures name the missing object layer
    expect(artifactEvidenceFailure(check('hook-registration'), '[]')).toBe('not a JSON object');
    expect(artifactEvidenceFailure(check('hook-registration'), 'null')).toBe('not a JSON object');
    expect(artifactEvidenceFailure(check('hook-registration'), '{"hooks":[]}')).toBe(
      'has no "hooks" object'
    );
    expect(artifactEvidenceFailure(check('hook-registration'), '{}')).toBe('has no "hooks" object');
  });

  it('when a hooks property is not an array or its group is not an object, should skip it', () => {
    // given: hooks whose event value is a string and groups containing a string
    // when: each is checked
    // then: nothing registers and the failure explains the command requirement
    const badGroups = artifactEvidenceFailure(
      check('hook-registration'),
      '{"hooks":{"PreToolUse":"not-an-array"}}'
    );
    const badGroup = artifactEvidenceFailure(
      check('hook-registration'),
      '{"hooks":{"PreToolUse":["not-an-object"]}}'
    );
    expect(badGroups).toContain('no hook registration runs anything named "rule-x"');
    expect(badGroup).toContain('no hook registration runs anything named "rule-x"');
  });

  it('when a group has no hooks array or its hook entries are malformed, should not register', () => {
    // given: groups missing hooks, with non-array hooks, and with non-command hook entries
    // when: each is checked
    // then: all fail with the no-registration message
    const bodies = [
      '{"hooks":{"PreToolUse":[{}]}}',
      '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":"nope"}]}}',
      '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[null,{"command":7}]}]}}'
    ];
    for (const body of bodies) {
      expect(artifactEvidenceFailure(check('hook-registration'), body)).toContain(
        'no hook registration runs anything'
      );
    }
  });

  it('when the matcher is a string tool selector, non-string, or malformed, should gate the group correctly', () => {
    // given: one valid tool matcher, one numeric matcher and one hyphenated malformed selector
    // when: each carries a command that invokes the rule through a path
    // then: both allowed shapes register while the malformed selector skips the group
    expect(hookFailureFor('node scripts/enforce-rule-x.js', 'Bash')).toBeNull();
    expect(hookFailureFor('node scripts/enforce-rule-x.js', 7)).toBeNull();
    expect(hookFailureFor('node scripts/enforce-rule-x.js', 'Bash|rule-x')).toContain(
      'no hook registration'
    );
  });

  it('when a command is prose or names no executable word, should not register', () => {
    // given: a quoted sentence, an unrelated script, a bare rule name and an empty command
    // when: each is checked
    // then: none counts as an invocation
    for (const command of [
      "echo 'do NOT add a matcher for rule-x'",
      'node scripts/other.js',
      'rule-x',
      ''
    ]) {
      expect(hookFailureFor(command)).toContain('no hook registration');
    }
    expect(hookFailureFor('node "script about rule-x.js"')).toContain('no hook registration');
  });

  it('when a command word carries the rule and a path or script extension, should register', () => {
    // given: slash paths, a quoted backslash path, a bare script extension and escapes
    // when: each command is checked
    // then: every executable-shaped word registers
    const commands = [
      'node scripts/enforce-rule-x.js',
      "node 'C:\\tools\\rule-x'",
      'enforce-rule-x.mjs',
      'node scripts\\enforce-rule-x.js',
      'node rule-x\\',
      '   node scripts/enforce-rule-x.js   '
    ];
    for (const command of commands) {
      expect(hookFailureFor(command), command).toBeNull();
    }
  });

  it('when the JSON is invalid, should report the parse error verbatim', () => {
    // given: text that is not JSON
    // when: any JSON-backed check evaluates it
    // then: the failure starts with the not-valid-JSON prefix
    const failure = artifactEvidenceFailure(check('sop-manifest'), '{broken');
    expect(failure).toContain('not valid JSON:');
  });
});

describe('Scenario: render — hard-floor vocabulary scanning tolerates declaration shapes', () => {
  it('when only the enforcing array names the rule, should accept it and ignore other quoted text', () => {
    // given: an array declaration with the rule plus a quoted non-member after call syntax
    // when: hard-floor evidence is checked
    // then: the enforcing member is accepted and the extra literal is skipped
    const source = [
      "export const HARD_FLOOR_CATEGORIES: readonly string[] = ['rule-x', call('ignore')];"
    ].join('\n');
    expect(artifactEvidenceFailure(check('hard-floor-category'), source)).toBeNull();
  });

  it('when the array member doc cites the rule memory path, should accept it', () => {
    // given: an enforcing member whose preceding comment cites the memory path
    // when: hard-floor evidence is checked
    // then: the citation counts as registration
    const source = [
      'export const HARD_FLOOR_CATEGORIES: readonly string[] = [',
      '  /** See .peaks/memory/rule-x.md for the boundary. */',
      "  'rule-x'",
      '];'
    ].join('\n');
    expect(artifactEvidenceFailure(check('hard-floor-category'), source)).toBeNull();
  });

  it('when the union is absent or truncated, should still read the enforcing array', () => {
    // given: sources with no union, a union missing its semicolon and an empty union
    // when: each is checked
    // then: the array member still registers
    const noUnion = "export const HARD_FLOOR_CATEGORIES: readonly string[] = ['rule-x'];";
    const truncatedUnion = [
      'export type HardFloorCategory =',
      "export const HARD_FLOOR_CATEGORIES: readonly string[] = ['rule-x'];"
    ].join('\n');
    const emptyUnion = [
      'export type HardFloorCategory =;',
      "export const HARD_FLOOR_CATEGORIES: readonly string[] = ['rule-x'];"
    ].join('\n');
    expect(artifactEvidenceFailure(check('hard-floor-category'), noUnion)).toBeNull();
    expect(artifactEvidenceFailure(check('hard-floor-category'), truncatedUnion)).toBeNull();
    expect(artifactEvidenceFailure(check('hard-floor-category'), emptyUnion)).toBeNull();
  });

  it('when the array is absent or malformed, should reject with the memory-path hint', () => {
    // given: a union-only declaration and three malformed array declarations
    // when: each is checked
    // then: every one fails and the message names the enforcing array and memory path
    const sources = [
      "export type HardFloorCategory = 'rule-x';",
      "export const HARD_FLOOR_CATEGORIES: readonly string[] ['rule-x'];",
      'export const HARD_FLOOR_CATEGORIES: readonly string[] = ;',
      "export const HARD_FLOOR_CATEGORIES: readonly string[] = ['rule-x'"
    ];
    for (const source of sources) {
      const failure = artifactEvidenceFailure(check('hard-floor-category'), source);
      expect(failure).toContain('no hard-floor category names "rule-x"');
      expect(failure).toContain('HARD_FLOOR_CATEGORIES');
      expect(failure).toContain('.peaks/memory/rule-x.md');
    }
  });

  it('when only the union names or cites the rule, should still reject it', () => {
    // given: a union-only member and a union member citing the memory path
    // when: hard-floor evidence is checked
    // then: neither non-enforcing declaration is evidence
    const unionMember = "export type HardFloorCategory = 'rule-x';";
    const unionCitation = [
      '/** See .peaks/memory/rule-x.md */',
      "export type HardFloorCategory = 'rule-x';",
      'export const HARD_FLOOR_CATEGORIES: readonly string[] = [];'
    ].join('\n');
    expect(artifactEvidenceFailure(check('hard-floor-category'), unionMember)).toContain(
      'no hard-floor category'
    );
    expect(artifactEvidenceFailure(check('hard-floor-category'), unionCitation)).toContain(
      'no hard-floor category'
    );
  });

  it('when the union and array both declare the rule, should merge their docs and accept it', () => {
    // given: a union member with the citation doc and an array member without one
    // when: hard-floor evidence is checked
    // then: the merged member is enforcing and carries the citation
    const source = [
      '/** See .peaks/memory/rule-x.md */',
      "export type HardFloorCategory = 'rule-x';",
      'export const HARD_FLOOR_CATEGORIES: readonly string[] = [',
      "  'rule-x'",
      '];'
    ].join('\n');
    expect(artifactEvidenceFailure(check('hard-floor-category'), source)).toBeNull();
  });
});
