// tests/unit/services/context/dispatch-role-filtering.test.ts
//
// F6: every dispatch carried 8–10 KB of static boilerplate, most of it unrelated
// to a document-only role (test scope, the worktree section, the fact-forcing
// gate for files it never edits). The composer now passes the role; the builder
// omits only the blocks that role never acts on and keeps every universal block.
// A caller that passes no role keeps the pre-F6 bytes (legacy callers).
//
// Dimensions covered:
//   - behavior:    filtered vs full roles, required-block preservation
//   - render:      the byte delta for the same task body
//   - a11y:        the universal headings every role must still receive
//   - integration: OMITTED (pure function, no fs / subprocess)

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildDispatchSystemPrompt,
  dispatchRoleBlockPolicy,
  UNIVERSAL_BLOCK_HEADINGS
} from '~/src/services/context/build-dispatch-system-prompt';

declareDimensions(
  'tests/unit/services/context/dispatch-role-filtering.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'pure function, no fs / subprocess boundary' }]
);

const TASK = 'TASK_BODY_SENTINEL';
const FILTERED_BLOCKS = [
  '## Test Tool Detection (mandatory)',
  '## Superpowers chain refusal',
  '## Read before you edit (Fact-Forcing Gate)'
] as const;

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');

function promptFor(role: string | undefined): string {
  return buildDispatchSystemPrompt({
    taskTitle: role ?? 'rd',
    taskBody: TASK,
    memoryBlock: { available: false },
    ...(role === undefined ? {} : { role })
  });
}

describe('Scenario: behavior — the policy names who is filtered', () => {
  it('when the role is a document-only role, should omit the three blocks', () => {
    // given: the policy for prd and txt
    // when: the policy is read
    // then: test scope, worktree and fact gate are all omitted
    for (const role of ['prd', 'txt'] as const) {
      expect(dispatchRoleBlockPolicy(role)).toEqual({
        testTool: false,
        worktreeL1: false,
        factForceGate: false
      });
    }
  });

  it('when the role runs code or tests, should keep every block', () => {
    // given: the policy for rd, qa and an unknown role
    // when: the policy is read
    // then: no block is removed from a role that acts on it
    for (const role of ['rd', 'qa', 'ui', 'sc', 'some-future-role'] as const) {
      expect(dispatchRoleBlockPolicy(role)).toEqual({
        testTool: true,
        worktreeL1: true,
        factForceGate: true
      });
    }
  });

  it('when no role is supplied, should keep the full boilerplate', () => {
    // given: the legacy caller shape (no role)
    // when: the policy is read
    // then: the full set is returned, so the bytes are unchanged
    expect(dispatchRoleBlockPolicy(undefined)).toEqual({
      testTool: true,
      worktreeL1: true,
      factForceGate: true
    });
  });
});

describe('Scenario: behavior — required blocks survive the filter', () => {
  it('when prd and txt are composed, should keep every universal heading and the task', () => {
    // given: the two filtered roles
    // when: their prompts are composed
    // then: lifecycle, report cap, context window and the task body are all present
    for (const role of ['prd', 'txt'] as const) {
      const out = promptFor(role);
      for (const heading of UNIVERSAL_BLOCK_HEADINGS) {
        expect(out, `${role} must keep ${heading}`).toContain(heading);
      }
      expect(out).toContain(TASK);
    }
  });

  it('when rd and qa are composed, should keep the three filtered blocks too', () => {
    // given: the two full roles
    // when: their prompts are composed
    // then: every block the filter can remove is still present
    for (const role of ['rd', 'qa'] as const) {
      const out = promptFor(role);
      for (const heading of FILTERED_BLOCKS) {
        expect(out, `${role} must keep ${heading}`).toContain(heading);
      }
      for (const heading of UNIVERSAL_BLOCK_HEADINGS) {
        expect(out, `${role} must keep ${heading}`).toContain(heading);
      }
    }
  });

  it('when prd and txt are composed, should contain none of the removed blocks', () => {
    // given: the two filtered roles
    // when: their prompts are composed
    // then: the unrelated headings are absent
    for (const role of ['prd', 'txt'] as const) {
      const out = promptFor(role);
      for (const heading of FILTERED_BLOCKS) {
        expect(out, `${role} must not carry ${heading}`).not.toContain(heading);
      }
    }
  });
});

describe('Scenario: render — the same task body is smaller for a filtered role', () => {
  it('when prd and rd receive the same task, should drop at least 2 KB of boilerplate', () => {
    // given: one task body dispatched to a filtered and a full role
    // when: the two envelopes are measured
    // then: prd is strictly smaller by a meaningful margin
    const prdBytes = bytes(promptFor('prd'));
    const rdBytes = bytes(promptFor('rd'));

    expect(prdBytes).toBeLessThan(rdBytes);
    expect(rdBytes - prdBytes).toBeGreaterThanOrEqual(2000);
  });

  it('when no role is supplied, should be byte-identical to the full-role prompt', () => {
    // given: the legacy no-role call and the explicit full role
    // when: both prompts are composed
    // then: the legacy bytes are the full boilerplate, unchanged
    expect(promptFor(undefined)).toBe(promptFor('rd'));
  });

  it('when two filtered roles are composed, should be byte-identical to each other', () => {
    // given: prd and txt are both document-only
    // when: both prompts are composed
    // then: they differ only in the task title, which does not reach the body
    expect(promptFor('prd')).toBe(promptFor('txt'));
  });
});
