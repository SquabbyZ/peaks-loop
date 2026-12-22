// tests/unit/services/quality/quality-issue-feishu-config.test.ts
//
// Feishu config reading, first-write authorization recording/reading and the
// board/expiry/scope checks: each malformed input must be refused with a named
// reason and a valid authorization must survive a disk round-trip.
//
// Dimensions covered:
//   - behavior:    every validation and refusal branch
//   - integration: real config and authorization files under a temp workspace
//   - render:      the normalized config/authorization objects and file bytes
//   - a11y:        refusals state what a person must fix, never ask a question

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { qualityDir } from '../../../../src/services/quality/quality-evidence.js';
import {
  FEISHU_AUTHORIZATION_FILE,
  FEISHU_CONFIG_REL,
  authorizationProblem,
  loadFeishuConfig,
  readAuthorization,
  recordAuthorization
} from '../../../../src/services/quality/quality-issue-feishu-config.js';
import type {
  FeishuAuthorization,
  FeishuConfig,
  IssueClass
} from '../../../../src/services/quality/quality-issue-types.js';

declareDimensions('tests/unit/services/quality/quality-issue-feishu-config.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const NOW = '2026-12-12T00:00:00.000Z';
const FUTURE = '2026-12-19T00:00:00.000Z';

const VALID_CONFIG = {
  boardId: 'board-1',
  tableId: 'table-1',
  tokenEnv: 'PEAKS_FEISHU_TOKEN',
  fieldMapping: { title: '标题', severity: '严重程度' },
  scopes: ['code', 'design']
};

function configFile(root: string): string {
  return join(root, FEISHU_CONFIG_REL);
}

function authFile(root: string): string {
  return join(qualityDir(root), FEISHU_AUTHORIZATION_FILE);
}

function writeRaw(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

function writeJson(file: string, value: unknown): void {
  writeRaw(file, JSON.stringify(value));
}

describe('behavior — loadFeishuConfig validation', () => {
  const ws = withTmpWorkspacePerTest('peaks-feishu-config-');

  it('when the config file is missing, should name the missing path', () => {
    // given: a workspace with no feishu.json
    // when: loadFeishuConfig runs
    // then: the refusal names the repo-relative path
    expect(loadFeishuConfig(ws().path)).toEqual({
      ok: false,
      reason: `missing ${FEISHU_CONFIG_REL}`
    });
  });

  it('when the config file is malformed JSON, should report it unreadable', () => {
    // given: a feishu.json that does not parse
    // when: loadFeishuConfig reads it
    // then: the reason starts with the unreadable prefix and carries the parse error
    writeRaw(configFile(ws().path), '{not-json');
    const result = loadFeishuConfig(ws().path);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason.startsWith('Feishu config is unreadable: ')).toBe(true);
    }
  });

  it('when the config is not a JSON object, should refuse it', () => {
    // given: a null document and a string document
    // when: loadFeishuConfig reads each
    // then: both are refused as not objects
    writeRaw(configFile(ws().path), 'null');
    expect(loadFeishuConfig(ws().path)).toEqual({
      ok: false,
      reason: 'Feishu config is not a JSON object'
    });
    writeRaw(configFile(ws().path), '"text"');
    expect(loadFeishuConfig(ws().path)).toEqual({
      ok: false,
      reason: 'Feishu config is not a JSON object'
    });
  });

  it('when boardId or tableId is missing or non-string, should require both', () => {
    // given: configs with a missing tableId, empty boardId and numeric tableId
    // when: loadFeishuConfig validates each
    // then: each is refused for the required pair
    const variants = [
      { ...VALID_CONFIG, boardId: '' },
      { ...VALID_CONFIG, tableId: '' },
      { ...VALID_CONFIG, tableId: 42 },
      { ...VALID_CONFIG, boardId: 42 }
    ];
    for (const variant of variants) {
      writeJson(configFile(ws().path), variant);
      expect(loadFeishuConfig(ws().path)).toEqual({
        ok: false,
        reason: 'boardId and tableId are required'
      });
    }
  });

  it('when tokenEnv is not an env var NAME, should refuse it as a token value', () => {
    // given: empty, lowercase and hyphenated tokenEnv values
    // when: loadFeishuConfig validates each
    // then: every non-env-name value gets the same refusal
    for (const tokenEnv of ['', 'token', 'TOKEN-ENV', 'lowercase_1']) {
      writeJson(configFile(ws().path), { ...VALID_CONFIG, tokenEnv });
      expect(loadFeishuConfig(ws().path)).toEqual({
        ok: false,
        reason: 'tokenEnv must be an ENV VAR NAME, never a token value'
      });
    }
  });

  it('when fieldMapping is not a string map, should refuse each shape', () => {
    // given: missing, array, numeric entry and empty-string entry mappings
    // when: loadFeishuConfig validates each
    // then: each shape names the mapping problem
    const cases: Array<{ value: unknown; reason: string }> = [
      { value: undefined, reason: 'fieldMapping must be an object' },
      { value: { title: 7 }, reason: 'fieldMapping.title must be a field name' },
      { value: { title: '' }, reason: 'fieldMapping.title must be a field name' },
      { value: ['title'], reason: 'fieldMapping must be an object' }
    ];
    for (const entry of cases) {
      writeJson(configFile(ws().path), { ...VALID_CONFIG, fieldMapping: entry.value });
      expect(loadFeishuConfig(ws().path)).toEqual({ ok: false, reason: entry.reason });
    }
  });

  it('when scopes is missing, empty or holds an unknown class, should refuse it', () => {
    // given: missing, empty, mixed and non-string scope lists
    // when: loadFeishuConfig validates each
    // then: each fails the scope requirement
    const invalidScopes: unknown[] = [undefined, [], ['code', 'unknown'], ['code', 7], 'code'];
    for (const scopes of invalidScopes) {
      writeJson(configFile(ws().path), { ...VALID_CONFIG, scopes });
      expect(loadFeishuConfig(ws().path)).toEqual({
        ok: false,
        reason: 'scopes must name at least one issue class'
      });
    }
  });

  it('when the config is valid, should return the normalized config', () => {
    // given: a complete config with all five issue classes
    // when: loadFeishuConfig reads it
    // then: every field is carried through unchanged
    const scopes: IssueClass[] = ['code', 'design', 'product', 'tester', 'ops'];
    writeJson(configFile(ws().path), {
      ...VALID_CONFIG,
      fieldMapping: {},
      scopes
    });
    expect(loadFeishuConfig(ws().path)).toEqual({
      ok: true,
      config: {
        boardId: VALID_CONFIG.boardId,
        tableId: VALID_CONFIG.tableId,
        tokenEnv: VALID_CONFIG.tokenEnv,
        fieldMapping: {},
        scopes
      }
    });
  });
});

describe('behavior — authorization read, record and problem checks', () => {
  const ws = withTmpWorkspacePerTest('peaks-feishu-auth-');

  it('when no authorization file exists, should report it absent', () => {
    // given: a workspace with no authorization file
    // when: readAuthorization runs
    // then: the refusal says none is recorded
    expect(readAuthorization(ws().path)).toEqual({
      ok: false,
      reason: 'no first-write authorization recorded'
    });
  });

  it('when the authorization file is malformed or null, should refuse it', () => {
    // given: an unparseable file and then a null document
    // when: readAuthorization reads each
    // then: the first is unreadable and the second is not an object
    writeRaw(authFile(ws().path), '{oops');
    const malformed = readAuthorization(ws().path);
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.reason.startsWith('authorization is unreadable: ')).toBe(true);
    }
    writeRaw(authFile(ws().path), 'null');
    expect(readAuthorization(ws().path)).toEqual({
      ok: false,
      reason: 'authorization is not a JSON object'
    });
  });

  it('when authorization fields are incomplete, should refuse it', () => {
    // given: records missing scopes, boardId or expiresAt
    // when: readAuthorization reads each
    // then: each is refused as incomplete
    const base = {
      boardId: 'board-1',
      scopes: ['code'],
      expiresAt: FUTURE,
      approvedBy: 'alice',
      approvedAt: NOW
    };
    const variants = [
      { ...base, scopes: [] },
      { ...base, scopes: ['nope'] },
      { ...base, boardId: '' },
      { ...base, expiresAt: '' },
      { ...base, expiresAt: 5 }
    ];
    for (const variant of variants) {
      writeJson(authFile(ws().path), variant);
      expect(readAuthorization(ws().path)).toEqual({
        ok: false,
        reason: 'authorization is incomplete'
      });
    }
  });

  it('when authorization is valid without approver fields, should default them to empty', () => {
    // given: an authorization carrying only the required fields
    // when: readAuthorization reads it
    // then: approvedBy and approvedAt are empty strings
    writeJson(authFile(ws().path), {
      boardId: 'board-1',
      scopes: ['code'],
      expiresAt: FUTURE
    });
    expect(readAuthorization(ws().path)).toEqual({
      ok: true,
      authorization: {
        boardId: 'board-1',
        scopes: ['code'],
        expiresAt: FUTURE,
        approvedBy: '',
        approvedAt: ''
      }
    });
  });

  it('when recordAuthorization has invalid scopes or missing fields, should refuse it', () => {
    // given: record inputs with empty/invalid scopes, empty boardId and empty approvedBy
    // when: recordAuthorization validates each
    // then: each refusal names the missing field or scope rule
    const base = {
      projectRoot: ws().path,
      boardId: 'board-1',
      scopes: ['code'] as readonly IssueClass[],
      expiresAt: FUTURE,
      approvedBy: 'alice',
      now: NOW
    };
    expect(recordAuthorization({ ...base, scopes: [] })).toEqual({
      ok: false,
      reason: 'scopes must name at least one issue class'
    });
    expect(recordAuthorization({ ...base, scopes: ['unknown' as IssueClass] })).toEqual({
      ok: false,
      reason: 'scopes must name at least one issue class'
    });
    expect(recordAuthorization({ ...base, boardId: '' })).toEqual({
      ok: false,
      reason: 'boardId is required'
    });
    expect(recordAuthorization({ ...base, approvedBy: '' })).toEqual({
      ok: false,
      reason: 'approvedBy is required'
    });
  });

  it('when expiresAt is unparseable or not in the future, should refuse it', () => {
    // given: an invalid timestamp, a past timestamp and one equal to now
    // when: recordAuthorization validates each
    // then: each is refused as not a future ISO timestamp
    const base = {
      projectRoot: ws().path,
      boardId: 'board-1',
      scopes: ['code'] as readonly IssueClass[],
      approvedBy: 'alice',
      now: NOW
    };
    for (const expiresAt of ['not-a-date', '2026-12-01T00:00:00.000Z', NOW]) {
      expect(recordAuthorization({ ...base, expiresAt })).toEqual({
        ok: false,
        reason: 'expiresAt must be a future ISO timestamp'
      });
    }
  });

  it('when a valid authorization is recorded, should write it and read it back', () => {
    // given: a future expiry and a valid scope list
    // when: recordAuthorization writes it
    // then: the file carries the formatted authorization and readAuthorization agrees
    const recorded = recordAuthorization({
      projectRoot: ws().path,
      boardId: 'board-1',
      scopes: ['code', 'design'],
      expiresAt: FUTURE,
      approvedBy: 'alice',
      now: NOW
    });
    const authorization: FeishuAuthorization = {
      boardId: 'board-1',
      scopes: ['code', 'design'],
      expiresAt: FUTURE,
      approvedBy: 'alice',
      approvedAt: NOW
    };
    expect(recorded).toEqual({ ok: true, authorization });
    expect(readFileSync(authFile(ws().path), 'utf8')).toBe(
      `${JSON.stringify(authorization, null, 2)}\n`
    );
    expect(readAuthorization(ws().path)).toEqual({ ok: true, authorization });
  });

  it('when checking authorization problems, should return the first matching code', () => {
    // given: a config and authorization with a mismatched board, expiry, scope and valid case
    // when: authorizationProblem evaluates each
    // then: board mismatch wins, then expiry, then scope, then null
    const config: FeishuConfig = {
      boardId: 'board-1',
      tableId: 'table-1',
      tokenEnv: 'TOKEN',
      fieldMapping: {},
      scopes: ['code']
    };
    const authorization: FeishuAuthorization = {
      boardId: 'board-1',
      scopes: ['code'],
      expiresAt: FUTURE,
      approvedBy: 'alice',
      approvedAt: NOW
    };
    expect(
      authorizationProblem({
        config,
        authorization: { ...authorization, boardId: 'other', expiresAt: NOW },
        issueClass: 'design',
        now: NOW
      })
    ).toBe('FEISHU_BOARD_MISMATCH');
    expect(
      authorizationProblem({
        config,
        authorization: { ...authorization, expiresAt: NOW },
        issueClass: 'design',
        now: NOW
      })
    ).toBe('FEISHU_AUTHORIZATION_EXPIRED');
    expect(
      authorizationProblem({
        config,
        authorization,
        issueClass: 'design',
        now: NOW
      })
    ).toBe('FEISHU_OUT_OF_SCOPE');
    expect(
      authorizationProblem({
        config,
        authorization,
        issueClass: 'code',
        now: NOW
      })
    ).toBeNull();
  });
});

describe('render and a11y — refusals a person can act on', () => {
  const ws = withTmpWorkspacePerTest('peaks-feishu-note-');

  it('when tokenEnv is wrong, should explain what the field must hold without asking a question', () => {
    // given: a config whose tokenEnv is a literal-looking lowercase value
    // when: loadFeishuConfig refuses it
    // then: the reason names the env-var requirement plainly
    writeJson(configFile(ws().path), { ...VALID_CONFIG, tokenEnv: 'my_token_value' });
    const result = loadFeishuConfig(ws().path);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('ENV VAR NAME');
      expect(result.reason).toContain('never a token value');
      expect(result.reason).not.toContain('?');
    }
  });
});
