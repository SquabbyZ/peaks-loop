// tests/unit/skills/experience-review-benchmark-guides.test.ts
//
// Documentation contract for the remaining article-derived capability guides:
// P1 experience evaluation (HEART + triangulation + visual principles), P4
// deterministic review units, P5 reproducible benchmarks, growth diagnosis,
// the six-layer knowledge card check and the expanded design catalogs.
//
// Dimensions covered:
//   - render:      shipped guide markers and reference line budgets
//   - integration: SKILL.md links and sibling reference files on disk
//   - behavior:    OMITTED — the guides are prose contracts, not executable branches
//   - a11y:        OMITTED — no human-facing runtime surface is produced here

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/experience-review-benchmark-guides.test.ts',
  ['render', 'integration'],
  [
    {
      dim: 'behavior',
      reason:
        'the shipped artifacts are reference documents; there is no executable branch to exercise'
    },
    {
      dim: 'a11y',
      reason: 'the assertions read local documentation files and render no human-facing surface'
    }
  ]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function read(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, ...relativePath.split('/')), 'utf8');
}

function lineCount(text: string): number {
  return text.split(/\r?\n/).length;
}

describe('(render) the capability guides carry their required markers', () => {
  it('when the experience evaluation guide is read, should cover HEART triangulation and states', () => {
    // given: the peaks-design experience evaluation guide
    // when: its required sections are read
    // then: HEART, three stages, triangulation, visual principles and state coverage are present
    const guide = read('skills/peaks-design/references/experience-evaluation.md');

    expect(lineCount(guide)).toBeLessThanOrEqual(250);
    for (const marker of [
      'HEART',
      'Happiness',
      'Engagement',
      'Adoption',
      'Retention',
      'Task Success',
      'Three evaluation stages',
      'Triangulation rule',
      'Eight visual principles checklist',
      'State coverage matrix',
      'proxy evidence',
      'severity 0–4'
    ]) {
      expect(guide).toContain(marker);
    }
  });

  it('when the deterministic review guide is read, should cover units templates anchoring and recall', () => {
    // given: the peaks-reviewer deterministic review guide
    // when: its method sections are read
    // then: review units, rule templates, anchor verification and precision/recall are present
    const guide = read('skills/bee/peaks-reviewer/references/deterministic-review.md');

    expect(lineCount(guide)).toBeLessThanOrEqual(250);
    for (const marker of [
      'Required files first',
      'Review units',
      'Rule templates by file feature',
      'Comment anchoring and reflection',
      'Precision versus recall',
      'karpathy-reviewer',
      'reviewer-manifest-<rid>.json',
      'path:line'
    ]) {
      expect(guide).toContain(marker);
    }
  });

  it('when the benchmark evidence guide is read, should cover hyperfine warmup outliers and limits', () => {
    // given: the peaks-quality benchmark evidence guide
    // when: its protocol markers are read
    // then: hyperfine, warmup/runs, outlier handling, environment and safety are present
    const guide = read('skills/peaks-quality/references/benchmark-evidence.md');

    expect(lineCount(guide)).toBeLessThanOrEqual(250);
    for (const marker of [
      'hyperfine',
      '--warmup 3',
      '--runs 10',
      '--prepare',
      'Outliers',
      'Environment record',
      'not measured',
      '--ignore-failure'
    ]) {
      expect(guide).toContain(marker);
    }
  });

  it('when growth and knowledge guides are read, should carry the 人货场 and six-layer checks', () => {
    // given: the growth diagnosis and knowledge governance references
    // when: their framework markers are read
    // then: the four factors, three breakpoints, seven steps and six knowledge layers are present
    const growth = read('skills/peaks-sell/references/growth-diagnosis.md');
    const knowledge = read('skills/peaks-methodology/references/knowledge-governance.md');

    expect(lineCount(growth)).toBeLessThanOrEqual(250);
    for (const marker of [
      '人货场 3.0',
      '用户资产',
      '内容化供给',
      '全域触点',
      '匹配效率',
      '接不住',
      '流转不通',
      '效率不可比',
      'Seven-step analysis'
    ]) {
      expect(growth).toContain(marker);
    }
    for (const marker of ['知识卡片六层自检', '概念', '框架', '原理', '原则', '流程', '方法']) {
      expect(knowledge).toContain(marker);
    }
  });

  it('when peaks-design references are counted, should hold at most 8 docs within 250 lines', () => {
    // given: the consolidated peaks-design reference directory
    // when: its markdown documents and line counts are measured
    // then: the directory holds at most 8 docs and every doc stays within 250 lines
    const dir = join(REPO_ROOT, 'skills', 'peaks-design', 'references');
    const docs = readdirSync(dir).filter((name) => name.endsWith('.md'));

    expect(docs.length).toBeLessThanOrEqual(8);
    for (const doc of docs) {
      expect(lineCount(read(`skills/peaks-design/references/${doc}`)), doc).toBeLessThanOrEqual(
        250
      );
    }
  });

  it('when the design catalogs are read, should list ObsidianUI forever components and ASCII repos', () => {
    // given: the updated design catalog reference
    // when: the second-tier catalog sections are read
    // then: all three newly added references are present within the topic line cap
    const catalogs = read('skills/peaks-design/references/ui-design-catalogs.md');

    expect(lineCount(catalogs)).toBeLessThanOrEqual(250);
    for (const marker of [
      'ObsidianUI',
      'Forever components',
      'ASCII animation references',
      'bas3line/ascii',
      'neethanwu/ascii-art',
      'kailashsr38/ascii-magic-art'
    ]) {
      expect(catalogs).toContain(marker);
    }
  });
});

describe('(integration) the shipped skills link the new guides', () => {
  it('when the target SKILL.md files are read, should link each new guide and route', () => {
    // given: the target peak skills on disk
    // when: their bodies and linked guide files are checked
    // then: each guide exists and is named from the skill that owns it
    const links: readonly [string, string, string][] = [
      [
        'skills/peaks-design/SKILL.md',
        'references/experience-evaluation.md',
        'skills/peaks-design/references/experience-evaluation.md'
      ],
      [
        'skills/bee/peaks-qa/SKILL.md',
        'design/experience-eval-<rid>.json',
        'skills/bee/peaks-qa/references/artifact-contracts.md'
      ],
      [
        'skills/bee/peaks-reviewer/SKILL.md',
        'references/deterministic-review.md',
        'skills/bee/peaks-reviewer/references/deterministic-review.md'
      ],
      [
        'skills/peaks-quality/SKILL.md',
        'references/benchmark-evidence.md',
        'skills/peaks-quality/references/benchmark-evidence.md'
      ],
      [
        'skills/bee/peaks-perf-audit/references/audit-protocol.md',
        'hyperfine',
        'skills/bee/peaks-perf-audit/references/audit-protocol.md'
      ],
      [
        'skills/peaks-sell/SKILL.md',
        'references/growth-diagnosis.md',
        'skills/peaks-sell/references/growth-diagnosis.md'
      ],
      ['skills/peaks-content/SKILL.md', '人货场 3.0', 'skills/peaks-content/SKILL.md']
    ];

    for (const [skillPath, marker, guidePath] of links) {
      expect(read(skillPath)).toContain(marker);
      expect(existsSync(join(REPO_ROOT, ...guidePath.split('/')))).toBe(true);
    }
    expect(read('skills/bee/peaks-qa/references/artifact-contracts.md')).toContain(
      'experience-eval-<rid>.json'
    );
  });
});
