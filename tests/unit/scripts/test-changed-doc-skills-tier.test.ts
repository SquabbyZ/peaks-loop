/**
 * tests/unit/scripts/test-changed-doc-skills-tier.test.ts
 *
 * The docs/skills-only arm of the push-gate classifier (5.0.6). A README / docs / skills diff
 * used to reach NO mapping, so the pre-push gate ran the full 977-file suite for a prose-only
 * change. The arm maps the four prose classes onto the existing `skills` AREA, which the same
 * `src/<area>` rule already expands to `tests/unit/skills/`; the unconditional whole-tree tier
 * then rides along, so the tree-subject guards still see the diff.
 *
 * WHY A SIBLING OF `test-changed-classify.test.ts`. The tests cap is 500 lines and that file
 * carries 415 excess lines, so the file-size ratchet refuses growth in it (the same budget that
 * put `test-changed-config-path-triggers.test.ts` beside it). The arms live here; the two
 * README/docs rows that used to be unmapped stay in the sibling as line-neutral replacements.
 *
 * Paths are LITERALS on purpose: they are facts about the tree the gate classifies, not members
 * of a constant this file could pin against itself.
 *
 * Dimensions: `integration` is omitted — the classifier reads no fs/git fact and this file drives
 * no fixture; `render` is omitted — its verdict is an object, and its human-facing rendering is
 * the runner's stderr, asserted under `a11y`.
 */

import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/scripts/test-changed-doc-skills-tier.test.ts',
  ['behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'the classifier reads no fs/git fact; this file drives no fixture, and its runner wiring is covered in test-changed-classify.test.ts'
    },
    {
      dim: 'render',
      reason:
        'the classifier renders nothing — its verdict is an object, and its human-facing rendering is the runner stderr'
    }
  ]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const MODULE_URL = pathToFileURL(join(REPO_ROOT, 'scripts', 'test-changed-classify.mjs')).href;

type Entry = { status?: string; path?: string };

type Plan = {
  mode: 'full' | 'none' | 'subset';
  paths: string[];
  code: string;
  reasons: string[];
};

type ClassifyModule = {
  DOC_SKILLS_AREA: RegExp;
  GATE_GUARD_SUITES: readonly string[];
  LINT_GUARD_PATH: string;
  ROOT_TIER_SELECTOR: string;
  STANDARDS_GUARD_PATH: string;
  classifyChanged(entries: readonly Entry[], options?: { baselineContentMoved?: boolean }): Plan;
};

async function loadModule(): Promise<ClassifyModule> {
  return (await import(MODULE_URL)) as ClassifyModule;
}

/** The four prose classes the arm exists for, one representative path each. */
const DOC_SKILLS_PATHS: readonly string[] = [
  'skills/peaks-code/SKILL.md',
  'README.md',
  'README-en.md',
  'docs/guide.md',
  'CHANGELOG.md'
];

/** Paths that merely LOOK related and must not be read as the skills tier. */
const NEAR_MISSES: readonly string[] = [
  'src/services/README.md',
  'notes/docs/guide.md',
  'skills-docs/index.md',
  'README.zh-CN.md'
];

const skillsTierOf = (mod: ClassifyModule): string[] => [
  'tests/unit/skills',
  'tests/unit/skills/',
  ...mod.GATE_GUARD_SUITES,
  mod.ROOT_TIER_SELECTOR
];

describe('Scenario: behavior — a docs/skills-only diff selects the skills tier', () => {
  it.each(DOC_SKILLS_PATHS)(
    'when only %s changes, should select the skills tier and the whole-tree tier',
    async (path) => {
      // given: a prose path with no `src/<area>` and no changed test file
      // when:  the classifier classifies it
      // then:  a subset whose mapping is `tests/unit/skills/`, plus the unconditional tier
      const mod = await loadModule();
      const plan = mod.classifyChanged([{ status: 'M', path }]);

      expect(plan.mode, `${path} must not fall back to the whole suite`).toBe('subset');
      expect(plan.code).toBe('subset');
      for (const expected of skillsTierOf(mod)) {
        expect(plan.paths, `${path} must select ${expected}`).toContain(expected);
      }
      expect(plan.reasons.join(' '), 'the tier must be named, not left silent').toMatch(
        /docs\/skills tier/
      );
    }
  );

  it('when a docs path joins a src change, should union the skills tier with the src area', async () => {
    // given: a composite diff — the shape that used to be masked by the src mapping
    // when:  the classifier classifies it
    // then:  both selections survive: the prose mapping neither replaces nor is replaced
    const mod = await loadModule();
    const plan = mod.classifyChanged([
      { status: 'M', path: 'docs/guide.md' },
      { status: 'M', path: 'src/services/demo/x.ts' }
    ]);

    expect(plan.mode).toBe('subset');
    expect(plan.paths).toContain('tests/unit/skills/');
    expect(plan.paths).toContain('tests/unit/services');
    expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
  });

  it('when a docs path sits beside a full-suite trigger, should still be the whole suite', async () => {
    // given: the config trigger the arm must not outrank — its blast radius is not inferable
    // when:  the classifier classifies the composite diff
    // then:  `trigger`, not the smaller prose subset
    const mod = await loadModule();
    for (const trigger of ['package.json', 'scripts/test-changed.mjs', 'pnpm-lock.yaml']) {
      const plan = mod.classifyChanged([
        { status: 'M', path: 'README.md' },
        { status: 'M', path: trigger }
      ]);

      expect(plan.mode, `${trigger} must outrank the prose mapping`).toBe('full');
      expect(plan.code).toBe('trigger');
      expect(plan.paths).toEqual([]);
    }
  });
});

describe('Scenario: behavior — the arm stays narrow', () => {
  it('when a path merely resembles a prose class, should not select the skills tier', async () => {
    // given: look-alikes that share a name or a segment but are not one of the four classes
    // when:  each is classified alone
    // then:  none reaches `tests/unit/skills/`; a src look-alike keeps its own area mapping
    const mod = await loadModule();
    for (const path of NEAR_MISSES) {
      const plan = mod.classifyChanged([{ status: 'M', path }]);

      expect(plan.paths, `${path} must not select the skills tier`).not.toContain(
        'tests/unit/skills/'
      );
      expect(mod.DOC_SKILLS_AREA.test(path), `${path} must not match the arm`).toBe(false);
    }
    const inSrc = mod.classifyChanged([{ status: 'M', path: 'src/services/README.md' }]);
    expect(inSrc.paths).toContain('tests/unit/services');
  });

  it('when nothing maps and the path is not prose, should keep the whole-suite backstop', async () => {
    // given: the control the arm must not erode — an unmapped non-prose path
    // when:  the classifier classifies it
    // then:  full by the unmapped reason, exactly as before the arm existed
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: '.changeset/config.json' }]);

    expect(plan.mode).toBe('full');
    expect(plan.code).toBe('unmapped');
    expect(plan.paths).toEqual([]);
  });

  it('when the arm fires, should never return a silent empty selection', async () => {
    // given: every class the arm names
    // when:  each is classified alone
    // then:  the plan carries paths AND a reason, so a green run cannot come from an empty list
    const mod = await loadModule();
    for (const path of DOC_SKILLS_PATHS) {
      const plan = mod.classifyChanged([{ status: 'A', path }]);

      expect(plan.mode).toBe('subset');
      expect(plan.paths.length, `${path} selected no path`).toBeGreaterThan(0);
      expect(plan.reasons.length, `${path} carried no reason to print`).toBeGreaterThan(0);
    }
  });
});
