// tests/unit/services/audit/red-lines-service-findings-project.test.ts
//
// Behaviour coverage for the project-tree enforcer collectors: pre-RD scan
// findings, design-draft confirmation findings, prototype-fidelity stub
// markers (with walker filtering and limits), OpenSpec proposal findings,
// and session status-header findings — including every fail-soft path.
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   a11y — findings are data records consumed by the audit service.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  collectDesignDraftFindings,
  collectOpenSpecFindings,
  collectPreRdScanFindings,
  collectPrototypeFidelityFindings,
  collectStatusHeaderFindings
} from '../../../../src/services/audit/red-lines-service-findings-project.js';

declareDimensions(
  'tests/unit/services/audit/red-lines-service-findings-project.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'collectors return EnforcerFinding data records consumed by the audit service'
    }
  ]
);

const SESSION_ID = '2026-12-23-session-findings';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-findings-project-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, body: string): string {
  const absolute = join(root, rel);
  mkdirSync(join(absolute, '..'), { recursive: true });
  writeFileSync(absolute, body, 'utf8');
  return absolute;
}

describe('(behavior) collectPreRdScanFindings', () => {
  it('when the session json is missing, should return no findings', () => {
    // given: a root with no session json at all
    // when: pre-rd findings are collected from a missing path
    // then: nothing is reported
    const root = makeRoot();

    const findings = collectPreRdScanFindings(root, join(root, 'missing.json'));

    expect(findings).toEqual([]);
  });

  it('when the session json is malformed, should swallow the parse error', () => {
    // given: a session json file containing broken JSON
    // when: findings are collected
    // then: the parse error is absorbed and no findings appear
    const root = makeRoot();
    const sessionJson = writeFile(root, 'session.json', '{broken');

    const findings = collectPreRdScanFindings(root, sessionJson);

    expect(findings).toEqual([]);
  });

  it('when peakSessionId is absent, empty or non-string, should return no findings', () => {
    // given: three session json shapes without a usable session id
    // when: findings are collected for each
    // then: none produces a finding
    const bodies = ['{}', '{"peakSessionId":""}', '{"peakSessionId":42}'];

    for (const body of bodies) {
      const root = makeRoot();
      const sessionJson = writeFile(root, 'session.json', body);
      const findings = collectPreRdScanFindings(root, sessionJson);

      expect(findings).toEqual([]);
    }
  });

  it('when both pre-RD artifacts are missing, should emit both warnings', () => {
    // given: a session json naming a session with no pre-RD artifacts
    // when: findings are collected
    // then: both archetype and standards warnings are emitted
    const root = makeRoot();
    const sessionJson = writeFile(
      root,
      'session.json',
      JSON.stringify({ peakSessionId: SESSION_ID })
    );

    const findings = collectPreRdScanFindings(root, sessionJson);

    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      enforcerId: 'rl-pre-rd-scan-001',
      severity: 'warn',
      detail: 'project-scan.md not produced; rd work has no archetype context'
    });
    expect(findings[0]?.file.endsWith(join('rd', 'project-scan.md'))).toBe(true);
    expect(findings[1]).toMatchObject({
      enforcerId: 'rl-pre-rd-scan-002',
      severity: 'warn'
    });
    expect(findings[1]?.file.endsWith('standards-preflight.json')).toBe(true);
  });

  it('when pre-RD artifacts exist, should emit no findings', () => {
    // given: session json plus both expected report files on disk
    // when: findings are collected
    // then: both checks pass and nothing is reported
    const root = makeRoot();
    const sessionJson = writeFile(
      root,
      'session.json',
      JSON.stringify({ peakSessionId: SESSION_ID })
    );
    writeFile(root, join('.peaks', '_runtime', SESSION_ID, 'rd', 'project-scan.md'), '# scan');
    writeFile(root, join('.peaks', '_runtime', SESSION_ID, 'standards-preflight.json'), '{}');

    const findings = collectPreRdScanFindings(root, sessionJson);

    expect(findings).toEqual([]);
  });
});

describe('(behavior) collectDesignDraftFindings', () => {
  it('when .peaks is absent or not a directory, should return no findings', () => {
    // given: one root with no .peaks and one whose .peaks is a file
    // when: design-draft findings are collected
    // then: both fail soft to no findings
    const absent = makeRoot();
    const asFile = makeRoot();
    writeFile(asFile, '.peaks', 'not a directory');

    const first = collectDesignDraftFindings(absent);
    const second = collectDesignDraftFindings(asFile);

    expect(first).toEqual([]);
    expect(second).toEqual([]);
  });

  it('when a normal session draft is unconfirmed, should report one warning', () => {
    // given: special dirs plus one unconfirmed and one confirmed draft
    // when: findings are collected
    // then: only the unconfirmed normal session yields a warning
    const root = makeRoot();
    writeFile(root, '.peaks/_runtime/ui/design-draft.md', 'draft only');
    writeFile(root, '.peaks/_sub_agents/ui/design-draft.md', 'draft only');
    writeFile(root, '.peaks/.hidden/ui/design-draft.md', 'draft only');
    writeFile(root, '.peaks/no-draft/note.md', 'nothing');
    writeFile(root, '.peaks/session-a/ui/design-draft.md', 'draft only');
    writeFile(root, '.peaks/session-b/ui/design-draft.md', 'status: confirmed-by-user');

    const findings = collectDesignDraftFindings(root);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      enforcerId: 'rl-design-draft-confirm-002',
      severity: 'warn',
      detail: 'design-draft.md exists but is not confirmed (no "confirmed" marker)'
    });
    expect(findings[0]?.file.endsWith(join('session-a', 'ui', 'design-draft.md'))).toBe(true);
  });
});

describe('(behavior) collectPrototypeFidelityFindings', () => {
  it('when src is absent or is a file, should fail soft to no findings', () => {
    // given: one root without src and one whose src is a file
    // when: prototype findings are collected
    // then: both return an empty list
    const absent = makeRoot();
    const asFile = makeRoot();
    writeFile(asFile, 'src', 'not a directory');

    const first = collectPrototypeFidelityFindings(absent);
    const second = collectPrototypeFidelityFindings(asFile);

    expect(first).toEqual([]);
    expect(second).toEqual([]);
  });

  it('when source files contain stub markers, should walk nested dirs and skip ignored dirs and non-source files', () => {
    // given: nested source with TODO, ignored dirs with TODO and a markdown TODO
    // when: prototype findings are collected
    // then: only real source files produce findings, normalised to forward-slash paths
    const root = makeRoot();
    writeFile(root, 'src/a.ts', '// TODO: finish this');
    writeFile(root, 'src/nested/b.mjs', '/* FIXME: broken */');
    writeFile(root, 'src/node_modules/skip.ts', '// TODO: ignored');
    writeFile(root, 'src/dist/skip.js', '// TODO: ignored');
    writeFile(root, 'src/README.md', '// TODO: not source');

    const findings = collectPrototypeFidelityFindings(root);

    expect(findings).toHaveLength(2);
    expect(findings.map((finding) => finding.file).sort()).toEqual([
      'src/a.ts',
      'src/nested/b.mjs'
    ]);
    expect(findings[0]).toMatchObject({
      enforcerId: 'rl-prototype-fidelity-001',
      severity: 'warn'
    });
    expect(findings.some((finding) => finding.detail.includes('stub marker "\\bTODO\\b"'))).toBe(
      true
    );
    expect(findings.some((finding) => finding.detail.includes('stub marker "\\bFIXME\\b"'))).toBe(
      true
    );
  });

  it('when more than ten stub findings exist, should cap the emitted findings at ten', () => {
    // given: twelve source files each containing a TODO marker
    // when: findings are collected
    // then: the report is capped at the documented limit
    const root = makeRoot();
    for (let index = 0; index < 12; index++) {
      writeFile(root, `src/file-${index}.ts`, '// TODO: stub');
    }

    const findings = collectPrototypeFidelityFindings(root);

    expect(findings).toHaveLength(10);
  });
});

describe('(behavior) collectOpenSpecFindings', () => {
  it('when openspec is absent, should return no findings', () => {
    // given: a root with no openspec directory
    // when: openspec findings are collected
    // then: nothing is reported
    const root = makeRoot();

    const findings = collectOpenSpecFindings(root);

    expect(findings).toEqual([]);
  });

  it('when proposals miss headings or bullets, should report each matching hit', () => {
    // given: a loose file, a change without proposal, one missing both headings, one with empty AC
    // when: openspec findings are collected
    // then: every hit carries its catalog, rule, file and line detail
    const root = makeRoot();
    writeFile(root, 'openspec/changes/loose.md', 'not a dir');
    mkdirSync(join(root, 'openspec', 'changes', 'no-proposal'), { recursive: true });
    writeFile(root, 'openspec/changes/missing/proposal.md', '# Proposal\n\nNo headings.');
    writeFile(
      root,
      'openspec/changes/empty-ac/proposal.md',
      '# Proposal\n\n## Acceptance Criteria\n\n(empty)\n\n## Next\n'
    );

    const findings = collectOpenSpecFindings(root);

    const ids = findings.map((finding) => finding.enforcerId);
    expect(
      ids.filter((id) => id === 'rl-openspec-proposal-has-acceptance-bullets-001')
    ).toHaveLength(2);
    expect(ids.filter((id) => id === 'rl-openspec-proposal-has-spec-changes-001')).toHaveLength(2);
    expect(findings.every((finding) => finding.detail.startsWith('line 1:'))).toBe(true);
    expect(
      findings.some((finding) =>
        finding.detail.includes('(no `- ` bullet under ## Acceptance Criteria)')
      )
    ).toBe(true);
  });

  it('when a proposal has AC bullets and a spec reference, should emit no findings', () => {
    // given: a proposal satisfying both shape rules
    // when: findings are collected
    // then: the proposal is clean
    const root = makeRoot();
    writeFile(
      root,
      'openspec/changes/good/proposal.md',
      '# Proposal\n\n## Acceptance Criteria\n\n- ships\n\n## Spec reference (canonical)\n\nspec.md\n'
    );

    const findings = collectOpenSpecFindings(root);

    expect(findings).toEqual([]);
  });

  it('when reading a proposal throws, should absorb the error and return collected hits', () => {
    // given: a directory named proposal.md so the read throws on the first entry
    // when: findings are collected
    // then: the collector catches the read failure and returns empty
    const root = makeRoot();
    mkdirSync(join(root, 'openspec', 'changes', 'broken', 'proposal.md'), { recursive: true });

    const findings = collectOpenSpecFindings(root);

    expect(findings).toEqual([]);
  });
});

describe('(behavior) collectStatusHeaderFindings', () => {
  it('when the session json is missing, malformed or lacks a string id, should return no findings', () => {
    // given: a missing path, broken JSON and a non-string peakSessionId
    // when: status-header findings are collected for each case
    // then: all three fail soft to empty findings
    const root = makeRoot();
    const malformed = writeFile(root, 'malformed.json', '{broken');
    const nonString = writeFile(root, 'non-string.json', '{"peakSessionId":7}');

    const results = [
      collectStatusHeaderFindings(root, join(root, 'missing.json')),
      collectStatusHeaderFindings(root, malformed),
      collectStatusHeaderFindings(root, nonString)
    ];

    expect(results).toEqual([[], [], []]);
  });

  it('when the session log is missing, should return no findings', () => {
    // given: a session json naming a session with no session.log
    // when: status-header findings are collected
    // then: the soft check returns empty
    const root = makeRoot();
    const sessionJson = writeFile(
      root,
      'session.json',
      JSON.stringify({ peakSessionId: SESSION_ID })
    );

    const findings = collectStatusHeaderFindings(root, sessionJson);

    expect(findings).toEqual([]);
  });

  it('when the session log has no status header, should report one warning', () => {
    // given: a session log without the Peaks-Loop header
    // when: findings are collected
    // then: the missing-header warning names the session log
    const root = makeRoot();
    const sessionJson = writeFile(
      root,
      'session.json',
      JSON.stringify({ peakSessionId: SESSION_ID })
    );
    writeFile(root, join('.peaks', '_runtime', SESSION_ID, 'session.log'), 'plain log text');

    const findings = collectStatusHeaderFindings(root, sessionJson);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      enforcerId: 'rl-output-style-status-header-001',
      rule: 'Peaks-Loop status header on every response',
      severity: 'warn'
    });
    expect(findings[0]?.file.endsWith('session.log')).toBe(true);
  });

  it('when the session log carries a valid status header, should emit no findings', () => {
    // given: a session log with a minimal valid three-segment header
    // when: findings are collected
    // then: the header satisfies the check
    const root = makeRoot();
    const sessionJson = writeFile(
      root,
      'session.json',
      JSON.stringify({ peakSessionId: SESSION_ID })
    );
    writeFile(
      root,
      join('.peaks', '_runtime', SESSION_ID, 'session.log'),
      'Peaks-Loop Skill: peaks-code | Peaks-Loop Gate: gate-1 | Next: run tests'
    );

    const findings = collectStatusHeaderFindings(root, sessionJson);

    expect(findings).toEqual([]);
  });

  it('when the session id is unsafe, should return no findings from the header lint', () => {
    // given: a session json naming a traversal session id
    // when: findings are collected
    // then: the linter refuses the unsafe id softly
    const root = makeRoot();
    const sessionJson = writeFile(
      root,
      'session.json',
      JSON.stringify({ peakSessionId: '../escape' })
    );

    const findings = collectStatusHeaderFindings(root, sessionJson);

    expect(findings).toEqual([]);
  });
});

describe('(render) finding record shape', () => {
  it('when a pre-RD finding renders, should expose enforcerId, rule, severity, file and detail', () => {
    // given: a session whose pre-RD artifacts are missing
    // when: findings are collected
    // then: the record carries exactly the documented fields
    const root = makeRoot();
    const sessionJson = writeFile(
      root,
      'session.json',
      JSON.stringify({ peakSessionId: SESSION_ID })
    );

    const finding = collectPreRdScanFindings(root, sessionJson)[0];

    expect(Object.keys(finding ?? {}).sort()).toEqual([
      'detail',
      'enforcerId',
      'file',
      'rule',
      'severity'
    ]);
  });
});
