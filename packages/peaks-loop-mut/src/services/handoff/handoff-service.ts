/**
 * File-backed single-handoff store: create, read, upsert a section, verify,
 * slice and summarize. One markdown file per request at
 * `.peaks/_runtime/<sessionId>/handoff/<rid>.md`.
 *
 * `writeHandoffSection` creates the handoff first when it does not exist yet,
 * so a role can write its section in one command without a separate init step.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { parseHandoff, renderHandoff, sha256Hex, truncateUtf8 } from './codec.js';
import type {
  HandoffDocument,
  HandoffSection,
  HandoffSectionStatus,
  HandoffVerifyError
} from './types.js';

/** Default byte cap for `sliceHandoff` when the caller does not pass one. */
export const DEFAULT_SLICE_MAX_BYTES = 8000;

const STATUSES: readonly HandoffSectionStatus[] = ['draft', 'verified', 'failed'];
const TRUNCATION_MARKER = '\n[truncated]';

/** Identity of one handoff file. */
export interface HandoffStoreInput {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly rid: string;
}

/** Input for `createHandoff`; `now` is injectable for deterministic tests. */
export interface CreateHandoffInput extends HandoffStoreInput {
  readonly now?: string;
}

/** Input for `writeHandoffSection`. */
export interface WriteHandoffSectionInput extends HandoffStoreInput {
  readonly id: string;
  readonly owner: string;
  readonly status?: HandoffSectionStatus;
  readonly body: string;
  readonly now?: string;
}

/** Options for `verifyHandoff`. */
export interface VerifyHandoffOptions {
  readonly requiredSections?: readonly string[];
  readonly expectedRid?: string;
}

/** Result of `verifyHandoff`. */
export interface HandoffVerifyResult {
  readonly ok: boolean;
  readonly errors: readonly HandoffVerifyError[];
}

function assertSegment(value: string, name: string): void {
  if (value.length === 0 || value === '.' || value === '..' || /[\\/]/.test(value)) {
    throw new Error(`invalid handoff ${name}: "${value}"`);
  }
}

/** Absolute path of the handoff file for one request. */
export function handoffPath(projectRoot: string, sessionId: string, rid: string): string {
  assertSegment(sessionId, 'sessionId');
  assertSegment(rid, 'rid');
  return join(projectRoot, '.peaks', '_runtime', sessionId, 'handoff', `${rid}.md`);
}

function writeAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, content, 'utf8');
  renameSync(temp, path);
}

/** Create the handoff file when missing; return the existing document otherwise. */
export function createHandoff(input: CreateHandoffInput): HandoffDocument {
  const path = handoffPath(input.projectRoot, input.sessionId, input.rid);
  const existing = readHandoff(input);
  if (existing !== null) return existing;
  const now = input.now ?? new Date().toISOString();
  const doc: HandoffDocument = {
    version: 1,
    rid: input.rid,
    sessionId: input.sessionId,
    createdAt: now,
    updatedAt: now,
    sections: []
  };
  writeAtomic(path, renderHandoff(doc));
  return doc;
}

/** Read and parse the handoff file; `null` when it does not exist. */
export function readHandoff(input: HandoffStoreInput): HandoffDocument | null {
  const path = handoffPath(input.projectRoot, input.sessionId, input.rid);
  if (!existsSync(path)) return null;
  return parseHandoff(readFileSync(path, 'utf8'));
}

/** Upsert one section, recompute its sha256, and write the file atomically. */
export function writeHandoffSection(input: WriteHandoffSectionInput): HandoffDocument {
  const status = input.status ?? 'draft';
  if (!STATUSES.includes(status)) throw new Error(`invalid handoff section status: ${status}`);
  const now = input.now ?? new Date().toISOString();
  const existing = createHandoff({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    rid: input.rid,
    now
  });
  const section: HandoffSection = {
    id: input.id,
    owner: input.owner,
    status,
    sha256: sha256Hex(input.body),
    updatedAt: now,
    body: input.body
  };
  let replaced = false;
  const sections = existing.sections.map((current) => {
    if (current.id !== section.id) return current;
    replaced = true;
    return section;
  });
  if (!replaced) sections.push(section);
  const doc: HandoffDocument = { ...existing, updatedAt: now, sections };
  writeAtomic(handoffPath(input.projectRoot, input.sessionId, input.rid), renderHandoff(doc));
  return doc;
}

function verifySectionSha(section: HandoffSection): HandoffVerifyError | null {
  const computed = sha256Hex(section.body);
  if (computed === section.sha256) return null;
  return {
    code: 'HANDOFF_SHA_MISMATCH',
    section: section.id,
    message: `section "${section.id}" sha256 does not match its body`,
    expected: computed,
    actual: section.sha256
  };
}

function verifyRequiredSection(
  id: string,
  section: HandoffSection | undefined
): HandoffVerifyError | null {
  if (section === undefined) {
    return {
      code: 'HANDOFF_SECTION_MISSING',
      section: id,
      message: `required section "${id}" is missing`
    };
  }
  if (section.body.trim().length === 0) {
    return {
      code: 'HANDOFF_SECTION_EMPTY',
      section: id,
      message: `required section "${id}" is empty`
    };
  }
  if (section.status !== 'verified') {
    return {
      code: 'HANDOFF_STATUS_NOT_VERIFIED',
      section: id,
      message: `required section "${id}" has status "${section.status}"`,
      expected: 'verified',
      actual: section.status
    };
  }
  return null;
}

/** Check sha integrity, required-section presence/status, and the request id. */
export function verifyHandoff(
  doc: HandoffDocument,
  options: VerifyHandoffOptions = {}
): HandoffVerifyResult {
  const errors: HandoffVerifyError[] = [];
  if (options.expectedRid !== undefined && options.expectedRid !== doc.rid) {
    errors.push({
      code: 'HANDOFF_RID_MISMATCH',
      message: `handoff rid "${doc.rid}" does not match expected "${options.expectedRid}"`,
      expected: options.expectedRid,
      actual: doc.rid
    });
  }
  for (const section of doc.sections) {
    const error = verifySectionSha(section);
    if (error !== null) errors.push(error);
  }
  const byId = new Map(doc.sections.map((section) => [section.id, section]));
  const required = options.requiredSections ?? doc.sections.map((section) => section.id);
  for (const id of required) {
    const error = verifyRequiredSection(id, byId.get(id));
    if (error !== null) errors.push(error);
  }
  return { ok: errors.length === 0, errors };
}

/** Return only the requested sections' bodies, deterministically truncated. */
export function sliceHandoff(
  doc: HandoffDocument,
  sectionIds: readonly string[],
  maxBytes: number = DEFAULT_SLICE_MAX_BYTES
): string {
  const byId = new Map(doc.sections.map((section) => [section.id, section]));
  const parts: string[] = [];
  for (const id of sectionIds) {
    const section = byId.get(id);
    if (section !== undefined) parts.push(`## ${id}\n${section.body}`);
  }
  return truncateUtf8(parts.join('\n\n'), maxBytes, TRUNCATION_MARKER);
}

/** One-screen status: rid, then each section id + owner + status. */
export function summarizeHandoff(doc: HandoffDocument): string {
  const lines = [`handoff ${doc.rid} (session ${doc.sessionId})`];
  if (doc.sections.length === 0) lines.push('(no sections)');
  for (const section of doc.sections) {
    lines.push(`- ${section.id}: owner=${section.owner} status=${section.status}`);
  }
  return lines.join('\n');
}
