// packages/peaks-loop-mut/tests/handoff.test.ts
//
// The single-handoff store: create/read/write/verify/slice/summarize over one
// markdown file per request, with per-section owner/status/sha256.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type HandoffDocument,
  createHandoff,
  handoffPath,
  readHandoff,
  sha256Hex,
  sliceHandoff,
  summarizeHandoff,
  verifyHandoff,
  writeHandoffSection
} from '../src/services/handoff/index.js';

const RID = 'r1';
const SID = 's1';
const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-01-01T00:01:00.000Z';
const GOAL_BODY_LENGTH = 200;
const MAX_BYTES = 40;

let project = '';

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'handoff-'));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

function write(
  id: string,
  body: string,
  owner = 'rd',
  status: 'draft' | 'verified' | 'failed' = 'verified'
): HandoffDocument {
  return writeHandoffSection({
    projectRoot: project,
    sessionId: SID,
    rid: RID,
    id,
    owner,
    status,
    body,
    now: T2
  });
}

describe('Scenario: behavior — create, write and read', () => {
  it('when createHandoff runs twice, should be idempotent and keep the original header', () => {
    // given: an empty project and a fixed timestamp
    // when: createHandoff is called twice with different timestamps
    // then: the second call returns the existing document unchanged
    const first = createHandoff({ projectRoot: project, sessionId: SID, rid: RID, now: T1 });
    const second = createHandoff({ projectRoot: project, sessionId: SID, rid: RID, now: T2 });

    expect(first.sections).toEqual([]);
    expect(second.createdAt).toBe(T1);
    expect(second.updatedAt).toBe(T1);
    expect(handoffPath(project, SID, RID)).toContain(
      join('.peaks', '_runtime', SID, 'handoff', `${RID}.md`)
    );
  });

  it('when a section is written and read back, should round-trip body and sha256', () => {
    // given: a handoff and a multi-line body with its own markdown heading
    // when: the goal section is written and the file is read back
    // then: owner, status, body and exact sha256 survive the round trip
    createHandoff({ projectRoot: project, sessionId: SID, rid: RID, now: T1 });
    const body = 'Line one.\n\n## nested heading\nLine two.';
    write('goal', body, 'rd', 'verified');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID });

    expect(doc).not.toBeNull();
    expect(doc?.sections).toHaveLength(1);
    expect(doc?.sections[0]).toMatchObject({
      id: 'goal',
      owner: 'rd',
      status: 'verified',
      body,
      sha256: sha256Hex(body),
      updatedAt: T2
    });
    expect(doc?.updatedAt).toBe(T2);
  });

  it('when writeHandoffSection runs before init, should create the handoff file first', () => {
    // given: no handoff file exists yet
    // when: a section is written directly
    // then: the handoff is created and contains that one section
    const doc = write('qa', 'all green', 'qa');

    expect(doc.sections.map((section) => section.id)).toEqual(['qa']);
    expect(readHandoff({ projectRoot: project, sessionId: SID, rid: RID })?.sections).toHaveLength(
      1
    );
  });

  it('when the same section is written twice, should upsert it in place', () => {
    // given: a handoff with goal first and plan second
    // when: goal is written again
    // then: the section count stays two and goal keeps its original slot
    write('goal', 'v1');
    write('plan', 'the plan');
    write('goal', 'v2');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID });

    expect(doc?.sections.map((section) => section.id)).toEqual(['goal', 'plan']);
    expect(doc?.sections[0]?.body).toBe('v2');
  });

  it('when a path segment tries traversal, should reject it', () => {
    // given: a rid containing a path separator
    // when: handoffPath is called
    // then: it throws instead of escaping the runtime directory
    expect(() => handoffPath(project, SID, '../evil')).toThrow('invalid handoff rid');
  });
});

describe('Scenario: behavior — verifyHandoff', () => {
  it('when all required sections are verified and intact, should return ok', () => {
    // given: a verified goal section
    // when: verifyHandoff runs with goal required
    // then: the result is ok with no errors
    write('goal', 'ship it');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;

    expect(verifyHandoff(doc, { requiredSections: ['goal'], expectedRid: RID })).toEqual({
      ok: true,
      errors: []
    });
  });

  it('when a required section is absent, should report HANDOFF_SECTION_MISSING', () => {
    // given: an empty handoff with goal required
    // when: verifyHandoff runs
    // then: the missing-section error names goal
    const doc = createHandoff({ projectRoot: project, sessionId: SID, rid: RID, now: T1 });
    const result = verifyHandoff(doc, { requiredSections: ['goal'] });

    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatchObject({ code: 'HANDOFF_SECTION_MISSING', section: 'goal' });
  });

  it('when a required section body is whitespace only, should report HANDOFF_SECTION_EMPTY', () => {
    // given: a verified section whose body is blank
    // when: verifyHandoff runs
    // then: the empty-section error names plan
    write('plan', '   ');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;

    expect(verifyHandoff(doc, { requiredSections: ['plan'] }).errors[0]).toMatchObject({
      code: 'HANDOFF_SECTION_EMPTY',
      section: 'plan'
    });
  });

  it('when a section is only a draft, should report HANDOFF_STATUS_NOT_VERIFIED', () => {
    // given: a non-empty goal section with status draft
    // when: verifyHandoff runs
    // then: the status error carries expected verified and actual draft
    write('goal', 'work in progress', 'rd', 'draft');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;

    expect(verifyHandoff(doc).errors[0]).toMatchObject({
      code: 'HANDOFF_STATUS_NOT_VERIFIED',
      section: 'goal',
      expected: 'verified',
      actual: 'draft'
    });
  });
});

describe('Scenario: behavior — verifyHandoff mismatch errors', () => {
  it('when a body was edited after writing, should report HANDOFF_SHA_MISMATCH', () => {
    // given: a verified section whose body no longer matches its recorded sha256
    // when: verifyHandoff runs
    // then: the mismatch error shows the computed and recorded hashes
    write('goal', 'original');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;
    const tampered: HandoffDocument = {
      ...doc,
      sections: doc.sections.map((section) => ({ ...section, body: 'tampered' }))
    };

    const error = verifyHandoff(tampered).errors[0];
    expect(error).toMatchObject({
      code: 'HANDOFF_SHA_MISMATCH',
      section: 'goal',
      expected: sha256Hex('tampered'),
      actual: sha256Hex('original')
    });
  });

  it('when the handoff rid differs from the expected one, should report HANDOFF_RID_MISMATCH', () => {
    // given: a handoff created for r1
    // when: verifyHandoff expects rid r2
    // then: the rid-mismatch error carries expected r2 and actual r1
    write('goal', 'ok');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;

    expect(verifyHandoff(doc, { expectedRid: 'r2' }).errors).toContainEqual(
      expect.objectContaining({
        code: 'HANDOFF_RID_MISMATCH',
        expected: 'r2',
        actual: RID
      })
    );
  });
});

describe('Scenario: behavior — slice and summarize', () => {
  it('when slicing only goal, should include goal and exclude unrelated sections', () => {
    // given: a handoff with goal and qa sections
    // when: sliceHandoff asks for goal only
    // then: the goal body appears and the qa body does not
    write('goal', 'GOAL-BODY');
    write('qa', 'QA-SECRET', 'qa');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;
    const sliced = sliceHandoff(doc, ['goal']);

    expect(sliced).toContain('## goal');
    expect(sliced).toContain('GOAL-BODY');
    expect(sliced).not.toContain('QA-SECRET');
  });

  it('when the slice exceeds maxBytes, should truncate deterministically with a marker', () => {
    // given: a long goal body and a small byte cap
    // when: sliceHandoff runs with maxBytes 40
    // then: the output fits the cap and ends with the truncation marker
    write('goal', 'x'.repeat(GOAL_BODY_LENGTH));
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;
    const sliced = sliceHandoff(doc, ['goal'], MAX_BYTES);

    expect(Buffer.byteLength(sliced, 'utf8')).toBeLessThanOrEqual(MAX_BYTES);
    expect(sliced.endsWith('[truncated]')).toBe(true);
  });

  it('when summarized, should list the rid and each section owner and status', () => {
    // given: a handoff with one verified rd section
    // when: summarizeHandoff runs
    // then: the one-screen summary names the rid and the section row
    write('goal', 'ship it');
    const doc = readHandoff({ projectRoot: project, sessionId: SID, rid: RID }) as HandoffDocument;
    const summary = summarizeHandoff(doc);

    expect(summary).toContain(`handoff ${RID}`);
    expect(summary).toContain('- goal: owner=rd status=verified');
  });
});
