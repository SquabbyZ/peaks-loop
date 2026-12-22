// tests/unit/services/quality/quality-issue-draft-branches.test.ts
//
// Branch coverage for the defect-draft builder: redaction branches, read-only
// SQL acceptance, role-to-class mapping, chain stage detection, location
// formatting, hypothesis/suggestion optional fields, title truncation and the
// optional build/evidence/screenshot inputs.
//
// Dimensions covered:
//   - behavior:    every conditional branch in the draft construction helpers
//   - render:      sanitized text, title truncation and draft shape
//   - a11y:        refusal code/message for data URIs
//   - integration: omitted — draftIssue builds an in-memory object only

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  draftIssue,
  issueFingerprint,
  readOnlySql,
  sanitizeIssueText
} from '~/src/services/quality/quality-issue-draft.js';
import type {
  IssueDraftInput,
  IssueFinding,
  IssueRole
} from '~/src/services/quality/quality-issue-types.js';
import { QualityInputError } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-issue-draft-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'draftIssue is a pure in-memory builder' }]
);

const NOW = '2026-12-12T00:00:00.000Z';

function makeFinding(overrides: Partial<IssueFinding> = {}): IssueFinding {
  return {
    checkId: 'style',
    ruleId: 'hardcoded-color',
    severity: 'error',
    message: 'hardcoded #fff',
    ...overrides
  };
}

function makeInput(
  overrides: Partial<Omit<IssueDraftInput, 'finding'>> = {},
  finding: IssueFinding = makeFinding()
): IssueDraftInput {
  return {
    finding,
    role: 'developer',
    releaseId: 'rel-1',
    buildId: 'build-1',
    environment: 'staging',
    evidencePaths: ['evidence/report.json'],
    now: NOW,
    ...overrides
  };
}

function errorOf(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof QualityInputError) return error;
    throw error;
  }
  throw new Error('expected QualityInputError');
}

describe('(behavior) sanitizeIssueText and readOnlySql branches', () => {
  it('when a credential value also held an image marker, should keep both redaction markers', () => {
    // given: a Cookie header whose value contains a data URI
    // when: the text is sanitized
    // then: the image marker is omitted and the value is redacted
    expect(sanitizeIssueText('Cookie: see data:image/png;base64,AAAA')).toBe(
      'Cookie: [redacted] [image omitted]'
    );
    expect(sanitizeIssueText('token=data:image/png;base64,AAAA')).toBe(
      'token=[redacted] [image omitted]'
    );
  });

  it('when SQL is read-only and parameterized in either marker style, should accept it', () => {
    // given: SELECT/CTE statements with ? or $1 markers
    // when: readOnlySql checks each
    // then: only parameterized read-only statements return true
    expect(readOnlySql('  SELECT * FROM users WHERE id = ?')).toBe(true);
    expect(readOnlySql('WITH x AS (SELECT 1) SELECT * FROM x WHERE id = $1')).toBe(true);
  });

  it('when SQL has a semicolon, a write keyword or no parameter, should reject it', () => {
    // given: semicolon-bearing, write-keyword and unparameterized statements
    // when: readOnlySql checks each
    // then: all are rejected
    expect(readOnlySql('SELECT * FROM users WHERE id = ?;')).toBe(false);
    expect(readOnlySql('SELECT * FROM users WHERE id = ? DELETE FROM users')).toBe(false);
    expect(readOnlySql('SELECT * FROM users WHERE id = 1')).toBe(false);
    expect(readOnlySql('UPDATE users SET name = $1')).toBe(false);
    expect(readOnlySql('')).toBe(false);
  });

  it('when every role is drafted, should map each to its issue class', () => {
    // given: developer, designer, product, ops and tester roles
    // when: draftIssue runs for each role
    // then: each role keeps its class mapping
    const expected: Record<IssueRole, string> = {
      developer: 'code',
      designer: 'design',
      product: 'product',
      ops: 'ops',
      tester: 'tester'
    };
    for (const role of Object.keys(expected) as IssueRole[]) {
      const draft = draftIssue(makeInput({ role }));
      expect(draft.role).toBe(role);
      expect(draft.issueClass).toBe(expected[role]);
    }
  });

  it('when severity is warning, should copy it as medium without recomputing', () => {
    // given: a warning finding
    // when: the draft is built
    // then: severity is medium and the facts keep the original deterministic verdict
    const draft = draftIssue(
      makeInput({}, makeFinding({ severity: 'warning', message: 'weak assertion' }))
    );
    expect(draft.severity).toBe('medium');
    expect(draft.defectAnalysis.facts[0]).toContain('(warning)');
    expect(draft.defectAnalysis.facts[1]).toContain('is medium');
  });
});

describe('(behavior) chain stage detection and location branches', () => {
  it('when findings match API, service, database and cache signals, should locate each stage', () => {
    // given: findings with api-latency, contract, api field, routes, sql and cache signals
    // when: each is drafted
    // then: the located stages include exactly the matching chain layers
    const apiLatency = draftIssue(makeInput({}, makeFinding({ checkId: 'api-latency' })));
    expect(apiLatency.defectAnalysis.locatedAt).toContain('api');
    const contract = draftIssue(makeInput({}, makeFinding({ checkId: 'contract' })));
    expect(contract.defectAnalysis.locatedAt).toContain('api');
    const apiField = draftIssue(
      makeInput({}, makeFinding({ checkId: 'routes', api: 'GET /users' }))
    );
    expect(apiField.defectAnalysis.locatedAt).toEqual(expect.arrayContaining(['api', 'service']));
    const routes = draftIssue(makeInput({}, makeFinding({ checkId: 'routes' })));
    expect(routes.defectAnalysis.locatedAt).toContain('service');
    const testcases = draftIssue(makeInput({}, makeFinding({ checkId: 'testcases' })));
    expect(testcases.defectAnalysis.locatedAt).toContain('service');
    const db = draftIssue(
      makeInput({}, makeFinding({ checkId: 'other', message: 'the users table has no column' }))
    );
    expect(db.defectAnalysis.locatedAt).toContain('db');
    const cache = draftIssue(
      makeInput({}, makeFinding({ checkId: 'other', message: 'redis cache misses' }))
    );
    expect(cache.defectAnalysis.locatedAt).toContain('cache');
  });

  it('when a finding has no stage signal, should fall back to service', () => {
    // given: an unknown check with a neutral message
    // when: the draft is built
    // then: service is the only located stage
    const draft = draftIssue(makeInput({}, makeFinding({ checkId: 'other', message: 'neutral' })));
    expect(draft.defectAnalysis.locatedAt).toEqual(['service']);
  });

  it('when a frontend extension is on a non-style check, should still locate frontend', () => {
    // given: findings with tsx/css files, a design check and a plain ts file
    // when: each is drafted
    // then: frontend is located only for frontend files and design checks
    for (const sourceFile of ['src/app.tsx', 'src/App.CSS', 'src/p.vue', 'src/a.svelte']) {
      const draft = draftIssue(
        makeInput({}, makeFinding({ checkId: 'other', sourceFile, message: 'neutral' }))
      );
      expect(draft.defectAnalysis.locatedAt).toContain('frontend');
    }
    const design = draftIssue(
      makeInput({}, makeFinding({ checkId: 'design', message: 'neutral' }))
    );
    expect(design.defectAnalysis.locatedAt).toContain('frontend');
    for (const sourceFile of ['src/app.ts', null]) {
      const draft = draftIssue(
        makeInput({}, makeFinding({ checkId: 'other', sourceFile, message: 'neutral' }))
      );
      expect(draft.defectAnalysis.locatedAt).not.toContain('frontend');
    }
    const noSourceFile = draftIssue(
      makeInput({}, makeFinding({ checkId: 'other', message: 'neutral' }))
    );
    expect(noSourceFile.defectAnalysis.locatedAt).not.toContain('frontend');
  });

  it('when location fields are present in different orders, should render the right location text', () => {
    // given: api, route, file+line, file-only and unspecified findings
    // when: each is drafted
    // then: api wins over route, route over file, and line is optional
    const api = draftIssue(
      makeInput({}, makeFinding({ api: '/v1/users', route: '/users', sourceFile: 'src/a.tsx' }))
    );
    expect(api.defectAnalysis.whatHappened).toContain('at api /v1/users:');
    const route = draftIssue(makeInput({}, makeFinding({ route: '/users' })));
    expect(route.defectAnalysis.whatHappened).toContain('at route /users:');
    const fileLine = draftIssue(makeInput({}, makeFinding({ sourceFile: 'src/a.tsx', line: 12 })));
    expect(fileLine.defectAnalysis.whatHappened).toContain('at src/a.tsx:12:');
    const fileOnly = draftIssue(makeInput({}, makeFinding({ sourceFile: 'src/a.tsx' })));
    expect(fileOnly.defectAnalysis.whatHappened).toContain('at src/a.tsx:');
    const unspecified = draftIssue(makeInput({}, makeFinding({ message: 'no location' })));
    expect(unspecified.defectAnalysis.whatHappened).toContain('at an unspecified location:');
  });

  it('when source file, hit value or suggestion are present or absent, should shape hypotheses and fix scope', () => {
    // given: findings with both extras, only a hit value, and neither
    // when: each is drafted
    // then: hypotheses are added conditionally and the fix scope falls back only when missing
    const both = draftIssue(
      makeInput(
        {},
        makeFinding({ sourceFile: 'src/a.tsx', hitValue: '#fff', suggestion: 'Use tokens.' })
      )
    );
    expect(both.defectAnalysis.hypotheses).toHaveLength(4);
    expect(both.defectAnalysis.fixScope).toBe('Use tokens.');
    const hitOnly = draftIssue(makeInput({}, makeFinding({ hitValue: '#fff' })));
    expect(hitOnly.defectAnalysis.hypotheses).toHaveLength(3);
    expect(hitOnly.defectAnalysis.fixScope).toContain('Replace the violating value');
    const nullSuggestion = draftIssue(makeInput({}, makeFinding({ suggestion: null })));
    expect(nullSuggestion.defectAnalysis.fixScope).toContain('Replace the violating value');
  });

  it('when SQL suggestions are missing, null or unsafe, should keep none of them', () => {
    // given: findings with no SQL, a null SQL, a write SQL and a read-only SQL
    // when: each is drafted
    // then: only the read-only parameterized SQL is kept
    expect(draftIssue(makeInput()).defectAnalysis.sqlSuggestions).toEqual([]);
    const nullSql = makeFinding({ sqlSuggestion: null });
    expect(draftIssue(makeInput({}, nullSql)).defectAnalysis.sqlSuggestions).toEqual([]);
    const writeSql = makeFinding({ sqlSuggestion: 'DELETE FROM users WHERE id = ?' });
    expect(draftIssue(makeInput({}, writeSql)).defectAnalysis.sqlSuggestions).toEqual([]);
    const readSql = makeFinding({ sqlSuggestion: 'SELECT * FROM users WHERE id = $1' });
    expect(draftIssue(makeInput({}, readSql)).defectAnalysis.sqlSuggestions).toEqual([
      'SELECT * FROM users WHERE id = $1'
    ]);
  });
});

describe('(behavior) repro steps, evidence, screenshots and title branches', () => {
  it('when build id and evidence paths are absent, should render the fallback repro steps', () => {
    // given: an input with no build id and no evidence paths
    // when: the draft is built
    // then: repro names the unknown build, the report fallback and empty evidence fact
    const draft = draftIssue(makeInput({ buildId: null, evidencePaths: [], screenshots: [] }));
    expect(draft.reproSteps[0]).toContain('build (unknown).');
    expect(draft.reproSteps[1]).toBe('Read the check report for the recorded finding.');
    expect(draft.defectAnalysis.facts[2]).toBe('No evidence file was attached.');
    expect(draft.evidencePaths).toEqual([]);
    expect(draft.screenshots).toEqual([]);
  });

  it('when evidence paths and build id are present, should point at the first evidence file', () => {
    // given: an input with a build id and two evidence paths
    // when: the draft is built
    // then: repro uses the first path and the evidence count fact is plural
    const draft = draftIssue(makeInput({ evidencePaths: ['evidence/a.json', 'evidence/b.json'] }));
    expect(draft.reproSteps[0]).toContain('build build-1.');
    expect(draft.reproSteps[1]).toBe('Read the evidence at evidence/a.json.');
    expect(draft.defectAnalysis.facts[2]).toBe('2 evidence file(s) were attached.');
    expect(draft.evidencePaths).toEqual(['evidence/a.json', 'evidence/b.json']);
  });

  it('when screenshots are omitted, should default to an empty list', () => {
    // given: an input with no screenshots property
    // when: the draft is built
    // then: screenshots is an empty array
    const draft = draftIssue(makeInput());
    expect(draft.screenshots).toEqual([]);
  });

  it('when the title would exceed 90 chars, should truncate it with an ellipsis', () => {
    // given: a finding whose sanitized title is over 90 characters
    // when: the draft is built
    // then: the title is sliced to 90 characters plus one ellipsis
    const draft = draftIssue(makeInput({}, makeFinding({ message: 'x'.repeat(100) })));
    expect(draft.title).toHaveLength(91);
    expect(draft.title.endsWith('…')).toBe(true);
    const short = draftIssue(makeInput({}, makeFinding({ message: 'short' })));
    expect(short.title).toBe('[style] hardcoded-color: short');
  });

  it('when optional finding location fields are absent, should default them to null', () => {
    // given: a finding with no route, api, sourceFile or line
    // when: the draft is built
    // then: the location object carries nulls
    const draft = draftIssue(makeInput());
    expect(draft.location).toEqual({ route: null, api: null, file: null, line: null });
    expect(draft.createdAt).toBe(NOW);
    expect(draft.environment).toEqual({ buildId: 'build-1', environment: 'staging' });
  });

  it('when a finding has optional fields absent or null, should fingerprint identically', () => {
    // given: one finding omitting optional fields and one with explicit nulls
    // when: both fingerprints are computed
    // then: the nullish defaults produce the same stable fingerprint
    const absent = issueFingerprint(makeFinding(), 'rel-1');
    const explicitNulls = issueFingerprint(
      makeFinding({ route: null, api: null, sourceFile: null, line: null }),
      'rel-1'
    );
    expect(absent).toBe(explicitNulls);
    expect(issueFingerprint(makeFinding({ api: '/v1/x', line: 3 }), 'rel-1')).not.toBe(absent);
  });
});

describe('(render) and (a11y) draft text and data-URI refusal', () => {
  it('when evidence or screenshots use a case-insensitive data URI, should refuse with a code', () => {
    // given: uppercase DATA evidence and mixed-case screenshot values
    // when: draftIssue runs on each
    // then: both are refused with the data-URI code and readable message
    for (const uri of ['DATA:image/png;base64,AAAA', 'Data:text/html;base64,AAAA']) {
      const evidenceError = errorOf(() =>
        draftIssue(makeInput({ evidencePaths: [uri], screenshots: [] }))
      );
      expect(evidenceError.code).toBe('QUALITY_ISSUE_DATA_URI_REFUSED');
      expect(evidenceError.message).toBe(
        'evidence and screenshots must be file paths, not data URIs'
      );
      const screenshotError = errorOf(() =>
        draftIssue(makeInput({ evidencePaths: [], screenshots: [uri] }))
      );
      expect(screenshotError.code).toBe('QUALITY_ISSUE_DATA_URI_REFUSED');
    }
  });

  it('when the finding message holds secrets, should sanitize the draft actual and title', () => {
    // given: a finding message with a bearer token and password
    // when: the draft is built
    // then: the actual field and title omit the secret values
    const draft = draftIssue(
      makeInput({}, makeFinding({ message: 'failed Bearer abc.def password=hunter2' }))
    );
    expect(draft.actual).not.toContain('abc.def');
    expect(draft.actual).not.toContain('hunter2');
    expect(draft.title).not.toContain('hunter2');
    expect(draft.actual).toContain('[redacted]');
  });

  it('when the draft is built, should expose every documented schema key', () => {
    // given: a minimal finding
    // when: the draft is built
    // then: the top-level shape carries the schema version and all questions
    const draft = draftIssue(makeInput());
    expect(Object.keys(draft).sort()).toEqual([
      'actual',
      'createdAt',
      'defectAnalysis',
      'environment',
      'evidencePaths',
      'expected',
      'fingerprint',
      'impact',
      'issueClass',
      'location',
      'reproSteps',
      'role',
      'schemaVersion',
      'screenshots',
      'severity',
      'title'
    ]);
    expect(draft.schemaVersion).toBe('quality-issue-draft/1');
    expect(draft.defectAnalysis.prevention).toContain('hardcoded-color');
    expect(draft.defectAnalysis.closureConditions).toHaveLength(3);
  });
});
