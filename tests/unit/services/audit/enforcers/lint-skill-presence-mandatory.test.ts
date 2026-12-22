// tests/unit/services/audit/enforcers/lint-skill-presence-mandatory.test.ts
//
// Behavior, render and a11y coverage for the skill-presence-mandatory
// enforcer: path and name scoping, heading/body/marker detection within the
// eight-line lookahead window, line fallbacks, malformed line arrays and the
// human-readable detail text of the emitted hit.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration (pure function over an in-memory SkillFile, no filesystem,
// process or environment edge).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { lintSkillPresenceMandatory } from '../../../../../src/services/audit/enforcers/lint-skill-presence-mandatory.js';
import type { SkillFile } from '../../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions(
  'tests/unit/services/audit/enforcers/lint-skill-presence-mandatory.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure function over an in-memory SkillFile with no filesystem, process or env edge'
    }
  ]
);

const CATALOG_ID = 'rl-skill-presence-mandatory-001';
const RULE =
  'Skill presence (MANDATORY first action) — peaks-* bee SKILL.md must declare the section';

function makeSkill(over: Partial<SkillFile> & { body?: string } = {}): SkillFile {
  const body = over.body ?? '';
  return {
    name: over.name ?? 'peaks-rd',
    path: over.path ?? 'skills/bee/peaks-rd/SKILL.md',
    body,
    lines: over.lines ?? body.split(/\r?\n/)
  };
}

function withLines(lines: readonly (string | undefined)[], body = ''): SkillFile {
  return {
    name: 'peaks-rd',
    path: 'skills/bee/peaks-rd/SKILL.md',
    body,
    lines: lines as readonly string[]
  };
}

describe('(behavior) scope and acceptance', () => {
  it('when the path is outside skills/bee or the name lacks peaks- prefix, should return no hits', () => {
    // given: a non-bee path, a bee path with a non-peaks name and a bee path with an empty name
    // when: lintSkillPresenceMandatory runs on bodies missing the required section
    // then: every out-of-scope skill is ignored
    const outsidePath = makeSkill({
      path: 'skills/peaks-rd/SKILL.md',
      name: 'peaks-rd',
      body: '# x'
    });
    const otherName = makeSkill({
      path: 'skills/bee/peaks-rd/SKILL.md',
      name: 'other-skill',
      body: '# x'
    });
    const emptyName = makeSkill({
      path: 'skills/bee/peaks-rd/SKILL.md',
      name: '',
      body: '# x'
    });

    expect(lintSkillPresenceMandatory(outsidePath)).toEqual([]);
    expect(lintSkillPresenceMandatory(otherName)).toEqual([]);
    expect(lintSkillPresenceMandatory(emptyName)).toEqual([]);
  });

  it('when the heading, immediately-runs body and MANDATORY marker are present, should return no hits', () => {
    // given: a complete section with lowercase heading and mixed-case body
    // when: lintSkillPresenceMandatory runs
    // then: the skill passes with an empty hit list
    const skill = makeSkill({
      body: [
        '# peaks-rd',
        '',
        '## skill presence (MANDATORY first action)',
        '',
        'Immediately run: `peaks ...`'
      ].join('\n')
    });

    expect(lintSkillPresenceMandatory(skill)).toEqual([]);
  });

  it('when the heading carries extra parenthetical text, should still accept the section', () => {
    // given: a heading with extra words before MANDATORY and before first action
    // when: lintSkillPresenceMandatory runs
    // then: the heading matches and the body phrase is found within the window
    const skill = makeSkill({
      body: [
        '# peaks-qa',
        '## Skill presence (see MANDATORY; first action)',
        'immediately run: peaks status'
      ].join('\n')
    });

    expect(lintSkillPresenceMandatory(skill)).toEqual([]);
  });

  it('when lines is empty, should fall back to splitting the CRLF body', () => {
    // given: a CRLF body with a complete section and an empty lines array
    // when: lintSkillPresenceMandatory runs
    // then: the body split finds the heading and body phrase and passes
    const skill = makeSkill({
      lines: [],
      body: [
        '# peaks-rd',
        '## Skill presence (MANDATORY first action)',
        'Immediately run: peaks status'
      ].join('\r\n')
    });

    expect(lintSkillPresenceMandatory(skill)).toEqual([]);
  });

  it('when the body appears seven lines after the heading, should include it in the lookahead window', () => {
    // given: a heading at line 1, six filler lines and the body on the eighth line
    // when: lintSkillPresenceMandatory runs
    // then: the body line is inside the eight-line window and the skill passes
    const lines = [
      '## Skill presence (MANDATORY first action)',
      'f1',
      'f2',
      'f3',
      'f4',
      'f5',
      'f6',
      'Immediately run: peaks status'
    ];
    const skill = withLines(lines, lines.join('\n'));

    expect(lintSkillPresenceMandatory(skill)).toEqual([]);
  });
});

describe('(behavior) missing and incomplete sections', () => {
  it('when no matching heading exists, should return one hit at line 1 with the missing-heading detail', () => {
    // given: a body with no Skill presence heading
    // when: lintSkillPresenceMandatory runs
    // then: the sole hit names the missing heading and defaults to line 1
    const skill = makeSkill({ body: '# peaks-rd\n\n## Overview\n' });

    expect(lintSkillPresenceMandatory(skill)).toEqual([
      {
        catalogId: CATALOG_ID,
        rule: RULE,
        file: 'skills/bee/peaks-rd/SKILL.md',
        line: 1,
        matchedText: 'missing `## Skill presence (MANDATORY first action)` heading'
      }
    ]);
  });

  it('when lines are empty and the fallback body has no heading, should report the missing heading', () => {
    // given: a CRLF body without the heading and an empty lines array
    // when: lintSkillPresenceMandatory runs
    // then: the fallback split still reports the missing heading at line 1
    const skill = makeSkill({ lines: [], body: 'plain first line\r\nsecond line' });

    expect(lintSkillPresenceMandatory(skill)).toHaveLength(1);
    expect(lintSkillPresenceMandatory(skill)[0]?.matchedText).toBe(
      'missing `## Skill presence (MANDATORY first action)` heading'
    );
  });

  it('when headings are near misses, should treat them as missing', () => {
    // given: headings missing MANDATORY, missing first action, at H3 and indented
    // when: lintSkillPresenceMandatory runs
    // then: none matches and the enforcer reports the missing heading
    const body = [
      '## Skill presence (MANDATORY)',
      '## Skill presence (first action)',
      '### Skill presence (MANDATORY first action)',
      'prefix ## Skill presence (MANDATORY first action)',
      'Immediately run: still not a heading'
    ].join('\n');
    const hits = lintSkillPresenceMandatory(makeSkill({ body }));

    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(1);
  });

  it('when the heading is present but no body phrase follows, should point at the heading line', () => {
    // given: a heading at line 2 with only unrelated prose beneath it
    // when: lintSkillPresenceMandatory runs
    // then: the hit points at line 2 and reports body=false, marker=true
    const body = ['# peaks-rd', '## Skill presence (MANDATORY first action)', 'some prose'].join(
      '\n'
    );
    const hits = lintSkillPresenceMandatory(makeSkill({ body }));

    expect(hits).toEqual([
      {
        catalogId: CATALOG_ID,
        rule: RULE,
        file: 'skills/bee/peaks-rd/SKILL.md',
        line: 2,
        matchedText:
          'heading present at line 2 but body/marker incomplete (body=false, marker=true)'
      }
    ]);
  });

  it('when the MANDATORY word has no word boundary, should report marker=false with body present', () => {
    // given: a heading embedding MANDATORY between underscores and an followed-by immediately-run line
    // when: lintSkillPresenceMandatory runs
    // then: the heading matches but the word-boundary marker check fails
    const body = [
      '# peaks-rd',
      '## Skill presence (foo_MANDATORY_first action)',
      'Immediately run: peaks status'
    ].join('\n');
    const hits = lintSkillPresenceMandatory(makeSkill({ body }));

    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(2);
    expect(hits[0]?.matchedText).toBe(
      'heading present at line 2 but body/marker incomplete (body=true, marker=false)'
    );
  });

  it('when both the body phrase and word-bounded marker are absent, should report both as false', () => {
    // given: the underscore-embedded heading with no immediately-run line
    // when: lintSkillPresenceMandatory runs
    // then: the hit reports body=false and marker=false
    const body = ['# peaks-rd', '## Skill presence (foo_MANDATORY_first action)', 'prose'].join(
      '\n'
    );
    const hits = lintSkillPresenceMandatory(makeSkill({ body }));

    expect(hits[0]?.matchedText).toBe(
      'heading present at line 2 but body/marker incomplete (body=false, marker=false)'
    );
  });

  it('when the body phrase is eight lines after the heading, should fall outside the lookahead window', () => {
    // given: a heading at line 1, seven filler lines and the body on the ninth line
    // when: lintSkillPresenceMandatory runs
    // then: the body is not seen and the hit reports body=false
    const lines = [
      '## Skill presence (MANDATORY first action)',
      'f1',
      'f2',
      'f3',
      'f4',
      'f5',
      'f6',
      'f7',
      'Immediately run: peaks status'
    ];
    const hits = lintSkillPresenceMandatory(withLines(lines, lines.join('\n')));

    expect(hits).toHaveLength(1);
    expect(hits[0]?.matchedText).toBe(
      'heading present at line 1 but body/marker incomplete (body=false, marker=true)'
    );
  });

  it('when the body phrase appears before the heading, should not count it', () => {
    // given: an immediately-run line above the Skill presence heading
    // when: lintSkillPresenceMandatory runs
    // then: the lookahead starts at the heading and reports body=false
    const body = ['Immediately run: too early', '## Skill presence (MANDATORY first action)'].join(
      '\n'
    );
    const hits = lintSkillPresenceMandatory(makeSkill({ body }));

    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(2);
    expect(hits[0]?.matchedText).toContain('body=false, marker=true');
  });

  it('when an incomplete heading precedes a complete one, should stop at the first heading', () => {
    // given: an incomplete heading at line 2 and a complete section starting later
    // when: lintSkillPresenceMandatory runs
    // then: only the first heading is judged and its hit is returned
    const lines = [
      '# peaks-rd',
      '## Skill presence (MANDATORY first action)',
      'prose',
      'f1',
      'f2',
      'f3',
      'f4',
      'f5',
      'f6',
      'f7',
      '## Skill presence (MANDATORY first action)',
      'Immediately run: peaks status'
    ];
    const hits = lintSkillPresenceMandatory(withLines(lines, lines.join('\n')));

    expect(hits).toHaveLength(1);
    expect(hits[0]?.line).toBe(2);
    expect(hits[0]?.matchedText).toContain('body=false, marker=true');
  });

  it('when the lines array contains undefined entries, should coerce them to empty strings', () => {
    // given: a sparse lines array with undefined before and inside the lookahead window
    // when: lintSkillPresenceMandatory runs
    // then: no throw occurs and the heading/body detection still succeeds
    const skill = withLines([
      undefined,
      '## Skill presence (MANDATORY first action)',
      undefined,
      'Immediately run: peaks status'
    ]);

    expect(lintSkillPresenceMandatory(skill)).toEqual([]);
  });
});

describe('(render) hit record shape', () => {
  it('when a hit is emitted, should expose the catalog id, rule, file path, line and matched text', () => {
    // given: a skill at a custom bee path with no heading
    // when: lintSkillPresenceMandatory runs
    // then: the returned hit has exactly the documented fields
    const skill = makeSkill({ path: 'skills/bee/peaks-prd/SKILL.md', body: '# peaks-prd' });
    const hit = lintSkillPresenceMandatory(skill)[0];

    expect(hit).toBeDefined();
    expect(Object.keys(hit ?? {}).sort()).toEqual([
      'catalogId',
      'file',
      'line',
      'matchedText',
      'rule'
    ]);
    expect(hit?.catalogId).toBe(CATALOG_ID);
    expect(hit?.file).toBe('skills/bee/peaks-prd/SKILL.md');
    expect(hit?.rule).toBe(RULE);
    expect(hit?.line).toBe(1);
  });
});

describe('(a11y) readable audit detail', () => {
  it('when the heading is missing or incomplete, should explain which part of the section is absent', () => {
    // given: one skill with no heading and one with an incomplete section
    // when: lintSkillPresenceMandatory runs on each
    // then: the detail text names the missing heading or the body/marker status
    const missing = lintSkillPresenceMandatory(makeSkill({ body: '# peaks-rd' }));
    const incomplete = lintSkillPresenceMandatory(
      makeSkill({ body: '# peaks-rd\n## Skill presence (MANDATORY first action)\nprose' })
    );

    expect(missing[0]?.matchedText).toContain('missing `## Skill presence');
    expect(incomplete[0]?.matchedText).toContain('heading present at line 2');
    expect(incomplete[0]?.matchedText).toContain('body=false, marker=true');
  });
});
