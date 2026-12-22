// tests/unit/services/doctor/skill-apply-note.test.ts
//
// Branch coverage for the doctor skill-apply-note check: required-skill
// filtering, runbook extraction, destructive --apply pattern matching,
// authorization-keyword detection, read-failure skipping and check-row shapes.
//
// Dimensions covered:
//   - behavior:    gating logic and authorization keyword acceptance
//   - integration: real temp skill files read through readText
//   - render:      the DoctorCheck row id, ok flag and message shape
//   - a11y:        human-readable passing and failing messages

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { check } from '../../../../src/services/doctor/doctor-service/checks/skill-apply-note.js';
import type {
  DoctorCheck,
  DoctorContext,
  DoctorSkillEntry
} from '../../../../src/services/doctor/doctor-service/types.js';

declareDimensions('tests/unit/services/doctor/skill-apply-note.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(label = 'apply-note'): string {
  const root = mkdtempSync(join(tmpdir(), `peaks-${label}-`));
  roots.push(root);
  return root;
}

function writeSkill(root: string, name: string, body: string): DoctorSkillEntry {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  const skillPath = join(directory, 'SKILL.md');
  writeFileSync(skillPath, body, 'utf8');
  return { name, directory, skillPath };
}

function context(skills: DoctorSkillEntry[]): DoctorContext {
  return {
    options: {},
    registry: { skills, failures: [] },
    skills,
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: process.platform,
    resolvedL3Root: '',
    projectRootResolver: () => null,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

async function runChecks(skills: DoctorSkillEntry[]): Promise<readonly DoctorCheck[]> {
  return await Promise.resolve(check.run(context(skills)));
}

function runbook(lines: string[]): string {
  return ['# Skill', '', '## Default runbook', ...lines, ''].join('\n');
}

describe('Scenario: behavior — runbook gating decisions', () => {
  it('when a registry holds a non-required and a required skill, should check only the required one', async () => {
    // given: a non-required skill with a destructive runbook and a required skill with clean lines
    // when: the check runs
    // then: only the required skill yields a passing row
    const root = workspace('required-filter');
    const custom = writeSkill(root, 'peaks-custom', runbook(['- peaks memory sync --apply']));
    const required = writeSkill(root, 'peaks-code', runbook(['- run the local build only']));
    const checks = await runChecks([custom, required]);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toEqual({
      id: 'skill-apply-note:peaks-code',
      ok: true,
      message: 'Skill peaks-code runbook has no destructive --apply commands to gate'
    });
  });

  it('when a required skill has no Default runbook heading, should emit no row', async () => {
    // given: a required skill whose body has no Default runbook section
    // when: the check runs
    // then: no check row is emitted
    const root = workspace('no-runbook');
    const skill = writeSkill(root, 'peaks-prd', '# PRD\n\n## Notes\n- nothing here\n');
    expect(await runChecks([skill])).toEqual([]);
  });

  it('when a destructive command sits after the runbook section, should not gate it', async () => {
    // given: a clean runbook followed by another section holding a destructive command
    // when: the check runs
    // then: the later command is ignored and the row passes
    const root = workspace('section-boundary');
    const skill = writeSkill(
      root,
      'peaks-rd',
      '# RD\n\n## Default runbook\n- nothing destructive\n\n## Notes\n- peaks memory sync --apply\n'
    );
    const checks = await runChecks([skill]);
    expect(checks).toHaveLength(1);
    expect(checks[0]?.ok).toBe(true);
    expect(checks[0]?.message).toContain('no destructive --apply commands to gate');
  });

  it('when a runbook ends at the heading, should pass with no commands to gate', async () => {
    // given: a required skill whose Default runbook heading is the last line
    // when: the check runs
    // then: the empty section produces a passing row
    const root = workspace('empty-runbook');
    const skill = writeSkill(root, 'peaks-ui', '# UI\n\n## Default runbook\n');
    const checks = await runChecks([skill]);
    expect(checks).toHaveLength(1);
    expect(checks[0]?.id).toBe('skill-apply-note:peaks-ui');
    expect(checks[0]?.ok).toBe(true);
  });

  it('when every destructive pattern is gated with an authorization note, should pass with the count', async () => {
    // given: a runbook listing all five destructive command families and an approval note
    // when: the check runs
    // then: one passing row counts all six destructive lines
    const root = workspace('all-patterns');
    const commands = [
      '- run `peaks memory sync --apply`',
      '- run `peaks memory extract --apply`',
      '- run `peaks artifacts sync --apply`',
      '- run `peaks openspec archive --apply`',
      '- run `peaks standards init --apply`',
      '- run `peaks standards update --apply`'
    ];
    const skill = writeSkill(
      root,
      'peaks-qa',
      [
        '# QA',
        '',
        '## Default runbook',
        ...commands,
        '',
        'Only run these with explicit approval.',
        ''
      ].join('\n')
    );
    const checks = await runChecks([skill]);
    expect(checks).toEqual([
      {
        id: 'skill-apply-note:peaks-qa',
        ok: true,
        message: 'Skill peaks-qa gates 6 destructive --apply command(s) with an authorization note'
      }
    ]);
  });

  it('when any authorization keyword appears in the runbook, should accept it', async () => {
    // given: one runbook per authorization keyword with one destructive command
    // when: the check runs on each
    // then: each row passes with the one-command message
    const keywords = ['authorized', 'explicit', '--dry-run', 'approved', 'only after', 'only when'];
    for (const [index, keyword] of keywords.entries()) {
      const root = workspace(`keyword-${String(index)}`);
      const name = index % 2 === 0 ? 'peaks-sc' : 'peaks-txt';
      const skill = writeSkill(
        root,
        name,
        runbook(['- peaks openspec archive --apply', `- ${keyword} a review first`])
      );
      const checks = await runChecks([skill]);
      expect(checks[0]?.ok, keyword).toBe(true);
      expect(checks[0]?.message).toBe(
        `Skill ${name} gates 1 destructive --apply command(s) with an authorization note`
      );
    }
  });

  it('when destructive commands have no authorization note, should fail the check', async () => {
    // given: a runbook with two destructive commands and no authorization wording
    // when: the check runs
    // then: one failing row counts both commands and names the missing note
    const root = workspace('no-auth');
    const skill = writeSkill(
      root,
      'peaks-prd',
      '# PRD\n\n## Default runbook\n- peaks memory sync --apply\n- peaks standards update --apply\n'
    );
    const checks = await runChecks([skill]);
    expect(checks).toEqual([
      {
        id: 'skill-apply-note:peaks-prd',
        ok: false,
        message:
          'Skill peaks-prd has 2 destructive --apply command(s) without an authorization/dry-run note in the runbook section'
      }
    ]);
  });
});

describe('Scenario: integration — unreadable skill files', () => {
  it('when a required skill file cannot be read, should skip it and continue with the rest', async () => {
    // given: a required skill whose SKILL.md path is missing followed by a readable required skill
    // when: the check runs
    // then: the unreadable skill emits no row and the readable one still produces its row
    const root = workspace('unreadable');
    const missing: DoctorSkillEntry = {
      name: 'peaks-ui',
      directory: join(root, 'missing'),
      skillPath: join(root, 'missing', 'SKILL.md')
    };
    const good = writeSkill(root, 'peaks-code', runbook(['- no destructive command']));
    const checks = await runChecks([missing, good]);
    expect(checks).toHaveLength(1);
    expect(checks[0]?.id).toBe('skill-apply-note:peaks-code');
    expect(checks[0]?.ok).toBe(true);
  });
});

describe('Scenario: render — the check plugin surface', () => {
  it('when the plugin is inspected, should expose the stable name and an async-capable run', () => {
    // given: the exported check plugin
    // when: its name and run result are inspected
    // then: the name is skill-apply-note and an empty registry yields an empty array
    expect(check.name).toBe('skill-apply-note');
    const result = check.run(context([]));
    expect(result).toBeInstanceOf(Promise);
    return expect(result).resolves.toEqual([]);
  });
});

describe('Scenario: a11y — readable passing and failing messages', () => {
  it('when a runbook passes and fails, should emit plain-language explanations', async () => {
    // given: one clean required skill and one ungated required skill
    // when: the check runs on both
    // then: the passing message says there is nothing to gate and the failing one names the risk
    const root = workspace('messages');
    const clean = writeSkill(root, 'peaks-code', runbook(['- build the project']));
    const risky = writeSkill(root, 'peaks-rd', runbook(['- peaks memory sync --apply']));
    const checks = await runChecks([clean, risky]);
    const byId = new Map(checks.map((entry) => [entry.id, entry]));
    const cleanRow = byId.get('skill-apply-note:peaks-code');
    const riskyRow = byId.get('skill-apply-note:peaks-rd');
    expect(cleanRow?.ok).toBe(true);
    expect(cleanRow?.message).toContain('no destructive --apply commands to gate');
    expect(riskyRow?.ok).toBe(false);
    expect(riskyRow?.message).toContain(
      'without an authorization/dry-run note in the runbook section'
    );
  });
});
