// tests/unit/skills/peaks-compose-contract.test.ts
//
// The static contracts around the planner: peaks-code is not widened (RL-8),
// the planner is a separate skill that cites the red lines, no CLI verb was
// added, the planner modules carry no network capability, the new skill adds no
// plain-language finding, and a plan can never carry a lane verdict.
//
// Dimensions:
//   - behavior:    the run gate and the forbidden-verdict rule
//   - integration: the shipped SKILL.md files, the command registry, the scripts
//   - render:      the plan object's own fields
//   - a11y:        the readiness result a reader acts on

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { createProgram } from '../../../src/cli/program.js';
import {
  lintSkillLoopEngineeringReadiness,
  stripHygieneBlock
} from '../../../src/services/standards/loop-engineering-readiness-lint.js';
import { findPlainLanguageFindings } from '../../../src/services/standards/plain-language-judgment-check.js';
import {
  FORBIDDEN_FIELDS,
  candidateSetPath,
  mayRunLane,
  planPath,
  validateLanePlan
} from '../../../skills/peaks-compose/lib/plan.mjs';
import { intentProfilePath } from '../../../skills/peaks-compose/lib/intent-profile.mjs';
import { COMPOSE_DIR, REPO_ROOT, draftPlan, laneRows } from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

/** Frontmatter of a SKILL.md as a parsed object. */
function frontmatter(file: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'));
  if (match?.[1] === undefined) throw new Error(`${file} has no frontmatter`);
  return (parseYaml(match[1]) ?? {}) as Record<string, unknown>;
}

/** Every command name registered anywhere in the program. */
function allCommands(command: { name(): string; commands: unknown[] }): string[] {
  const names = [command.name()];
  for (const child of command.commands as Array<{ name(): string; commands: unknown[] }>) {
    names.push(...allCommands(child));
  }
  return names;
}

describe('(integration) RL-8 and the planner boundary', () => {
  it('when peaks-code is read, should still declare itself code-domain only', () => {
    // given: the shipped peaks-code skill
    // when: its description and scope section are read
    // then: it is code-domain, it is not a general orchestrator, and it claims no cross-lane planning
    const text = readFileSync(join(REPO_ROOT, 'skills', 'peaks-code', 'SKILL.md'), 'utf8');
    const description = String(
      frontmatter(join(REPO_ROOT, 'skills', 'peaks-code', 'SKILL.md')).description ?? ''
    );
    expect(description.startsWith('Code-domain loop engineering orchestrator')).toBe(true);
    expect(description).not.toContain('compose');
    expect(text).toContain('## Scope (RL-8');
    expect(text).toContain('not a general-purpose orchestrator');
  });

  it('when the planner is read, should cite the red lines and pass the readiness lint', () => {
    // given: the shipped peaks-compose skill
    // when: its frontmatter and body are linted
    // then: it declares RL-1 and RL-8, cites the guideline, and passes rules 1 to 3
    const file = join(COMPOSE_DIR, 'SKILL.md');
    const text = readFileSync(file, 'utf8');
    const meta = frontmatter(file).metadata as Record<string, unknown>;
    expect(meta.red_lines).toEqual(['RL-1', 'RL-8']);
    expect(text).toContain('.peaks/standards/loop-engineering-guidelines.md');
    const result = lintSkillLoopEngineeringReadiness(text);
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('when the command registry is read, should hold no compose verb', () => {
    // given: the whole registered command set
    // when: every command name is searched
    // then: no command anywhere is named compose
    const names = allCommands(
      createProgram() as unknown as { name(): string; commands: unknown[] }
    );
    expect(names.filter((name) => /^compose$/i.test(name))).toEqual([]);
  });

  it('when the capability-usage audit runs, should pass against the unchanged baseline', () => {
    // given: the committed capability-usage baseline
    // when: the audit runs in check mode
    // then: it exits zero — no verb was added or removed
    expect(() =>
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, 'scripts', 'audit-capability-usage.mjs'), '--check'],
        {
          cwd: REPO_ROOT,
          stdio: 'pipe',
          windowsHide: true
        }
      )
    ).not.toThrow();
  });

  it('when the planner modules are read, should reference no network capability', () => {
    // given: every dependency-free module under the planner
    // when: each source is searched for a network token
    // then: none is present — the planner cannot fetch or upload anything
    const modules = readdirSync(join(COMPOSE_DIR, 'lib')).filter((name) => name.endsWith('.mjs'));
    expect(modules.length).toBeGreaterThan(0);
    const forbidden = [
      /fetch\s*\(/,
      /XMLHttpRequest/,
      /node:http/,
      /node:https/,
      /node:net/,
      /node:dns/,
      /axios/,
      /undici/,
      /\.upload\s*\(/
    ];
    const offenders: string[] = [];
    for (const name of modules) {
      const source = readFileSync(join(COMPOSE_DIR, 'lib', name), 'utf8');
      for (const pattern of forbidden) {
        if (pattern.test(source)) offenders.push(`${name}: ${String(pattern)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('when the planner skill is scanned, should add no plain-language finding', () => {
    // given: the planner's SKILL.md and the canonical judgment check
    // when: the check reads the text outside the shared hygiene block
    // then: it reports nothing — the new skill adds zero findings
    const text = readFileSync(join(COMPOSE_DIR, 'SKILL.md'), 'utf8');
    expect(findPlainLanguageFindings(stripHygieneBlock(text))).toEqual([]);
  });

  it('when the planning policy is read, should state one question per attempt and no plan before settled', () => {
    // given: the planner's SKILL.md
    // when: the single-question and projection rules are read
    // then: one question per attempt, no second question in it, and no plan before settled
    const text = readFileSync(join(COMPOSE_DIR, 'SKILL.md'), 'utf8');
    expect(text).toContain('一次计划尝试');
    expect(text).toContain('不再问第二个问题');
    expect(text).toContain('只有 `settled` 才投影候选');
  });
});

describe('(behavior) the run gate and the forbidden verdict', () => {
  it('when a plan is rejected or still draft, should run no lane', () => {
    // given: plans in the states that are not an accepted route
    // when: the run gate is asked
    // then: only confirmed and executing may run
    expect(mayRunLane({ status: 'draft' })).toBe(false);
    expect(mayRunLane({ status: 'cancelled' })).toBe(false);
    expect(mayRunLane({ status: 'stuck' })).toBe(false);
    expect(mayRunLane({ status: 'returned' })).toBe(false);
    expect(mayRunLane({ status: 'confirmed' })).toBe(true);
    expect(mayRunLane({ status: 'executing' })).toBe(true);
  });

  it('when a plan carries a lane verdict, should refuse to validate it', () => {
    // given: a valid plan with a verdict field added
    // when: it is validated
    // then: the verdict field is named as forbidden
    const plan = draftPlan(laneRows(), { laneVerdict: 'passed' });
    const codes = validateLanePlan(plan, laneRows()).errors.map(
      (error: { code: string }) => error.code
    );
    expect(codes).toContain('FORBIDDEN_FIELD');
  });
});

describe('(render) the plan object', () => {
  it('when a valid plan is rendered, should carry none of the verdict fields', () => {
    // given: a valid two-lane plan and its nodes
    // when: their own keys are read
    // then: no verdict field appears on the plan or any node
    const plan = draftPlan(laneRows());
    const surfaces = [plan, ...(plan.nodes as Array<Record<string, unknown>>)];
    for (const surface of surfaces) {
      for (const field of FORBIDDEN_FIELDS) {
        expect(Object.hasOwn(surface, field)).toBe(false);
      }
    }
  });

  it('when the three artifact paths are rendered, should all land under sc/', () => {
    // given: a session id and a request id
    // when: each planner path is rendered
    // then: all three are under .peaks/_runtime/<sessionId>/sc/
    for (const path of [
      intentProfilePath('session-1', 'rid-1'),
      planPath('session-1', 'rid-1'),
      candidateSetPath('session-1', 'rid-1')
    ]) {
      expect(path.startsWith('.peaks/_runtime/session-1/sc/')).toBe(true);
    }
  });
});

describe('(integration) the MVU 1 first-win path contract', () => {
  const firstWinReference = join(COMPOSE_DIR, 'references', 'first-win-path.md');

  it('when the planner skill is read, should cite the first-win path and its three endpoints', () => {
    // given: the shipped peaks-compose SKILL.md
    // when: its first-win section is read
    // then: it cites the local reference, names the three endpoints and the fallback
    const text = readFileSync(join(COMPOSE_DIR, 'SKILL.md'), 'utf8');
    expect(text).toContain('references/first-win-path.md');
    expect(text).toContain('首胜路径（首轮收口）');
    expect(text).toContain('完成一次小改动或问题处理');
    expect(text).toContain('门禁因证据不足停下并给出 2–4 个白话选项');
    expect(text).toContain('只读研究得到结论');
    expect(text).toContain('/peaks-compose');
  });

  it('when the first-win reference is read, should pin catch signals, endpoints, once-only and terms', () => {
    // given: the shipped first-win reference
    // when: its required markers are searched
    // then: every catch signal, endpoint, once-only rule and forbidden-term rule is present
    const text = readFileSync(firstWinReference, 'utf8');
    for (const marker of [
      '接住信号',
      '终点 A',
      '终点 B',
      '终点 C',
      'projectScan.created',
      'first-decision',
      '只出现一次',
      '不额外占一轮',
      '不阻塞接住与正常流程',
      '`slice`',
      '`rid`',
      '`bee`',
      '`handoff`',
      '门禁错误码',
      'optionLabelProblem',
      '2–4 个白话选项'
    ]) {
      expect(text, `first-win-path.md must contain ${marker}`).toContain(marker);
    }
  });

  it('when both READMEs are read, should state the three first-win outcomes and the fallback', () => {
    // given: README.md and README-en.md
    // when: their onboarding paragraphs are read
    // then: both name the three outcomes and the one-step fallback
    const zh = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
    const en = readFileSync(join(REPO_ROOT, 'README-en.md'), 'utf8');
    expect(zh).toContain('第一次走通会以三种结果之一结束');
    expect(zh).toContain('用上面的兜底再发一次');
    expect(en).toContain('The first successful path ends in one of three outcomes');
    expect(en).toContain('send the sentence again with the fallback above');
  });
});

describe('(a11y) the readiness result', () => {
  it('when the planner passes, should return an empty findings list a reader can trust', () => {
    // given: the planner's SKILL.md
    // when: the readiness lint runs
    // then: ok is true and the findings list is empty — nothing to explain away
    const result = lintSkillLoopEngineeringReadiness(
      readFileSync(join(COMPOSE_DIR, 'SKILL.md'), 'utf8')
    );
    expect(Array.isArray(result.findings)).toBe(true);
    expect(result.findings).toHaveLength(0);
  });
});
