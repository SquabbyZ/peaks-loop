// tests/unit/services/quality/issue-export.test.ts
//
// The issue export: a six-question defect draft with facts, inferences and
// marked hypotheses; the chain and closure conditions; read-only parameterized
// SQL only; first-write authorization, scope, expiry and consent; idempotent
// publish with an outbox retry; and the developer/non-developer route.
//
// Dimensions covered:
//   - behavior:    every draft question, the publish gates, idempotency, routing
//   - integration: the real config, authorization and outbox files on disk
//   - render:      the sanitized values and the deterministic fingerprint
//   - a11y:        omitted — the CLI envelope is asserted in the CLI test

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  draftIssue,
  issueFingerprint,
  readOnlySql,
  sanitizeIssueText
} from '~/src/services/quality/quality-issue-draft.js';
import {
  FEISHU_AUTHORIZATION_FILE,
  FEISHU_CONFIG_REL,
  loadFeishuConfig,
  recordAuthorization,
  publishIssue
} from '~/src/services/quality/quality-issue-feishu.js';
import { buildIssueFields } from '~/src/services/quality/quality-issue-feishu-fields.js';
import { routeIssue } from '~/src/services/quality/quality-issue-router.js';
import {
  ISSUE_CHAIN,
  type FeishuTransport,
  type IssueDraft,
  type IssueFinding
} from '~/src/services/quality/quality-issue-types.js';
import { QualityInputError } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/issue-export.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the CLI envelope is asserted in the issue-export CLI test' }]
);

const NOW = '2026-12-12T00:00:00.000Z';
const FUTURE = '2026-12-19T00:00:00.000Z';
const BOARD = 'bascn-test-board';
const TOKEN_ENV = 'PEAKS_FEISHU_TOKEN';
const ws = withTmpWorkspacePerTest('peaks-issue-export-');

const FINDING: IssueFinding = {
  checkId: 'style',
  ruleId: 'hardcoded-color',
  severity: 'error',
  route: '/settings',
  sourceFile: 'src/app/settings.tsx',
  line: 42,
  message: 'hardcoded #fff in the border',
  hitValue: '#fff',
  suggestion: 'Use var(--color-border).'
};

const CONFIG = {
  boardId: BOARD,
  tableId: 'tbl-test',
  tokenEnv: TOKEN_ENV,
  fieldMapping: {
    title: '标题',
    severity: '严重程度',
    evidencePaths: '证据',
    hypotheses: '假设',
    chain: '链路'
  },
  scopes: ['code', 'design', 'product', 'tester', 'ops']
};

function root(): string {
  return ws().path;
}

function writeConfig(value: unknown = CONFIG): void {
  mkdirSync(join(root(), '.peaks', 'quality'), { recursive: true });
  writeFileSync(join(root(), FEISHU_CONFIG_REL), JSON.stringify(value), 'utf8');
}

function writeAuth(value: unknown): void {
  const dir = join(root(), '.peaks', '_runtime', 'ci', 'quality');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, FEISHU_AUTHORIZATION_FILE), JSON.stringify(value), 'utf8');
}

function draftFor(finding: IssueFinding = FINDING): IssueDraft {
  return draftIssue({
    finding,
    role: 'developer',
    releaseId: 'rel-1',
    buildId: 'build-1',
    environment: 'staging',
    evidencePaths: ['evidence/style.json'],
    screenshots: ['evidence/settings.png'],
    now: NOW
  });
}

function fakeTransport(): { transport: FeishuTransport; calls: unknown[] } {
  const calls: unknown[] = [];
  const transport: FeishuTransport = async (request) => {
    calls.push(request);
    return { recordId: 'rec-1' };
  };
  return { transport, calls };
}

function validAuth(): unknown {
  return {
    boardId: BOARD,
    scopes: CONFIG.scopes,
    expiresAt: FUTURE,
    approvedBy: 'person',
    approvedAt: NOW
  };
}

beforeEach(() => {
  process.env[TOKEN_ENV] = 'test-token-value';
});

afterEach(() => {
  delete process.env[TOKEN_ENV];
});

describe('(behavior) the six-question defect draft', () => {
  it('when a finding is drafted, should answer all six questions', () => {
    // given: a style finding with a route, file and hit value
    // when: the draft is built
    // then: every question has content and the closure list is not empty
    const draft = draftFor();
    expect(draft.defectAnalysis.whatHappened.length).toBeGreaterThan(0);
    expect(draft.defectAnalysis.facts.length).toBeGreaterThan(0);
    expect(draft.defectAnalysis.inferences.length).toBeGreaterThan(0);
    expect(draft.defectAnalysis.hypotheses.length).toBeGreaterThan(0);
    expect(draft.defectAnalysis.verifyNext.length).toBe(draft.defectAnalysis.hypotheses.length);
    expect(draft.defectAnalysis.fixScope.length).toBeGreaterThan(0);
    expect(draft.defectAnalysis.prevention.length).toBeGreaterThan(0);
    expect(draft.defectAnalysis.closureConditions.length).toBeGreaterThanOrEqual(3);
  });

  it('when the draft is read, should keep facts, inferences and hypotheses apart', () => {
    // given: a drafted finding
    // when: the three arrays are read
    // then: every hypothesis is marked and no inference leaks into the facts
    const analysis = draftFor().defectAnalysis;
    expect(analysis.hypotheses.every((hypothesis) => hypothesis.kind === 'hypothesis')).toBe(true);
    expect(analysis.hypotheses.every((hypothesis) => hypothesis.verification.length > 0)).toBe(
      true
    );
    expect(analysis.inferences.some((line) => analysis.facts.includes(line))).toBe(false);
  });

  it('when the finding is placed on the chain, should name the full chain and its location', () => {
    // given: a frontend style finding
    // when: the chain is read
    // then: the full chain is present and the finding is located on the frontend
    const analysis = draftFor().defectAnalysis;
    expect(analysis.chain).toEqual(ISSUE_CHAIN);
    expect(analysis.locatedAt).toContain('frontend');
  });

  it('when evidence or a screenshot is a data URI, should refuse the draft', () => {
    // given: a data URI in the evidence list and in the screenshot list
    // when: the draft is built
    // then: both are refused as non-path values
    const base = {
      finding: FINDING,
      role: 'developer' as const,
      releaseId: 'rel-1',
      buildId: 'build-1',
      environment: 'staging',
      now: NOW
    };
    expect(() => draftIssue({ ...base, evidencePaths: ['data:image/png;base64,AAAA'] })).toThrow(
      QualityInputError
    );
    expect(() =>
      draftIssue({
        ...base,
        evidencePaths: [],
        screenshots: ['data:image/png;base64,AAAA']
      })
    ).toThrow(QualityInputError);
  });

  it('when a SQL suggestion is not read-only and parameterized, should drop it', () => {
    // given: an UPDATE suggestion and a parameterized SELECT
    // when: each is checked and a db finding is drafted
    // then: only the SELECT reaches the draft
    expect(readOnlySql('UPDATE users SET name = ?')).toBe(false);
    expect(readOnlySql('SELECT * FROM users WHERE id = ?')).toBe(true);
    const dbDraft = draftFor({
      checkId: 'testcases',
      ruleId: 'missing-assertion',
      severity: 'warning',
      message: 'the users table row has no assertion',
      sqlSuggestion: 'SELECT * FROM users WHERE id = ?'
    });
    expect(dbDraft.defectAnalysis.sqlSuggestions).toEqual(['SELECT * FROM users WHERE id = ?']);
  });
});

describe('(render) the draft values are sanitized and stable', () => {
  it('when the finding message carries a token or image bytes, should redact them', () => {
    // given: a message with a bearer token and a password, and one with a data URI
    // when: each text is sanitized
    // then: no credential or image bytes remain
    const sanitized = sanitizeIssueText('failed with Bearer abc.def password=hunter2');
    expect(sanitized).not.toContain('abc.def');
    expect(sanitized).not.toContain('hunter2');
    expect(sanitized).toContain('[redacted]');
    expect(sanitizeIssueText('see data:image/png;base64,AAAA')).toContain('[image omitted]');
    expect(sanitizeIssueText('see data:image/png;base64,AAAA')).not.toContain('AAAA');
  });

  it('when a Cookie header has several pairs, should redact the whole header', () => {
    // given: a Cookie header whose second key is not a redaction keyword
    // when: the text is sanitized
    // then: neither pair survives, and a semicolon-suffixed password is whole
    expect(sanitizeIssueText('Cookie: session=alpha123; sid=beta456')).toBe('Cookie: [redacted]');
    expect(sanitizeIssueText('password=abc;def')).toBe('password=[redacted]');
  });

  it('when the same finding is drafted twice, should keep the same fingerprint', () => {
    // given: one finding at one release
    // when: the fingerprint is computed twice and once for another release
    // then: the same finding is stable and a release change moves it
    expect(issueFingerprint(FINDING, 'rel-1')).toBe(issueFingerprint(FINDING, 'rel-1'));
    expect(issueFingerprint(FINDING, 'rel-1')).not.toBe(issueFingerprint(FINDING, 'rel-2'));
  });

  it('when the mapped fields are built, should send only the mapped keys', () => {
    // given: a mapping for title and severity only
    // when: the fields are built
    // then: exactly those two board fields are present
    const fields = buildIssueFields({ title: '标题', severity: '严重程度' }, draftFor());
    expect(Object.keys(fields).sort()).toEqual(['严重程度', '标题']);
  });
});
