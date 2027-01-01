import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tryGetSessionDir } from '../session/getSessionDir.js';

export const DISPATCH_PROVENANCE_ENV = 'PEAKS_SUB_AGENT_DISPATCH_PROVENANCE';
const PROVENANCE_DIR = 'dispatch-provenance';
const PROVENANCE_TOKEN_LENGTH = 32;

export type DispatchProvenance = {
  readonly schemaVersion: 1;
  readonly token: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly leaseId: string;
  readonly isolation: 'worktree';
  readonly issuedAt: string;
};

export function createDispatchProvenanceToken(input: {
  readonly sessionId: string;
  readonly requestId: string;
  readonly leaseId: string;
}): string {
  return createHash('sha256')
    .update(`${input.sessionId}|${input.requestId}|${input.leaseId}`)
    .digest('hex')
    .slice(0, PROVENANCE_TOKEN_LENGTH);
}

export function dispatchProvenanceFilePath(
  projectRoot: string,
  sessionId: string,
  token: string
): string | null {
  // Total: the reader treats an unresolvable id as "no provenance record",
  // the same answer as a missing file.
  const resolved = tryGetSessionDir(projectRoot, sessionId);
  return resolved.ok ? join(resolved.dir, PROVENANCE_DIR, `${token}.json`) : null;
}

export function writeDispatchProvenance(input: {
  readonly projectRoot: string;
  readonly record: DispatchProvenance;
}): void {
  const path = dispatchProvenanceFilePath(
    input.projectRoot,
    input.record.sessionId,
    input.record.token
  );
  if (path === null) {
    throw new Error(
      `Invalid session id: ${input.record.sessionId} (must be a single path segment)`
    );
  }
  mkdirSync(dirname(path), { recursive: true });
  const tempPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, `${JSON.stringify(input.record, null, 2)}\n`, 'utf8');
  renameSync(tempPath, path);
}

function isMatchingProvenance(
  value: Record<string, unknown>,
  input: { readonly sessionId: string; readonly token: string }
): boolean {
  return (
    value.schemaVersion === 1 &&
    value.token === input.token &&
    value.sessionId === input.sessionId &&
    typeof value.requestId === 'string' &&
    typeof value.leaseId === 'string' &&
    value.isolation === 'worktree' &&
    typeof value.issuedAt === 'string'
  );
}

export function readDispatchProvenance(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly token: string;
}): DispatchProvenance | null {
  if (!/^[a-f0-9]{32}$/.test(input.token)) return null;
  const path = dispatchProvenanceFilePath(input.projectRoot, input.sessionId, input.token);
  if (path === null || !existsSync(path)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (parsed === null || typeof parsed !== 'object') return null;
    const value = parsed as Record<string, unknown>;
    if (!isMatchingProvenance(value, input)) return null;
    return parsed as DispatchProvenance;
  } catch (error: unknown) {
    void error; // Unreadable or malformed provenance: treat as absent.
    return null;
  }
}
