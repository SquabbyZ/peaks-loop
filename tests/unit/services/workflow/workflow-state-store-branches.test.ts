// tests/unit/services/workflow/workflow-state-store-branches.test.ts
//
// Branch coverage for the skip-state store: the control-character predicate
// (C0/C1/DEL boundaries), invalid session ids resolving to a null path,
// malformed JSON and every shape rejection in the read validator, valid
// round-trips for all three caller kinds, and idempotent delete.
//
// Dimensions covered:
//   - behavior:    validation predicates and read/write/delete results
//   - integration: files under a temp project's `.peaks/_runtime/<sid>/workflow-state/`
//   - a11y:        the throwing write entry names the invalid session id
// Omitted:
//   - render: results are structured records/booleans, never formatted output

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  deleteSkipState,
  hasControlChars,
  readSkipState,
  writeSkipState,
  type WorkflowSkipState
} from '../../../../src/services/workflow/workflow-state-store.js';

declareDimensions(
  'tests/unit/services/workflow/workflow-state-store-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the store returns structured state or booleans and prints nothing' }]
);

const SESSION_ID = 'sid-state-branches';
const RID = 'rid-state';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-workflow-state-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function validState(overrides: Partial<WorkflowSkipState> = {}): WorkflowSkipState {
  return {
    rid: RID,
    skippedGates: ['QA'],
    skipReason: 'documentation-only change',
    skipAppliedAt: '2026-12-23T00:00:00.000Z',
    skipAppliedBy: 'tester',
    callerKind: 'human',
    ...overrides
  };
}

describe('Scenario: behavior — control characters and state shape validation', () => {
  it('when a string holds C0, DEL, or C1 controls, should report a control character', () => {
    // given: strings containing each control range including C1 boundaries
    // when: the predicate inspects each string
    // then: every control character is rejected
    const controls = ['\u0000', '\n', '\u001f', '\u007f', '\u0080', '\u0085', '\u009f'];
    for (const value of controls) {
      expect(hasControlChars(value), JSON.stringify(value)).toBe(true);
    }
  });

  it('when a string holds only ordinary text or C1-adjacent characters, should accept it', () => {
    // given: ordinary text, a space, and characters just outside the C1 range
    // when: the predicate inspects each string
    // then: none are flagged
    const safe = ['plain text', 'with space', '\u00a0', '\u00ff', 'emoji-✓'];
    for (const value of safe) {
      expect(hasControlChars(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('when a valid state is written and read back, should round-trip it', () => {
    // given: a valid state record
    // when: it is written and read back from the session state file
    // then: the persisted JSON matches the record shape and the file ends with a newline
    const state = validState({ skippedGates: ['QA', 'slice-check'] });
    const path = writeSkipState(root, SESSION_ID, state);
    const read = readSkipState(root, SESSION_ID, RID);
    expect(read).toEqual(state);
    expect(readFileSync(path, 'utf8').endsWith('\n')).toBe(true);
  });

  it('when the caller kind is llm or script, should accept both valid values', () => {
    // given: two valid states with the remaining caller kinds
    // when: each is written and read back
    // then: the caller kind survives validation
    for (const callerKind of ['llm', 'script'] as const) {
      const state = validState({ callerKind });
      writeSkipState(root, SESSION_ID, state);
      expect(readSkipState(root, SESSION_ID, RID)).toEqual(state);
    }
  });

  it('when the state file is unreadable or malformed JSON, should return null', () => {
    // given: a state path holding invalid JSON
    // when: the state is read
    // then: the parse failure is reported as no state
    const path = writeSkipState(root, SESSION_ID, validState());
    writeFileSync(path, '{not json', 'utf8');
    expect(readSkipState(root, SESSION_ID, RID)).toBeNull();
    rmSync(path);
    mkdirSync(path);
    expect(readSkipState(root, SESSION_ID, RID)).toBeNull();
  });

  it('when a stored record violates any field rule, should treat it as no state', () => {
    // given: one malformed record for each validator rejection branch
    // when: each malformed record is written and read back
    // then: the read refuses it instead of honouring a partial record
    const path = writeSkipState(root, SESSION_ID, validState());
    const malformed: unknown[] = [
      null,
      'string',
      42,
      [],
      {},
      { ...validState(), rid: 7 },
      { ...validState(), skippedGates: 'QA' },
      { ...validState(), skippedGates: [] },
      { ...validState(), skippedGates: [7] },
      { ...validState(), skippedGates: ['   '] },
      { ...validState(), skippedGates: [' QA'] },
      { ...validState(), skippedGates: ['QA\nX'] },
      { ...validState(), skipReason: 7 },
      { ...validState(), skipReason: '   ' },
      { ...validState(), skipReason: 'line\nbreak' },
      { ...validState(), skipAppliedAt: 7 },
      { ...validState(), skipAppliedAt: 'bad\rdate' },
      { ...validState(), skipAppliedBy: 7 },
      { ...validState(), skipAppliedBy: 'bad\nby' },
      { ...validState(), callerKind: 'robot' }
    ];
    for (const record of malformed) {
      writeFileSync(path, JSON.stringify(record), 'utf8');
      expect(readSkipState(root, SESSION_ID, RID), JSON.stringify(record)).toBeNull();
    }
  });
});

describe('Scenario: integration — paths, absent files, and deletion', () => {
  it('when the state file is absent, should read null and delete false', () => {
    // given: a valid session with no state file for the rid yet
    // when: read and delete run against the missing file
    // then: both report absence without creating anything
    expect(readSkipState(root, SESSION_ID, RID)).toBeNull();
    expect(deleteSkipState(root, SESSION_ID, RID)).toBe(false);
  });

  it('when a state exists, should delete it once and report false on the second delete', () => {
    // given: a written skip-state file
    // when: the state is deleted twice
    // then: the first removes it and the idempotent second reports false
    const path = writeSkipState(root, SESSION_ID, validState());
    const first = deleteSkipState(root, SESSION_ID, RID);
    const second = deleteSkipState(root, SESSION_ID, RID);
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(() => readFileSync(path, 'utf8')).toThrow();
  });

  it('when the session id is not a single segment, should read null and delete false', () => {
    // given: a session id containing a path separator
    // when: the total read and delete entries run
    // then: neither resolves a path and both report absence
    const badSession = '../escape';
    expect(readSkipState(root, badSession, RID)).toBeNull();
    expect(deleteSkipState(root, badSession, RID)).toBe(false);
  });
});

describe('Scenario: a11y — the throwing write entry names the bad session id', () => {
  it('when the write entry receives an invalid session id, should throw a named message', () => {
    // given: a state and a session id that is not one path segment
    // when: writing is attempted
    // then: the error names the value and the single-segment rule
    const state = validState();
    expect(() => writeSkipState(root, '../escape', state)).toThrow(
      /Invalid session id: \.\.\/escape \(must be a single path segment\)/
    );
  });
});
