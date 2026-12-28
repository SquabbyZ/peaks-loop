// src/cli/commands/handoff-command-shared.ts
//
// Option types and small pure helpers shared by the `peaks handoff` registrar
// and its action runners.
import { readFileSync } from 'node:fs';
import type { HandoffSectionStatus, RoleId } from 'peaks-loop-mut';
import { fail, getErrorMessage } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';

export interface HandoffRootOptions {
  project?: string;
  sessionId?: string;
  json?: boolean;
}

export type HandoffInitOptions = HandoffRootOptions & { rid: string };

export type HandoffWriteOptions = HandoffRootOptions & {
  rid: string;
  section: string;
  owner: string;
  status?: string;
  body: string;
};

export type HandoffShowOptions = HandoffRootOptions & {
  rid: string;
  section?: string;
  summary?: boolean;
};

export type HandoffVerifyCliOptions = HandoffRootOptions & { rid: string; require?: string };

export type HandoffPromptOptions = HandoffRootOptions & {
  rid: string;
  role: string;
  errorFile?: string;
  extraFile?: string;
};

export interface FailureSpec {
  command: string;
  code: string;
  message: string;
  asJson: boolean;
  data?: unknown;
  nextActions?: string[];
}

export function projectRootOf(options: { project?: string }): string {
  return options.project !== undefined && options.project.length > 0
    ? options.project
    : process.cwd();
}

export function reportFailure(io: ProgramIO, spec: FailureSpec): void {
  printResult(
    io,
    fail(spec.command, spec.code, spec.message, spec.data ?? {}, spec.nextActions ?? []),
    spec.asJson
  );
  process.exitCode = 1;
}

export function reportException(
  io: ProgramIO,
  command: string,
  error: unknown,
  asJson: boolean
): void {
  reportFailure(io, {
    command,
    code: 'HANDOFF_FAILED',
    message: getErrorMessage(error),
    asJson,
    nextActions: ['Check the rid, section id, file paths and --body value, then retry.']
  });
}

export function readBody(raw: string): string {
  return raw.startsWith('@') ? readFileSync(raw.slice(1), 'utf8') : raw;
}

export function readOptionalFile(path: string | undefined): string | undefined {
  return path === undefined ? undefined : readFileSync(path, 'utf8');
}

export function readFeedbackLines(path: string | undefined): string[] | undefined {
  if (path === undefined) return undefined;
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.length > 0 ? lines : undefined;
}

export function normalizeStatus(raw: string | undefined): HandoffSectionStatus {
  const status = raw ?? 'draft';
  if (status !== 'draft' && status !== 'verified' && status !== 'failed') {
    throw new Error(`invalid --status "${status}" (expected draft|verified|failed)`);
  }
  return status;
}

export function normalizeRole(raw: string): RoleId {
  if (raw === 'rd' || raw === 'qa') return raw;
  throw new Error(`invalid --role "${raw}" (expected rd|qa)`);
}

export function parseRequired(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const ids = raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  return ids.length > 0 ? ids : undefined;
}

export function reportMissingHandoff(
  io: ProgramIO,
  options: HandoffRootOptions,
  command: string,
  rid: string
): void {
  reportFailure(io, {
    command,
    code: 'HANDOFF_NOT_FOUND',
    message: `no handoff for rid "${rid}"`,
    asJson: options.json === true,
    nextActions: [`Create it: peaks handoff init --rid ${rid}`]
  });
}
