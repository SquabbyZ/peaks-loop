/**
 * Feishu config and first-write authorization for the issue export.
 *
 * The token is an environment-variable NAME; a value in its place is refused.
 * The authorization records the designated board, the issue classes it covers
 * and an expiry, so a later write can be checked without asking again.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { qualityDir, writeQualityFile } from './quality-evidence.js';
import type { FeishuAuthorization, FeishuConfig, IssueClass } from './quality-issue-types.js';

export const FEISHU_CONFIG_REL = '.peaks/quality/feishu.json';
export const FEISHU_AUTHORIZATION_FILE = 'feishu-authorization.json';

const TOKEN_ENV_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const ISSUE_CLASSES: readonly IssueClass[] = ['code', 'design', 'product', 'tester', 'ops'];

export type ConfigResult =
  | { readonly ok: true; readonly config: FeishuConfig }
  | { readonly ok: false; readonly reason: string };

export type AuthorizationResult =
  | { readonly ok: true; readonly authorization: FeishuAuthorization }
  | { readonly ok: false; readonly reason: string };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function scopesOf(value: unknown): IssueClass[] | null {
  if (!Array.isArray(value)) return null;
  const scopes = value.filter(
    (entry): entry is IssueClass =>
      typeof entry === 'string' && ISSUE_CLASSES.includes(entry as IssueClass)
  );
  return scopes.length === value.length && scopes.length > 0 ? scopes : null;
}

function textOf(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  return typeof value === 'string' ? value : '';
}

type JsonRead =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly reason: string };

function readJson(file: string, label: string): JsonRead {
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    return { ok: false, reason: `${label} is unreadable: ${reasonOf(error)}` };
  }
}

type MappingResult =
  | { readonly ok: true; readonly fieldMapping: Record<string, string> }
  | { readonly ok: false; readonly reason: string };

function parseFieldMapping(value: unknown): MappingResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, reason: 'fieldMapping must be an object' };
  }
  const fieldMapping: Record<string, string> = {};
  for (const [key, fieldName] of Object.entries(value)) {
    if (typeof fieldName !== 'string' || fieldName.length === 0) {
      return { ok: false, reason: `fieldMapping.${key} must be a field name` };
    }
    fieldMapping[key] = fieldName;
  }
  return { ok: true, fieldMapping };
}

export function loadFeishuConfig(projectRoot: string): ConfigResult {
  const file = join(projectRoot, FEISHU_CONFIG_REL);
  if (!existsSync(file)) return { ok: false, reason: `missing ${FEISHU_CONFIG_REL}` };
  const read = readJson(file, 'Feishu config');
  if (!read.ok) return { ok: false, reason: read.reason };
  if (typeof read.value !== 'object' || read.value === null) {
    return { ok: false, reason: 'Feishu config is not a JSON object' };
  }
  const raw = read.value as Record<string, unknown>;
  const boardId = textOf(raw, 'boardId');
  const tableId = textOf(raw, 'tableId');
  const tokenEnv = textOf(raw, 'tokenEnv');
  if (boardId.length === 0 || tableId.length === 0) {
    return { ok: false, reason: 'boardId and tableId are required' };
  }
  if (!TOKEN_ENV_PATTERN.test(tokenEnv)) {
    return { ok: false, reason: 'tokenEnv must be an ENV VAR NAME, never a token value' };
  }
  const mapping = parseFieldMapping(raw['fieldMapping']);
  if (!mapping.ok) return { ok: false, reason: mapping.reason };
  const scopes = scopesOf(raw['scopes']);
  if (scopes === null) return { ok: false, reason: 'scopes must name at least one issue class' };
  return {
    ok: true,
    config: { boardId, tableId, tokenEnv, fieldMapping: mapping.fieldMapping, scopes }
  };
}

export function readAuthorization(projectRoot: string): AuthorizationResult {
  const file = join(qualityDir(projectRoot), FEISHU_AUTHORIZATION_FILE);
  if (!existsSync(file)) return { ok: false, reason: 'no first-write authorization recorded' };
  const read = readJson(file, 'authorization');
  if (!read.ok) return { ok: false, reason: read.reason };
  if (typeof read.value !== 'object' || read.value === null) {
    return { ok: false, reason: 'authorization is not a JSON object' };
  }
  const raw = read.value as Record<string, unknown>;
  const scopes = scopesOf(raw['scopes']);
  const boardId = textOf(raw, 'boardId');
  const expiresAt = textOf(raw, 'expiresAt');
  if (scopes === null || boardId.length === 0 || expiresAt.length === 0) {
    return { ok: false, reason: 'authorization is incomplete' };
  }
  return {
    ok: true,
    authorization: {
      boardId,
      scopes,
      expiresAt,
      approvedBy: textOf(raw, 'approvedBy'),
      approvedAt: textOf(raw, 'approvedAt')
    }
  };
}

export function recordAuthorization(input: {
  readonly projectRoot: string;
  readonly boardId: string;
  readonly scopes: readonly IssueClass[];
  readonly expiresAt: string;
  readonly approvedBy: string;
  readonly now: string;
}): AuthorizationResult {
  const scopes = scopesOf([...input.scopes]);
  if (scopes === null) return { ok: false, reason: 'scopes must name at least one issue class' };
  if (input.boardId.length === 0) return { ok: false, reason: 'boardId is required' };
  if (input.approvedBy.length === 0) return { ok: false, reason: 'approvedBy is required' };
  const expiry = Date.parse(input.expiresAt);
  if (Number.isNaN(expiry) || expiry <= Date.parse(input.now)) {
    return { ok: false, reason: 'expiresAt must be a future ISO timestamp' };
  }
  const authorization: FeishuAuthorization = {
    boardId: input.boardId,
    scopes,
    expiresAt: input.expiresAt,
    approvedBy: input.approvedBy,
    approvedAt: input.now
  };
  writeQualityFile(
    input.projectRoot,
    FEISHU_AUTHORIZATION_FILE,
    `${JSON.stringify(authorization, null, 2)}\n`
  );
  return { ok: true, authorization };
}

export function authorizationProblem(input: {
  readonly config: FeishuConfig;
  readonly authorization: FeishuAuthorization;
  readonly issueClass: IssueClass;
  readonly now: string;
}): string | null {
  if (input.authorization.boardId !== input.config.boardId) return 'FEISHU_BOARD_MISMATCH';
  if (Date.parse(input.authorization.expiresAt) <= Date.parse(input.now)) {
    return 'FEISHU_AUTHORIZATION_EXPIRED';
  }
  if (!input.authorization.scopes.includes(input.issueClass)) return 'FEISHU_OUT_OF_SCOPE';
  return null;
}
