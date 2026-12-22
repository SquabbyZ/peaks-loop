// tests/unit/services/skills/skill-conformance-service.test.ts
//
// Skill-conformance audit: frontmatter presence, CLI-back references,
// loadStrategy/outputStyle advisories, the 800-line cap, bee fallback
// paths, and report accounting. Dimensions covered: behavior, integration,
// render; a11y omitted — the service emits structured advisory records and
// the CLI rendering lives in the command tests.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  auditSkillConformance,
  type ConformanceCheck
} from '../../../../src/services/skills/skill-conformance-service.js';

declareDimensions(
  'tests/unit/services/skills/skill-conformance-service.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'structured advisory records; CLI rendering is tested elsewhere' }]
);

const ALL_SKILLS = [
  'peaks-ide',
  'peaks-prd',
  'peaks-ui',
  'peaks-rd',
  'peaks-qa',
  'peaks-sc',
  'peaks-code',
  'peaks-design',
  'peaks-race-code',
  'peaks-race-design',
  'peaks-resume',
  'peaks-status',
  'peaks-test',
  'peaks-sop',
  'peaks-txt',
  'peaks-doctor',
  'peaks-quality',
  'peaks-race-quality'
] as const;

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-conformance-'));
  roots.push(root);
  return root;
}

function writeSkill(projectRoot: string, relativeDir: string, content: string): string {
  const filePath = join(projectRoot, 'skills', relativeDir, 'SKILL.md');
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
  return filePath;
}

function validSkill(): string {
  return [
    '---',
    'name: demo',
    'description: demo skill',
    'loadStrategy: on-demand',
    'outputStyle: peaks-concise-v1',
    '---',
    '',
    'Run `peaks skill list` to inspect.',
    ''
  ].join('\n');
}

function writeAllValid(projectRoot: string): void {
  for (const name of ALL_SKILLS) writeSkill(projectRoot, name, validSkill());
}

function checksFor(checks: readonly ConformanceCheck[], skill: string): ConformanceCheck[] {
  return checks.filter((check) => check.skill === skill);
}

describe('(behavior) conformance rules', () => {
  it('when no skill files exist, should fail every skill for missing SKILL.md', () => {
    // given: a project root whose skills directory has no skill folders
    // when: the conformance audit runs
    // then: all 18 skills report the missing-file failure
    const report = auditSkillConformance({ projectRoot: makeRoot() });
    expect(report.checked).toBe(18);
    expect(report.failed).toBe(18);
    expect(report.warned).toBe(0);
    expect(report.passed).toBe(0);
    expect(report.checks.every((c) => c.id === 'frontmatter:present')).toBe(true);
    expect(report.checks.every((c) => c.message === 'SKILL.md missing')).toBe(true);
    expect(report.summary).toBe('18 hard failure(s); fix before shipping');
  });

  it('when a skill declares every frontmatter field and a CLI ref, should emit no checks', () => {
    // given: all 18 skills carry conformant frontmatter and a peaks reference
    // when: the conformance audit runs
    // then: no checks are reported and the summary says all hard checks pass
    const root = makeRoot();
    writeAllValid(root);
    const report = auditSkillConformance({ projectRoot: root });
    expect(report).toEqual({
      checked: 0,
      passed: 0,
      warned: 0,
      failed: 0,
      checks: [],
      summary: 'all hard checks pass; warnings are advisory'
    });
  });

  it('when loadStrategy, outputStyle and CLI refs are absent, should warn three times', () => {
    // given: every skill is valid except one whose body lacks the advisories
    // when: the conformance audit runs
    // then: three advisory warnings are reported for that skill only
    const root = makeRoot();
    writeAllValid(root);
    writeSkill(
      root,
      'peaks-ide',
      '---\nname: peaks-ide\ndescription: planner\n---\nplain body without commands\n'
    );
    const report = auditSkillConformance({ projectRoot: root });
    const checks = checksFor(report.checks, 'peaks-ide');
    expect(checks.map((c) => c.id).sort()).toEqual([
      'cli-back:present',
      'loadStrategy:declared',
      'outputStyle:declared'
    ]);
    expect(checks.every((c) => c.level === 'warn')).toBe(true);
    expect(report.checked).toBe(3);
    expect(report.warned).toBe(3);
    expect(report.failed).toBe(0);
    expect(report.summary).toBe('all hard checks pass; warnings are advisory');
  });

  it('when a required frontmatter field is missing, should report a hard failure', () => {
    // given: a skill whose frontmatter omits name but keeps the other fields
    // when: the conformance audit runs
    // then: only the missing name field fails
    const root = makeRoot();
    writeAllValid(root);
    writeSkill(
      root,
      'peaks-rd',
      [
        '---',
        'description: rd skill',
        'loadStrategy: eager',
        'outputStyle: peaks-concise-v1',
        '---',
        'Run `peaks status` here.'
      ].join('\n')
    );
    const checks = checksFor(auditSkillConformance({ projectRoot: root }).checks, 'peaks-rd');
    expect(checks).toEqual([
      {
        id: 'frontmatter:name',
        skill: 'peaks-rd',
        level: 'fail',
        message: 'frontmatter missing required field "name"'
      }
    ]);
  });

  it('when a SKILL.md has no frontmatter block, should report both required fields missing', () => {
    // given: a skill file with plain content and no frontmatter delimiters
    // when: the conformance audit runs
    // then: name and description fail while body advisories still emit
    const root = makeRoot();
    writeAllValid(root);
    writeSkill(root, 'peaks-ui', 'Use `peaks status` to see progress.\n');
    const checks = checksFor(auditSkillConformance({ projectRoot: root }).checks, 'peaks-ui');
    expect(checks.map((c) => c.id)).toEqual([
      'frontmatter:name',
      'frontmatter:description',
      'loadStrategy:declared',
      'outputStyle:declared'
    ]);
    expect(checks.filter((c) => c.level === 'fail').every((c) => c.skill === 'peaks-ui')).toBe(
      true
    );
  });

  it('when frontmatter lines are malformed, should skip them and trim keys and values', () => {
    // given: frontmatter containing a colon-less line, an empty key and padded pairs
    // when: the conformance audit runs
    // then: valid pairs parse and the malformed lines are ignored
    const root = makeRoot();
    writeAllValid(root);
    writeSkill(
      root,
      'peaks-sop',
      [
        '---',
        'name : peaks-sop',
        'description :   sop skill  ',
        'not-a-pair',
        ': orphan',
        'loadStrategy: eager',
        'outputStyle: peaks-concise-v1',
        '---',
        'Run `peaks status`.'
      ].join('\n')
    );
    const checks = checksFor(auditSkillConformance({ projectRoot: root }).checks, 'peaks-sop');
    expect(checks).toEqual([]);
  });

  it('when a SKILL.md is empty, should not report a line-cap failure', () => {
    // given: a zero-byte SKILL.md file
    // when: the conformance audit runs
    // then: frontmatter fails and body warnings emit but the line cap passes
    const root = makeRoot();
    writeAllValid(root);
    writeSkill(root, 'peaks-test', '');
    const checks = checksFor(auditSkillConformance({ projectRoot: root }).checks, 'peaks-test');
    expect(checks.some((c) => c.id === 'line-count:cap')).toBe(false);
    expect(checks.map((c) => c.id).sort()).toEqual([
      'cli-back:present',
      'frontmatter:description',
      'frontmatter:name',
      'loadStrategy:declared',
      'outputStyle:declared'
    ]);
  });
});

describe('(integration) skill tree resolution', () => {
  it('when a skill lives under skills/bee only, should audit the bee SKILL.md', () => {
    // given: only the bee-nested copy of peaks-ui exists
    // when: the conformance audit runs
    // then: peaks-ui produces no checks and the other 17 still fail
    const root = makeRoot();
    writeSkill(root, join('bee', 'peaks-ui'), validSkill());
    const report = auditSkillConformance({ projectRoot: root });
    expect(checksFor(report.checks, 'peaks-ui')).toEqual([]);
    expect(report.failed).toBe(17);
  });

  it('when both top-level and bee copies exist, should prefer the top-level file', () => {
    // given: an invalid top-level peaks-rd and a valid bee copy
    // when: the conformance audit runs
    // then: the top-level invalid file determines the checks
    const root = makeRoot();
    writeSkill(root, join('bee', 'peaks-rd'), validSkill());
    writeSkill(root, 'peaks-rd', 'no frontmatter at all');
    const checks = checksFor(auditSkillConformance({ projectRoot: root }).checks, 'peaks-rd');
    expect(checks.some((c) => c.id === 'frontmatter:name' && c.level === 'fail')).toBe(true);
  });

  it('when a skill body exceeds 800 lines, should fail the line-count cap', () => {
    // given: a peaks-qa SKILL.md with 805 lines
    // when: the conformance audit runs
    // then: the line-count cap fails with the measured count
    const root = makeRoot();
    const lines = [
      '---',
      'name: peaks-qa',
      'description: qa skill',
      'loadStrategy: on-demand',
      'outputStyle: peaks-concise-v1',
      '---',
      'Run `peaks status`.'
    ];
    while (lines.length < 805) lines.push('filler');
    writeSkill(root, 'peaks-qa', lines.join('\n'));
    const checks = checksFor(auditSkillConformance({ projectRoot: root }).checks, 'peaks-qa');
    expect(checks).toEqual([
      {
        id: 'line-count:cap',
        skill: 'peaks-qa',
        level: 'fail',
        message: '805 lines > 800 cap (Karpathy)'
      }
    ]);
  });

  it('when a skill body has exactly 800 lines, should not fail the line-count cap', () => {
    // given: a peaks-qa SKILL.md with the boundary-exact 800 lines
    // when: the conformance audit runs
    // then: no line-count check is emitted
    const root = makeRoot();
    const lines = [
      '---',
      'name: peaks-qa',
      'description: qa skill',
      'loadStrategy: on-demand',
      'outputStyle: peaks-concise-v1',
      '---',
      'Run `peaks status`.'
    ];
    while (lines.length < 800) lines.push('filler');
    writeSkill(root, 'peaks-qa', lines.join('\n'));
    const checks = checksFor(auditSkillConformance({ projectRoot: root }).checks, 'peaks-qa');
    expect(checks).toEqual([]);
  });
});

describe('(render) report shape and accounting', () => {
  it('when failures and warnings coexist, should count each level consistently', () => {
    // given: a root where one skill warns only and the others are missing
    // when: the conformance audit runs
    // then: totals match the check levels and the summary reflects hard failures
    const root = makeRoot();
    writeSkill(root, 'peaks-ide', '---\nname: peaks-ide\ndescription: planner\n---\nplain body\n');
    const report = auditSkillConformance({ projectRoot: root });
    expect(Object.keys(report).sort()).toEqual([
      'checked',
      'checks',
      'failed',
      'passed',
      'summary',
      'warned'
    ]);
    expect(report.checked).toBe(report.checks.length);
    expect(report.failed).toBe(report.checks.filter((c) => c.level === 'fail').length);
    expect(report.warned).toBe(report.checks.filter((c) => c.level === 'warn').length);
    expect(report.passed).toBe(report.checks.filter((c) => c.level === 'pass').length);
    expect(report.failed).toBe(17);
    expect(report.warned).toBe(3);
    expect(report.passed).toBe(0);
    expect(report.summary).toBe('17 hard failure(s); fix before shipping');
  });
});
