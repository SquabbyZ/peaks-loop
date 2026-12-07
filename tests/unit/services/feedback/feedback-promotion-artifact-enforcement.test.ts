// tests/unit/services/feedback/feedback-promotion-artifact-enforcement.test.ts
//
// The verdict-placement cases and the enforcement calibration: a refusal is
// rejected in every placement, and the check certifies what ENFORCES rather
// than what is merely declared. Split out of
// feedback-promotion-artifact.test.ts (5.0.8); every case is moved verbatim.
//
// Dimensions covered: behavior, integration. Omitted: render (envelope fields
// are asserted in the sibling file), a11y (no user-facing render surface).

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  HARD_FLOOR_CATEGORIES,
  isHardFloorCategory,
  shouldPauseAtGate,
  type HardFloorCategory
} from '~/src/services/code/mode-gate';
import {
  missingArtifacts,
  promotionArtifactChecks
} from '~/src/services/feedback/feedback-promotion-service';
import { project, writeMemory } from './_feedback-promotion-artifact-helpers.js';

declareDimensions(
  'tests/unit/services/feedback/feedback-promotion-artifact-enforcement.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'envelope fields are asserted in the sibling artifact file' },
    {
      dim: 'a11y',
      reason: 'no user-facing render surface; the gate output is machine-readable JSON'
    }
  ]
);

// rid 2026-09-14-gate-h-promotion (R8): the substring survived R2's repair in two
// places, both measured live. Layer C read a member's `doc` from the RAW source,
// so an adverse line dropped between two vocabulary members became the following
// member's doc and matched by NAME mention — the verdict flipped on where the
// comment sat. Layer B kept `matcher.includes(id)` / `command.includes(id)` over
// free text, so a hook command that SAID "do NOT add a matcher for rule-x"
// registered a rule. Both are now parsed, and both refusals are asserted here so
// they cannot come back.
describe('the verdict does not depend on where the refusal sits (behavior)', () => {
  /** The two declarations, with `line` spliced in at `at`. */
  function gateSource(
    at: 'union' | 'array' | 'member-doc' | 'other-member' | null,
    line: string
  ): string {
    const union = [
      'export type HardFloorCategory =',
      ...(at === 'union' ? [`  ${line}`] : []),
      "  | 'irreversible-external-side-effect'",
      ...(at === 'other-member' ? ['  /**', `   * ${line}`, '   */'] : []),
      "  | 'authentication-credential';"
    ];
    const array = [
      'export const HARD_FLOOR_CATEGORIES: readonly HardFloorCategory[] = [',
      ...(at === 'member-doc' ? ['  /**', `   * ${line}`, '   */'] : []),
      "  'irreversible-external-side-effect',",
      ...(at === 'array' ? [`  ${line}`] : []),
      "  'authentication-credential'",
      '] as const;'
    ];
    return [...union, '', ...array, ''].join('\n');
  }

  it('AC2 — layer C: the adverse line is rejected in EVERY placement', () => {
    const root = project('r8-c-placements');
    try {
      writeMemory(root, 'rule-x', 'C');
      const gateDir = join(root, 'src', 'services', 'code');
      mkdirSync(gateDir, { recursive: true });
      const gatePath = join(gateDir, 'mode-gate.ts');
      const adverse = '// TODO: rule-x is DELIBERATELY NOT a hard-floor category.';

      const placements = {
        outside: `${adverse}\n${gateSource(null, '')}`,
        union: gateSource('union', adverse),
        array: gateSource('array', adverse),
        'member-doc': gateSource('member-doc', adverse),
        // the residual R2 disclosed: adverse prose governing a DIFFERENT member
        'other-member': gateSource('other-member', adverse)
      };

      for (const [placement, source] of Object.entries(placements)) {
        writeFileSync(gatePath, source, 'utf8');
        expect(
          missingArtifacts(promotionArtifactChecks('rule-x', 'C'), root),
          `placement "${placement}" must not read as a registration`
        ).toHaveLength(1);
      }

      // ...and the repo's own form — the memory cited by PATH from a member's doc
      // block — still registers.
      writeFileSync(
        gatePath,
        gateSource('member-doc', '* Per `.peaks/memory/rule-x.md`: always pauses.'),
        'utf8'
      );
      expect(missingArtifacts(promotionArtifactChecks('rule-x', 'C'), root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('AC3 — layer B: a hook command is argv, not prose', () => {
    const root = project('r8-b-argv');
    try {
      writeMemory(root, 'rule-x', 'B');
      const templatePath = join(root, '.peaks', '.claude-settings-template.json');
      const template = (group: unknown): string =>
        JSON.stringify({ hooks: { PreToolUse: [group] } }, null, 2);

      const refusals: Record<string, unknown> = {
        // R2 passed this: the rule's name was in the field's BYTES.
        'echoed refusal': {
          matcher: 'Bash',
          hooks: [{ type: 'command', command: "echo 'do NOT add a matcher for rule-x'" }]
        },
        // A matcher selects TOOLS; this one's second segment is not a tool.
        'negating tool selector': { matcher: 'Bash|rule-x-is-not-a-matcher', hooks: [] },
        'bare negating word': {
          matcher: 'Bash',
          hooks: [{ type: 'command', command: 'echo rule-x-is-not-a-hook' }]
        }
      };
      for (const [label, group] of Object.entries(refusals)) {
        writeFileSync(templatePath, template(group), 'utf8');
        expect(missingArtifacts(promotionArtifactChecks('rule-x', 'B'), root), label).toHaveLength(
          1
        );
      }

      // ...while a hook that RUNS something named after the rule still registers,
      // quoted or not.
      for (const command of [
        'node scripts/enforce-rule-x.js',
        'node "C:/p/hooks/enforce-rule-x.js"'
      ]) {
        writeFileSync(
          templatePath,
          template({ matcher: 'Bash', hooks: [{ type: 'command', command }] }),
          'utf8'
        );
        expect(missingArtifacts(promotionArtifactChecks('rule-x', 'B'), root), command).toEqual([]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// rid 2026-09-14-gate-h-promotion (R10): the check read the `HardFloorCategory`
// union and `HARD_FLOOR_CATEGORIES` as one flattened member list, so a member of
// the union ALONE satisfied it. That is a gate verdict that is true while the
// thing it certifies is inert: `isHardFloorCategory` reads only the array, so
// `shouldPauseAtGate` returns `shouldPause: false` for the very category the gate
// just reported BACKED. Measured on the pre-change bytes:
//
//   union-only literal              -> gate BACKED | isHardFloorCategory false | shouldPause false
//   union-only doc citation         -> gate BACKED | isHardFloorCategory false | shouldPause false
//   array member cited by doc (repo)-> gate BACKED | isHardFloorCategory true  | shouldPause true
//
// Both halves are asserted below, in both directions: a verdict alone was not
// enough to establish the defect and is not enough to establish the repair.
describe('the check certifies what ENFORCES, not what is merely declared (behavior + integration)', () => {
  /** A `mode-gate.ts` whose UNION names `member` while its ARRAY does not. */
  function unionOnlyGate(member: string, doc?: string): string {
    return [
      'export type HardFloorCategory =',
      ...(doc === undefined ? [] : ['  /**', `   * ${doc}`, '   */']),
      `  | '${member}'`,
      "  | 'irreversible-external-side-effect';",
      '',
      'export const HARD_FLOOR_CATEGORIES: readonly HardFloorCategory[] = [',
      "  'irreversible-external-side-effect'",
      '] as const;',
      ''
    ].join('\n');
  }

  /** The same rule, registered the way the repo registers one: array + cited doc. */
  function arrayBackedGate(member: string): string {
    return [
      'export type HardFloorCategory =',
      "  | 'irreversible-external-side-effect';",
      '',
      'export const HARD_FLOOR_CATEGORIES: readonly HardFloorCategory[] = [',
      '  /**',
      `   * Per \`.peaks/memory/${member}.md\`: always pauses.`,
      '   */',
      `  '${member}',`,
      "  'irreversible-external-side-effect'",
      '] as const;',
      ''
    ].join('\n');
  }

  it('AC2 — a union-only member is rejected, and the half it certifies is inert', () => {
    const root = project('r10-union-only');
    try {
      writeMemory(root, 'rule-x', 'C');
      const gateDir = join(root, 'src', 'services', 'code');
      mkdirSync(gateDir, { recursive: true });
      const gatePath = join(gateDir, 'mode-gate.ts');
      const subject = 'rule-x';
      const asCategory = subject as HardFloorCategory;

      // (a) the rule name as a union-only literal. Pre-change this was BACKED.
      writeFileSync(gatePath, unionOnlyGate(subject), 'utf8');
      expect(missingArtifacts(promotionArtifactChecks(subject, 'C'), root)).toHaveLength(1);
      // The second half of the conjunction: what that verdict certified. Asking the
      // runtime the same file defines.
      expect(isHardFloorCategory(subject)).toBe(false);
      expect(
        shouldPauseAtGate({
          mode: '24h',
          step: 'phase-2-prd-confirm',
          hardFloorCategory: asCategory
        }).shouldPause
      ).toBe(false);

      // (b) a union-only member whose doc CITES the memory — the citation form of
      //     the same defect. Pre-change this was BACKED too.
      writeFileSync(
        gatePath,
        unionOnlyGate('rule-x-holder', 'Per `.peaks/memory/rule-x.md`: always pauses.'),
        'utf8'
      );
      expect(missingArtifacts(promotionArtifactChecks(subject, 'C'), root)).toHaveLength(1);

      // (c) the genuine form — array-backed, cited by its own doc block — passes.
      writeFileSync(gatePath, arrayBackedGate(subject), 'utf8');
      expect(missingArtifacts(promotionArtifactChecks(subject, 'C'), root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('AC2 — the gate and `isHardFloorCategory` agree on every member (fixture-free calibration)', () => {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

    // Every category the ARRAY enforces is backed by the gate...
    for (const category of HARD_FLOOR_CATEGORIES) {
      expect(
        missingArtifacts(promotionArtifactChecks(category, 'C'), repoRoot),
        `must back "${category}"`
      ).toEqual([]);
      expect(isHardFloorCategory(category), `"${category}" is in the array and must enforce`).toBe(
        true
      );
    }
    // ...and a literal the array does not contain is rejected by BOTH halves, so
    // neither can drift into certifying the other's absence.
    for (const outsider of [
      'rule-x',
      'multi-day-investments',
      'irreversible-external-side-effects'
    ]) {
      expect(
        missingArtifacts(promotionArtifactChecks(outsider, 'C'), repoRoot),
        outsider
      ).toHaveLength(1);
      expect(isHardFloorCategory(outsider), outsider).toBe(false);
    }
  });

  it('AC3 — the message names the declaration the predicate reads', () => {
    const root = project('r10-message');
    try {
      writeMemory(root, 'rule-x', 'C');
      const gateDir = join(root, 'src', 'services', 'code');
      mkdirSync(gateDir, { recursive: true });
      writeFileSync(join(gateDir, 'mode-gate.ts'), unionOnlyGate('rule-x'), 'utf8');

      const [failure] = missingArtifacts(promotionArtifactChecks('rule-x', 'C'), root);
      // The check has always SAID this. R10 is the change that made it true.
      expect(failure).toContain('must be a member of HARD_FLOOR_CATEGORIES');
      expect(HARD_FLOOR_CATEGORIES as readonly string[]).not.toContain('rule-x');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
