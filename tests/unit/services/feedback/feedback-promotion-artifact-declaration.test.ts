// tests/unit/services/feedback/feedback-promotion-artifact-declaration.test.ts
//
// The not-to-promote declaration and the parsed-evidence cases: a declaration
// must be corroborated, bounded and unable to bury a broken promotion, and
// every artifact is parsed rather than mentioned. Split out of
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
  listPromotionExempt,
  listUnpromotedFeedback,
  missingArtifacts,
  promoteFeedback,
  promotionArtifactChecks,
  sopIdForFeedback
} from '~/src/services/feedback/feedback-promotion-service';
import {
  project,
  writeDeclaredMemory,
  writeMemory
} from './_feedback-promotion-artifact-helpers.js';

declareDimensions(
  'tests/unit/services/feedback/feedback-promotion-artifact-declaration.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'envelope fields are asserted in the sibling artifact file' },
    {
      dim: 'a11y',
      reason: 'no user-facing render surface; the gate output is machine-readable JSON'
    }
  ]
);

// rid 2026-09-14-gate-h-promotion (classify slice): the gate knew only
// "has artifact" / "has no artifact", so a memory that prescribes no action could
// never pass. The declaration gives it a way to say so — bounded, corroborated,
// reported, and unable to bury a broken promotion.
describe('the not-to-promote declaration (behavior + integration)', () => {
  it('CONTROL — a merely unpromoted memory still fails, and only the declaration changes that', () => {
    const root = project('decl-control');
    try {
      writeDeclaredMemory(root, 'bare-rule');
      expect(listUnpromotedFeedback({ projectRoot: root }).map((u) => u.name)).toEqual([
        'bare-rule'
      ]);
      expect(listPromotionExempt({ projectRoot: root })).toEqual([]);

      // Same tree, same gate: add the declaration (and the frontmatter claim it
      // restates) and the memory leaves the failure set — visibly, not silently.
      writeDeclaredMemory(root, 'bare-rule', {
        extraFrontmatter: ['  scope: harness-level / non-actionable'],
        declaration: {
          code: 'non-actionable',
          reason: 'records an observation; prescribes no action'
        }
      });
      expect(listUnpromotedFeedback({ projectRoot: root })).toEqual([]);
      expect(listPromotionExempt({ projectRoot: root }).map((e) => `${e.name}:${e.code}`)).toEqual([
        'bare-rule:non-actionable'
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a declaration the memory itself does not corroborate', () => {
    const root = project('decl-uncorroborated');
    try {
      // `notToPromote: non-actionable` but no `non-actionable` anywhere in the
      // memory: a declaration may restate a claim, never invent one.
      writeDeclaredMemory(root, 'unbacked', {
        declaration: { code: 'non-actionable', reason: 'trust me' }
      });
      const unpromoted = listUnpromotedFeedback({ projectRoot: root });
      expect(unpromoted.map((u) => u.name)).toEqual(['unbacked']);
      expect(unpromoted[0]!.reason).toContain('not corroborated');
      expect(listPromotionExempt({ projectRoot: root })).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a code outside the closed vocabulary', () => {
    const root = project('decl-freeform');
    try {
      writeDeclaredMemory(root, 'custom-code', {
        extraFrontmatter: ['  scope: x / non-actionable'],
        declaration: { code: 'because-i-said-so', reason: 'free text is not a code' }
      });
      expect(listUnpromotedFeedback({ projectRoot: root })[0]!.reason).toContain(
        'not a recognised code'
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a declaration with no reason', () => {
    const root = project('decl-noreason');
    try {
      writeDeclaredMemory(root, 'silent-exemption', {
        extraFrontmatter: ['  scope: x / non-actionable'],
        declaration: { code: 'non-actionable', reason: null }
      });
      expect(listUnpromotedFeedback({ projectRoot: root })[0]!.reason).toContain(
        'has no `notToPromoteReason`'
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a declaration that coexists with a promotion marker (cannot bury a broken promotion)', () => {
    const root = project('decl-contradiction');
    try {
      writeDeclaredMemory(root, 'both-claims', {
        extraFrontmatter: ['  scope: x / non-actionable'],
        declaration: { code: 'non-actionable', reason: 'both at once' },
        layer: 'A'
      });
      const unpromoted = listUnpromotedFeedback({ projectRoot: root });
      expect(unpromoted.map((u) => u.name)).toEqual(['both-claims']);
      expect(unpromoted[0]!.reason).toContain('carries both a layer A promotion marker');
      expect(listPromotionExempt({ projectRoot: root })).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('accepts a closed-slice note corroborated by the artifact it cites', () => {
    const root = project('decl-slice-note');
    try {
      writeDeclaredMemory(root, 'design-note', {
        extraFrontmatter: [
          '  sourceArtifact: .peaks/_runtime/2026-06-06-session-22f08c/txt/handoff.md'
        ],
        declaration: { code: 'closed-slice-note', reason: 'a design record from a closed slice' }
      });
      expect(listUnpromotedFeedback({ projectRoot: root })).toEqual([]);
      expect(listPromotionExempt({ projectRoot: root })[0]!.code).toBe('closed-slice-note');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses to promote a memory that declares itself out of the gate', async () => {
    const root = project('decl-promote');
    try {
      const memoryPath = writeDeclaredMemory(root, 'declared', {
        extraFrontmatter: ['  scope: x / non-actionable'],
        declaration: { code: 'non-actionable', reason: 'not a rule' }
      });
      // Tool and gate must agree: the command may not print `effective: true` for
      // the very state the gate rejects.
      await expect(
        promoteFeedback({
          feedbackPath: memoryPath,
          layer: 'A',
          promotedBy: 'test',
          sessionId: 'sid-test',
          projectRoot: root
        })
      ).rejects.toThrow(/contradict that declaration/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// rid 2026-09-14-gate-h-promotion (R2): every layer used to be checked with
// `text.includes(<rule>)` over the whole file. A substring test cannot tell
// "the rule is registered" from "a comment saying the rule is absent", so a
// tree that was a pure REFUSAL passed all three layers: an invalid-JSON
// registry, a settings template saying "do NOT add a matcher", a mode-gate line
// saying the rule is deliberately not a category — in each case the rule's name
// was still in the bytes. Each check now parses its evidence and asserts the
// SHAPE, and a file it cannot read or parse is a finding, not a permit.
describe('the artifact must be parsed, not merely mentioned (behavior + integration)', () => {
  it('AC4/AC2 — layer A: same substring, refusal vs registry entry', () => {
    const root = project('fool-a');
    try {
      const id = sopIdForFeedback('rule-x');
      writeMemory(root, 'rule-x', 'A');
      mkdirSync(join(root, '.peaks', 'sops', id), { recursive: true });
      writeFileSync(
        join(root, '.peaks', 'sops', id, 'sop.json'),
        JSON.stringify({ id, gates: [] }),
        'utf8'
      );
      const registryPath = join(root, '.peaks', 'sops', 'registry.json');

      // The refusal: the id is in the bytes and the file is not JSON.
      const refusal = `{\n  "sops": [\n    { "id": "${id}", "path": "sops/${id}/sop.json" },\n  ]\n  <<< not JSON >>>\n`;
      writeFileSync(registryPath, refusal, 'utf8');
      expect(refusal.includes(`"${id}"`)).toBe(true); // the substring the old check matched on
      expect(missingArtifacts(promotionArtifactChecks('rule-x', 'A'), root)).toHaveLength(1);

      // The genuine entry: the same substring, inside a file that parses.
      writeFileSync(
        registryPath,
        JSON.stringify({
          version: 1,
          sops: [{ id, path: `sops/${id}/sop.json`, gates: [] }],
          gateCount: 0
        }),
        'utf8'
      );
      expect(missingArtifacts(promotionArtifactChecks('rule-x', 'A'), root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('AC4/AC2 — layer B: naming the rule in prose is not registering a hook', () => {
    const root = project('fool-b');
    try {
      writeMemory(root, 'rule-x', 'B');
      const templatePath = join(root, '.peaks', '.claude-settings-template.json');

      const prose = { env: { NOTE: 'do NOT add a matcher for rule-x' }, hooks: { PreToolUse: [] } };
      writeFileSync(templatePath, JSON.stringify(prose, null, 2), 'utf8');
      expect(JSON.stringify(prose).includes('rule-x')).toBe(true); // the substring the old check matched on
      expect(missingArtifacts(promotionArtifactChecks('rule-x', 'B'), root)).toHaveLength(1);

      writeFileSync(
        templatePath,
        JSON.stringify(
          {
            hooks: {
              PreToolUse: [
                {
                  matcher: 'Bash',
                  hooks: [{ type: 'command', command: 'node scripts/enforce-rule-x.js' }]
                }
              ]
            }
          },
          null,
          2
        ),
        'utf8'
      );
      expect(missingArtifacts(promotionArtifactChecks('rule-x', 'B'), root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('AC4/AC2 — layer C: a line saying the rule is NOT a category is not a category', () => {
    const root = project('fool-c');
    try {
      writeMemory(root, 'rule-x', 'C');
      const gateDir = join(root, 'src', 'services', 'code');
      mkdirSync(gateDir, { recursive: true });
      const gatePath = join(gateDir, 'mode-gate.ts');

      const refusal = [
        '// TODO: rule-x is DELIBERATELY NOT a hard-floor category.',
        'export type HardFloorCategory =',
        "  | 'irreversible-external-side-effect';",
        '',
        'export const HARD_FLOOR_CATEGORIES: readonly HardFloorCategory[] = [',
        "  'irreversible-external-side-effect'",
        '] as const;',
        ''
      ].join('\n');
      writeFileSync(gatePath, refusal, 'utf8');
      expect(refusal.includes('rule-x')).toBe(true); // the substring the old check matched on
      expect(missingArtifacts(promotionArtifactChecks('rule-x', 'C'), root)).toHaveLength(1);

      // A real registration: the rule is cited by the doc block of a member of
      // the vocabulary (this repo's layer-C convention).
      const genuine = [
        'export type HardFloorCategory =',
        "  | 'irreversible-external-side-effect';",
        '',
        'export const HARD_FLOOR_CATEGORIES: readonly HardFloorCategory[] = [',
        '  /**',
        '   * Per `.peaks/memory/rule-x.md` (user-given rule): always pauses.',
        '   */',
        "  'rule-x-rule'",
        '] as const;',
        ''
      ].join('\n');
      writeFileSync(gatePath, genuine, 'utf8');
      expect(genuine.includes('rule-x')).toBe(true);
      expect(missingArtifacts(promotionArtifactChecks('rule-x', 'C'), root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('AC3 — absent, unparseable, misshaped, empty or unreadable is a finding, never a permit', () => {
    const root = project('ac3-cases');
    try {
      writeMemory(root, 'rule-x', 'A');
      const id = sopIdForFeedback('rule-x');
      const manifestPath = join(root, '.peaks', 'sops', id, 'sop.json');
      mkdirSync(join(root, '.peaks', 'sops', id), { recursive: true });
      const manifestOnly = promotionArtifactChecks('rule-x', 'A').filter(
        (c) => c.evidence === 'sop-manifest'
      );
      const decision = (): string => {
        const missing = missingArtifacts(manifestOnly, root);
        return missing.length === 0 ? 'permitted' : missing[0]!;
      };

      // 1. the file is missing
      expect(decision()).toContain('(absent)');
      // 2. the file is present but is not valid JSON
      writeFileSync(manifestPath, `{ "id": "${id}", <<< not json >>> `, 'utf8');
      expect(decision()).toContain('not valid JSON');
      // 3. valid JSON whose shape is not the expected one
      writeFileSync(manifestPath, '[1, 2, 3]', 'utf8');
      expect(decision()).toContain('not a JSON object');
      // 4. it parses but is empty
      writeFileSync(manifestPath, '{}', 'utf8');
      expect(decision()).toContain('does not declare id');
      // 5. the path exists but cannot be read — a directory here raises the same
      //    error class as a permission denial, and must not read as "backed".
      rmSync(manifestPath, { force: true });
      mkdirSync(manifestPath, { recursive: true });
      expect(decision()).toContain('(unreadable)');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('AC6 — the gate still bites: the control memories are still reported', () => {
    const root = project('ac6-control');
    try {
      writeMemory(root, 'control-unpromoted'); // no marker at all
      writeMemory(root, 'control-paper-only', 'A'); // marker, no artifact
      const unpromoted = listUnpromotedFeedback({ projectRoot: root });
      expect(unpromoted.map((u) => u.name)).toEqual(['control-paper-only', 'control-unpromoted']);
      expect(unpromoted[0]!.reason).toContain('marker claims layer A but the artifact is missing');
      expect(unpromoted[1]!.reason).toContain('no promotion marker');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("AC5 — the repo's own layer-C promotion is still backed (calibration, not a fixture)", () => {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
    // The one real layer-C promotion cites its memory from the category's doc
    // block. Reporting it missing would be a false positive on a file already
    // known good — the calibration the reader needs before it is trusted.
    expect(
      missingArtifacts(promotionArtifactChecks('2026-06-28-full-auto-boundary', 'C'), repoRoot)
    ).toEqual([]);
    // ...and the same file must NOT back a rule it merely mentions elsewhere.
    expect(missingArtifacts(promotionArtifactChecks('rule-x', 'C'), repoRoot)).toHaveLength(1);
  });
});
