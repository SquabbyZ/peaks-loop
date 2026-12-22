// tests/unit/services/audit/lint-rd-handoff-coverage.test.ts
//
// peaks-rd handoff + coverage-discipline enforcers: session binding
// resolution, artifact counting, soft-pass rules and coverage marker parsing.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  lintRdCoverageDiscipline,
  lintRdHandoffContract
} from '../../../../src/services/audit/enforcers/lint-rd-handoff-coverage.js';
import type { SkillFile } from '../../../../src/services/audit/enforcers/lint-style.js';

declareDimensions('tests/unit/services/audit/lint-rd-handoff-coverage.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION = '2099-02-02-session-enforce';
const roots: string[] = [];

function tempRoot(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-rd-handoff-branch-'));
  roots.push(root);
  for (const [relativePath, body] of Object.entries(files)) {
    const file = join(root, ...relativePath.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body, 'utf8');
  }
  return root;
}

function sessionFile(body: string): Record<string, string> {
  return { '.peaks/_runtime/session.json': body };
}

function artifactPath(name: string): string {
  return `.peaks/_runtime/${SESSION}/rd/requests/${name}`;
}

function skill(name: string, body = '', lines?: string[]): SkillFile {
  return {
    name,
    path: `skills/bee/${name}/SKILL.md`,
    body,
    lines: lines ?? body.split(/\r?\n/)
  };
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('behavior — handoff contract scope and bindings', () => {
  it('when the skill is not peaks-rd, should return no handoff hits', () => {
    // given: a bound project with no RD artifact and a peaks-qa skill value
    // when: the handoff enforcer runs
    // then: the rule is skipped for every non-peaks-rd skill
    const root = tempRoot(sessionFile(JSON.stringify({ sessionId: SESSION })));
    expect(lintRdHandoffContract(skill('peaks-qa'), root)).toEqual([]);
    expect(lintRdHandoffContract(skill('peaks-code'), root)).toEqual([]);
  });

  it('when session.json is missing, invalid JSON, non-object or empty, should soft-pass', () => {
    // given: projects with no binding, broken JSON, null, an array and empty object
    // when: the handoff enforcer runs against each
    // then: an unresolvable binding yields no hits
    const noFile = tempRoot({ 'README.md': 'nothing' });
    const invalid = tempRoot(sessionFile('{bad'));
    const nullJson = tempRoot(sessionFile('null'));
    const arrayJson = tempRoot(sessionFile('[]'));
    const scalarJson = tempRoot(sessionFile('42'));
    const empty = tempRoot(sessionFile('{}'));
    const emptyId = tempRoot(sessionFile(JSON.stringify({ sessionId: '' })));
    for (const root of [noFile, invalid, nullJson, arrayJson, scalarJson, empty, emptyId]) {
      expect(lintRdHandoffContract(skill('peaks-rd'), root)).toEqual([]);
    }
  });

  it('when sessionId is empty or non-string, should fall through to peakSessionId', () => {
    // given: bindings whose first key is empty/numeric but whose legacy key is valid
    // when: one non-empty artifact exists under the legacy session
    // then: the legacy key resolves and the handoff passes
    for (const value of ['', 123]) {
      const root = tempRoot({
        ...sessionFile(JSON.stringify({ sessionId: value, peakSessionId: SESSION })),
        [artifactPath('001.md')]: '# RD\n\ncontent\n'
      });
      expect(lintRdHandoffContract(skill('peaks-rd'), root)).toEqual([]);
    }
  });

  it('when the bound session id is not a single path segment, should soft-pass', () => {
    // given: a session.json value carrying a traversal segment
    // when: the handoff enforcer attempts to resolve the session directory
    // then: the unresolved directory is treated as a soft pass
    const root = tempRoot(sessionFile(JSON.stringify({ sessionId: '../escape' })));
    expect(lintRdHandoffContract(skill('peaks-rd'), root)).toEqual([]);
  });
});

describe('integration — artifact directory scanning', () => {
  it('when requests holds only empty or non-markdown files, should report the missing artifact', () => {
    // given: an empty markdown file and a non-markdown file under rd/requests
    // when: the enforcer counts non-empty markdown artifacts
    // then: zero artifacts are counted and a hit is emitted
    const root = tempRoot({
      ...sessionFile(JSON.stringify({ sessionId: SESSION })),
      [artifactPath('empty.md')]: '',
      [artifactPath('notes.txt')]: 'text'
    });
    const hits = lintRdHandoffContract(skill('peaks-rd'), root);
    expect(hits).toHaveLength(1);
  });

  it('when one non-empty markdown artifact exists among empty files, should pass', () => {
    // given: one empty markdown file and one populated markdown file
    // when: the enforcer counts non-empty markdown artifacts
    // then: the populated artifact is counted and no hit is emitted
    const root = tempRoot({
      ...sessionFile(JSON.stringify({ sessionId: SESSION })),
      [artifactPath('empty.md')]: '',
      [artifactPath('real.md')]: '# RD request\n'
    });
    expect(lintRdHandoffContract(skill('peaks-rd'), root)).toEqual([]);
  });

  it('when the requests path is a file instead of a directory, should count zero artifacts', () => {
    // given: the requests path occupied by a regular file
    // when: readdirSync fails on the non-directory
    // then: the scan treats it as zero artifacts and emits a hit
    const root = tempRoot({
      ...sessionFile(JSON.stringify({ sessionId: SESSION })),
      [`.peaks/_runtime/${SESSION}/rd/requests`]: 'not a directory'
    });
    expect(lintRdHandoffContract(skill('peaks-rd'), root)).toHaveLength(1);
  });
});

describe('render — hit payload shape', () => {
  it('when a bound session has no artifact, should render the catalog id, path and reason', () => {
    // given: a valid sessionDir binding with no rd/requests directory
    // when: the handoff enforcer runs
    // then: the hit carries the fixed catalog id and the binding reason
    const root = tempRoot(sessionFile(JSON.stringify({ sessionId: SESSION })));
    const hits = lintRdHandoffContract(skill('peaks-rd'), root);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      catalogId: 'rl-rd-handoff-contract-001',
      line: 1
    });
    expect(hits[0]?.file).toContain(SESSION);
    expect(hits[0]?.file).toContain(join('rd', 'requests'));
    expect(hits[0]?.matchedText).toContain('no non-empty .md artifact under');
    expect(hits[0]?.matchedText).toContain('bound via session.json:sessionId');
  });
});

describe('behavior — coverage discipline parser', () => {
  it('when the skill is not peaks-rd, should return no discipline hits', () => {
    // given: a skill with no coverage markers but a different name
    // when: the discipline enforcer runs
    // then: the rule is skipped
    expect(lintRdCoverageDiscipline(skill('peaks-qa', 'nothing here'))).toEqual([]);
  });

  it('when both coverage markers exist in lines, should pass', () => {
    // given: lines declaring the 100% target and the no-padding rule
    // when: the discipline enforcer runs
    // then: no hit is reported
    const lines = [
      'We set a 100% coverage target on testable files.',
      'Agents must not write coverage-padding tests.'
    ];
    expect(lintRdCoverageDiscipline(skill('peaks-rd', lines.join('\n'), lines))).toEqual([]);
  });

  it('when lines are empty, should fall back to splitting a CRLF body', () => {
    // given: an empty lines array and a CRLF body carrying only the target marker
    // when: the discipline enforcer falls back to the body
    // then: the no-padding rule is reported as missing
    const body =
      'We set a 100% coverage target on testable files.\r\n### Other section\r\nno rule here';
    const hits = lintRdCoverageDiscipline(skill('peaks-rd', body, []));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.matchedText).toBe(
      'missing markers: "must not write coverage-padding tests" rule'
    );
  });

  it('when only the target marker is missing, should name the target phrasing', () => {
    // given: lines containing only the no-padding rule
    // when: the discipline enforcer runs
    // then: the hit names the missing target phrasing only
    const lines = ['must not write coverage-padding tests'];
    const hits = lintRdCoverageDiscipline(skill('peaks-rd', '', lines));
    expect(hits).toEqual([
      {
        catalogId: 'rl-rd-coverage-discipline-001',
        rule: 'peaks-rd SKILL.md must declare the coverage discipline (100% target + no-padding rule)',
        file: 'skills/bee/peaks-rd/SKILL.md',
        line: 1,
        matchedText: 'missing markers: 100% coverage target (testable files) phrasing'
      }
    ]);
  });

  it('when no marker exists in lines and body differs, should trust non-empty lines', () => {
    // given: body markers present but non-empty lines containing neither marker
    // when: the discipline enforcer runs
    // then: both markers are reported missing and the body is ignored
    const body = '100% coverage target on testable files\nmust not write coverage-padding tests';
    const hits = lintRdCoverageDiscipline(skill('peaks-rd', body, ['prose only']));
    expect(hits[0]?.matchedText).toBe(
      'missing markers: 100% coverage target (testable files) phrasing, "must not write coverage-padding tests" rule'
    );
  });
});

describe('a11y — human-readable messages', () => {
  it('when coverage markers are missing, should report a message a reader can act on', () => {
    // given: a peaks-rd skill with no coverage guidance
    // when: the discipline enforcer runs
    // then: the hit rule explains the required coverage discipline
    const hits = lintRdCoverageDiscipline(skill('peaks-rd', 'no guidance'));
    expect(hits).toHaveLength(1);
    expect(hits[0]?.rule).toContain('100% target + no-padding rule');
    expect(hits[0]?.matchedText).toContain('missing markers:');
  });
});
