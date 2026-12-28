// packages/peaks-loop-mut/tests/role-prompt.test.ts
//
// Role contracts and buildRolePrompt: the prompt slices only the handoff
// sections the role reads, embeds previous verify errors, and stays under the
// default 6000-byte budget.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type RoleId,
  buildRolePrompt,
  getRoleContract
} from '../src/services/agent/roles/index.js';
import {
  type HandoffDocument,
  createHandoff,
  readHandoff,
  writeHandoffSection
} from '../src/services/handoff/index.js';

const RID = 'r1';
const SID = 's1';
const NOW = '2026-01-01T00:00:00.000Z';
const MAX_PROMPT_BYTES = 6000;
const HUGE_GOAL_LENGTH = 10000;
const SMALL_MAX_BYTES = 1500;

let project = '';

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'role-prompt-'));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

function buildDoc(sections: Array<[string, string, string]>): HandoffDocument {
  createHandoff({ projectRoot: project, sessionId: SID, rid: RID, now: NOW });
  for (const [id, owner, body] of sections) {
    writeHandoffSection({
      projectRoot: project,
      sessionId: SID,
      rid: RID,
      id,
      owner,
      status: 'verified',
      body,
      now: NOW
    });
  }
  return readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;
}

describe('Scenario: behavior — role contracts', () => {
  it('when getRoleContract asks for rd, should return goal/plan reads and plan/changes writes', () => {
    // given: the rd role id
    // when: getRoleContract is called
    // then: reads, writes, steps and completion match the contract
    const contract = getRoleContract('rd');

    expect(contract.reads).toEqual(['goal', 'plan']);
    expect(contract.writes).toEqual(['plan', 'changes']);
    expect(contract.requires).toEqual(['goal']);
    expect(contract.steps.length).toBeGreaterThan(0);
    expect(contract.completion.length).toBeGreaterThan(0);
  });

  it('when getRoleContract asks for qa, should read goal/changes and write qa', () => {
    // given: the qa role id
    // when: getRoleContract is called
    // then: it reads goal + changes and writes only qa
    const contract = getRoleContract('qa');

    expect(contract.reads).toEqual(['goal', 'changes']);
    expect(contract.writes).toEqual(['qa']);
    expect(contract.requires).toEqual(['goal', 'changes']);
  });

  it('when an unknown role id is passed, should throw', () => {
    // given: a role id outside rd/qa
    // when: getRoleContract is called
    // then: it throws naming the unknown contract
    expect(() => getRoleContract('other' as RoleId)).toThrow('unknown role contract');
  });
});

describe('Scenario: behavior — buildRolePrompt', () => {
  it('when building an rd prompt with only goal, should include the goal slice and steps', () => {
    // given: a handoff with only the goal section
    // when: buildRolePrompt builds the rd prompt
    // then: the prompt carries title, steps, goal body and output contract, under 6000 bytes
    const handoff = buildDoc([['goal', 'prd', 'Ship the single handoff.']]);
    const result = buildRolePrompt({ role: 'rd', handoff });

    expect(result.sections).toEqual(['goal']);
    expect(result.prompt).toContain('# RD — implementation');
    expect(result.prompt).toContain('## Steps');
    expect(result.prompt).toContain('## goal');
    expect(result.prompt).toContain('Ship the single handoff.');
    expect(result.prompt).toContain(
      'peaks handoff write --rid r1 --session-id s1 --section <id> --owner rd'
    );
    expect(result.bytes).toBe(Buffer.byteLength(result.prompt, 'utf8'));
    expect(result.bytes).toBeLessThan(MAX_PROMPT_BYTES);
  });

  it('when plan is present, should slice goal and plan together', () => {
    // given: a handoff with goal and plan
    // when: buildRolePrompt builds the rd prompt
    // then: both sections are reported and present in the prompt
    const handoff = buildDoc([
      ['goal', 'prd', 'GOAL-CONTENT'],
      ['plan', 'rd', 'PLAN-CONTENT']
    ]);
    const result = buildRolePrompt({ role: 'rd', handoff });

    expect(result.sections).toEqual(['goal', 'plan']);
    expect(result.prompt).toContain('GOAL-CONTENT');
    expect(result.prompt).toContain('PLAN-CONTENT');
  });

  it('when previous verify errors are supplied, should embed them as feedback', () => {
    // given: a handoff and two verify error lines
    // when: buildRolePrompt builds the rd prompt with errorFeedback
    // then: the errors appear under the Previous verify errors heading
    const handoff = buildDoc([['goal', 'prd', 'GOAL']]);
    const result = buildRolePrompt({
      role: 'rd',
      handoff,
      errorFeedback: ['HANDOFF_STATUS_NOT_VERIFIED [changes]: status draft', 'tests failed']
    });

    expect(result.prompt).toContain('## Previous verify errors');
    expect(result.prompt).toContain('HANDOFF_STATUS_NOT_VERIFIED [changes]: status draft');
    expect(result.prompt).toContain('- tests failed');
  });

  it('when a qa prompt is built, should slice goal + changes and exclude plan', () => {
    // given: a handoff with goal, plan and changes
    // when: buildRolePrompt builds the qa prompt
    // then: sections are goal + changes, the plan body is absent, and owner is qa
    const handoff = buildDoc([
      ['goal', 'prd', 'GOAL-CONTENT'],
      ['plan', 'rd', 'PLAN-ONLY'],
      ['changes', 'rd', 'CHANGES-CONTENT']
    ]);
    const result = buildRolePrompt({ role: 'qa', handoff });

    expect(result.sections).toEqual(['goal', 'changes']);
    expect(result.prompt).toContain('CHANGES-CONTENT');
    expect(result.prompt).not.toContain('PLAN-ONLY');
    expect(result.prompt).toContain('--owner qa');
    expect(result.prompt).toContain('do not trust the RD report');
  });
});

describe('Scenario: behavior — buildRolePrompt budget and context', () => {
  it('when extraContext is provided, should append it to the prompt', () => {
    // given: a goal-only handoff and an extra context note
    // when: buildRolePrompt builds the rd prompt
    // then: the extra context appears under its own heading
    const handoff = buildDoc([['goal', 'prd', 'GOAL']]);
    const result = buildRolePrompt({
      role: 'rd',
      handoff,
      extraContext: 'touched files: a.ts, b.ts'
    });

    expect(result.prompt).toContain('## Extra context');
    expect(result.prompt).toContain('touched files: a.ts, b.ts');
  });

  it('when the goal is huge, should keep the prompt within maxBytes', () => {
    // given: a handoff whose goal body is 10000 characters
    // when: buildRolePrompt builds an rd prompt with a small maxBytes
    // then: the returned bytes never exceed the cap and the prompt reports truncation
    const handoff = buildDoc([['goal', 'prd', 'g'.repeat(HUGE_GOAL_LENGTH)]]);
    const result = buildRolePrompt({ role: 'rd', handoff, maxBytes: SMALL_MAX_BYTES });

    expect(result.bytes).toBeLessThanOrEqual(SMALL_MAX_BYTES);
    expect(result.prompt).toContain('[truncated]');
  });
});
