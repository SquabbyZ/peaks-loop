// tests/unit/services/audit/enforcers/lint-prd-source-snapshot.test.ts
//
// PRD source-snapshot placement enforcer: scope, heading detection, 30-line
// lookahead window, lines-vs-body fallback and human-readable hit payloads.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — pure in-memory scan over a SkillFile value with no
// filesystem, subprocess, network or env boundary.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { lintPrdSourceSnapshot } from '../../../../../src/services/audit/enforcers/lint-prd-source-snapshot.js';
import type { SkillFile } from '../../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions(
  'tests/unit/services/audit/enforcers/lint-prd-source-snapshot.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory text scan over a SkillFile value; no fs, subprocess or env boundary'
    }
  ]
);

const CLEAN_BODY = [
  '## Document snapshot placement',
  'Place snapshots under `.peaks/_runtime/<session-id>/prd/source/`.',
  'Prohibited paths: the project root.'
].join('\n');

function makeSkill(body: string, overrides: Partial<SkillFile> = {}): SkillFile {
  return {
    name: overrides.name ?? 'peaks-prd',
    path: overrides.path ?? 'skills/peaks-prd/SKILL.md',
    body,
    lines: overrides.lines ?? body.split(/\r?\n/)
  };
}

describe('behavior — scope and guidance detection', () => {
  it('when the skill is not peaks-prd, should ignore complete guidance and return no hits', () => {
    // given: complete guidance under a non-peaks-prd skill name
    // when: the enforcer scans the skill
    // then: no hits are emitted because the contract is peaks-prd only
    expect(lintPrdSourceSnapshot(makeSkill(CLEAN_BODY, { name: 'peaks-rd' }))).toEqual([]);
    expect(lintPrdSourceSnapshot(makeSkill('', { name: 'peaks-qa' }))).toEqual([]);
  });

  it('when peaks-prd carries the heading, prohibited line and subdir, should pass cleanly', () => {
    // given: complete guidance inside the lookahead window
    // when: the enforcer scans peaks-prd
    // then: no hits are reported
    expect(lintPrdSourceSnapshot(makeSkill(CLEAN_BODY))).toEqual([]);
  });

  it('when guidance appears on the last lookahead line, should include line 30 and pass', () => {
    // given: heading at line 1, subdir at line 2 and prohibited-paths at line 30
    // when: the enforcer scans the skill
    // then: the boundary line is inside the window and no hit is emitted
    const lines = [
      '## Document snapshot placement',
      '`.peaks/_runtime/<session-id>/prd/source/`',
      ...Array.from({ length: 27 }, () => 'filler'),
      'Prohibited paths: the project root'
    ];
    expect(lintPrdSourceSnapshot(makeSkill('', { lines }))).toEqual([]);
  });

  it('when prohibited-paths sits at line 31, should report incomplete guidance', () => {
    // given: heading at line 1 and prohibited-paths one line beyond the window
    // when: the enforcer scans the skill
    // then: prohibited is reported missing while the in-window subdir is found
    const lines = [
      '## Document snapshot placement',
      '`.peaks/_runtime/<session-id>/prd/source/`',
      ...Array.from({ length: 28 }, () => 'filler'),
      'Prohibited paths: the project root'
    ];
    const hits = lintPrdSourceSnapshot(makeSkill('', { lines }));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(1);
    expect(hits[0]?.matchedText).toBe(
      'placement heading at line 1 but guidance incomplete (prohibited=false, subdir=true)'
    );
  });

  it('when the heading is missing, should report a hit at line 1', () => {
    // given: a body with prohibited-paths and subdir but no placement heading
    // when: the enforcer scans the skill
    // then: the hit points at line 1 with the missing-heading message
    const hits = lintPrdSourceSnapshot(
      makeSkill('Prohibited paths: root\n`.peaks/_runtime/<session-id>/prd/source/`\n')
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(1);
    expect(hits[0]?.matchedText).toBe('missing `## Document snapshot placement` heading');
  });

  it('when a heading is followed by another heading outside its window, should use the first heading', () => {
    // given: an incomplete first heading and a complete second heading beyond 30 lines
    // when: the enforcer scans the skill
    // then: scanning stops at the first heading and reports it as incomplete
    const lines = [
      '## Document snapshot placement',
      ...Array.from({ length: 30 }, () => 'filler'),
      '## Document snapshot placement',
      'Prohibited paths: the project root',
      '`.peaks/_runtime/<session-id>/prd/source/`'
    ];
    const hits = lintPrdSourceSnapshot(makeSkill('', { lines }));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(1);
    expect(hits[0]?.matchedText).toBe(
      'placement heading at line 1 but guidance incomplete (prohibited=false, subdir=false)'
    );
  });

  it('when lines is empty, should split the CRLF body and still find the guidance', () => {
    // given: an empty lines array and a CRLF body carrying complete guidance
    // when: the enforcer scans the skill
    // then: the body split locates every marker and returns no hits
    const body = CLEAN_BODY.replace(/\n/g, '\r\n');
    expect(lintPrdSourceSnapshot(makeSkill(body, { lines: [] }))).toEqual([]);
  });

  it('when lines is non-empty and disagrees with body, should trust the lines array', () => {
    // given: a body with complete guidance but lines without the heading
    // when: the enforcer scans the skill
    // then: lines win and the missing-heading hit is reported
    const hits = lintPrdSourceSnapshot(makeSkill(CLEAN_BODY, { lines: ['no heading here'] }));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(1);
    expect(hits[0]?.matchedText).toBe('missing `## Document snapshot placement` heading');
  });

  it('when lines contains undefined holes, should treat them as blank lines without throwing', () => {
    // given: sparse lines with undefined holes before and inside the guidance
    // when: the enforcer scans the skill
    // then: the holes are handled and the complete guidance passes
    const lines: string[] = [];
    lines[0] = undefined as unknown as string;
    lines[1] = '## Document snapshot placement';
    lines[3] = 'Prohibited paths: the project root';
    lines[4] = '`.peaks/_runtime/<session-id>/prd/source/`';
    expect(lintPrdSourceSnapshot(makeSkill('', { lines }))).toEqual([]);
  });

  it('when the heading uses different casing, should match case-insensitively', () => {
    // given: lowercase heading text with extra spacing after the hashes
    // when: the enforcer scans the skill
    // then: the heading is still recognized and complete guidance passes
    const body = [
      '##   document snapshot placement',
      'Prohibited paths: root',
      '`.peaks/_runtime/<session-id>/prd/source/`'
    ].join('\n');
    expect(lintPrdSourceSnapshot(makeSkill(body))).toEqual([]);
  });
});

describe('render — hit payload shape', () => {
  it('when prohibited-paths is missing, should render the exact incomplete hit payload', () => {
    // given: heading and source subdir without the prohibited-paths line
    // when: the enforcer scans the skill
    // then: the hit has the catalog id, blocking rule, file, line and detail
    const path = 'skills/peaks-prd/SKILL.md';
    const hits = lintPrdSourceSnapshot(
      makeSkill(
        [
          'intro',
          '## Document snapshot placement',
          'Snapshots go to `.peaks/_runtime/<session-id>/prd/source/`.'
        ].join('\n'),
        { path }
      )
    );
    expect(hits).toEqual([
      {
        catalogId: 'rl-prd-source-snapshot-placement-001',
        rule: 'PRD source-snapshot placement (BLOCKING): external-document snapshots must land in .peaks/_runtime/<sessionId>/prd/source/, never project root',
        file: path,
        line: 2,
        matchedText:
          'placement heading at line 2 but guidance incomplete (prohibited=false, subdir=true)'
      }
    ]);
  });

  it('when the source subdir reference is missing, should render prohibited=true and subdir=false', () => {
    // given: heading and prohibited-paths line without the source subdir
    // when: the enforcer scans the skill
    // then: the hit text names the missing subdir half
    const hits = lintPrdSourceSnapshot(
      makeSkill(['## Document snapshot placement', 'Prohibited paths: the project root'].join('\n'))
    );
    expect(hits[0]?.matchedText).toBe(
      'placement heading at line 1 but guidance incomplete (prohibited=true, subdir=false)'
    );
  });

  it('when both guidance markers are missing, should render both flags false', () => {
    // given: a placement heading with neither prohibited-paths nor source subdir
    // when: the enforcer scans the skill
    // then: the hit text reports both halves missing
    const hits = lintPrdSourceSnapshot(makeSkill('## Document snapshot placement\nnothing else'));
    expect(hits[0]?.matchedText).toBe(
      'placement heading at line 1 but guidance incomplete (prohibited=false, subdir=false)'
    );
  });
});

describe('a11y — human-readable guidance messages', () => {
  it('when the heading sits on a later line, should point the reader at that line', () => {
    // given: four leading lines before the placement heading
    // when: the enforcer scans the skill
    // then: the hit line matches the heading line so the reader can find it
    const hits = lintPrdSourceSnapshot(
      makeSkill(['# Title', '', 'intro', 'more intro', '## Document snapshot placement'].join('\n'))
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(5);
    expect(hits[0]?.matchedText).toContain('line 5');
    expect(hits[0]?.rule).toContain('BLOCKING');
  });

  it('when the skill file path is custom, should report that path in the hit', () => {
    // given: a skill value with a custom path and no heading
    // when: the enforcer scans the skill
    // then: the hit names the custom file so the reader knows where to fix it
    const hits = lintPrdSourceSnapshot(makeSkill('empty', { path: 'custom/SKILL.md' }));
    expect(hits[0]?.file).toBe('custom/SKILL.md');
    expect(hits[0]?.matchedText).toBe('missing `## Document snapshot placement` heading');
  });
});
