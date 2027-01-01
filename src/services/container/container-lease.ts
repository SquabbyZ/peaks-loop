/**
 * container-lease — pure-function lease store for `peaks container spawn`.
 *
 * runtime). Mirrors the design of `worktree-lease.ts` (Part 1):
 * - Pure function module: every helper takes the lease
 *   directory path as an argument and returns structured data.
 *   Atomic filesystem writes happen at the call site (CLI
 *   command), keeping the helpers trivially testable.
 * - Lifecycle states: active → released/expired/gc, irreversible
 *   once terminal.
 * - The CLI in `src/cli/commands/container-commands.ts` writes
 *   the lease file and runs `docker run` / `docker rm`; the
 *   `peaks sub-agent dispatch --isolation container` command
 *   (Part 8) shells out to the spawn CLI and persists the
 *   leaseId on the dispatch record (v3 schema).
 *
 * Why a separate lease (not reusing the worktree one): the two
 * isolation modes have different lifecycles, different runtime
 * commands, and different env-var hooks for the PreToolUse
 * gate. Reusing the worktree lease would have made the lease
 * file schema bimodal (worktree-or-container in every field).
 * Two thin modules is cleaner than one thick one.
 *
 * Note: container runtime is docker-only for Part 12. podman
 * support (drop-in CLI-compatible for `run` / `rm` / `ps`) is
 * a follow-up; the runtime-agnostic interface lives in
 * container-runtime.ts (next slice).
 */

import { randomBytes } from 'node:crypto';
import { posix as path } from 'node:path';
import { normalizePath } from '../../shared/path-utils.js';

/**
 * PRD-002b slice 2 — lease-TTL primitives extracted so the
 * no-magic-numbers rule stops flagging the minute/ms math.
 */
const MINUTES_PER_HOUR = 60;
const MS_PER_MINUTE = MINUTES_PER_HOUR * 1_000;
const LEASE_RD_TTL_MINUTES = 30;
const LEASE_QA_TTL_MINUTES = 15;
const LEASE_UI_TTL_MINUTES = MINUTES_PER_HOUR;
const LEASE_SC_TTL_MINUTES = 30;
const LEASE_PRD_TTL_MINUTES = 15;
const LEASE_GENERAL_TTL_MINUTES = 30;
const LEASE_ID_RANDOM_BYTES = 8;

export const DEFAULT_TTL_BY_ROLE: Readonly<Record<string, number>> = Object.freeze({
  rd: LEASE_RD_TTL_MINUTES * MS_PER_MINUTE,
  qa: LEASE_QA_TTL_MINUTES * MS_PER_MINUTE,
  ui: LEASE_UI_TTL_MINUTES * MS_PER_MINUTE,
  sc: LEASE_SC_TTL_MINUTES * MS_PER_MINUTE,
  prd: LEASE_PRD_TTL_MINUTES * MS_PER_MINUTE,
  general: LEASE_GENERAL_TTL_MINUTES * MS_PER_MINUTE
});

export const DEFAULT_TTL_MS = DEFAULT_TTL_BY_ROLE.rd;

export type ContainerLeaseStatus = 'active' | 'released' | 'expired' | 'gc';

export interface ContainerLease {
  readonly leaseId: string;
  /** The peaks request id (rid) that the lease was spawned for. */
  readonly rid: string;
  /** Sub-agent role (rd | qa | ui | sc | prd | general-purpose | ...). */
  readonly role: string;
  /** Absolute container working dir (mounted into the container). */
  readonly path: string;
  /** Docker image name (e.g. `node:22-slim`). */
  readonly image: string;
  /** Container id reported by `docker run`. */
  readonly containerId: string;
  /** Unix epoch ms when the lease was created. */
  readonly createdAt: number;
  /** Unix epoch ms when the lease expires. */
  readonly expiresAt: number;
  /** Operator-supplied purpose text (audit log). */
  readonly purpose: string;
  readonly status: ContainerLeaseStatus;
  readonly consumedBySubAgents: ReadonlyArray<string>;
}

export type ContainerLeaseDraft = Omit<ContainerLease, 'status' | 'consumedBySubAgents'>;

export function containerLeaseStoreDir(sessionRuntimeDir: string): string {
  return joinPath(sessionRuntimeDir, 'container-leases');
}

export function containerLeaseFilePath(sessionRuntimeDir: string, leaseId: string): string {
  return joinPath(containerLeaseStoreDir(sessionRuntimeDir), `${leaseId}.json`);
}

/** Pure: generate a 16-hex lease id (8 random bytes, hex-encoded). */
export function generateContainerLeaseId(): string {
  return randomBytes(LEASE_ID_RANDOM_BYTES).toString('hex');
}

export function ttlForContainerRole(role: string): number {
  const normalized = role.toLowerCase();
  const candidate: number | undefined = DEFAULT_TTL_BY_ROLE[normalized];
  const fallback: number = DEFAULT_TTL_BY_ROLE['rd'] ?? LEASE_RD_TTL_MINUTES * MS_PER_MINUTE;
  return candidate ?? fallback;
}

export function finalizeContainerLease(draft: ContainerLeaseDraft): ContainerLease {
  return {
    ...draft,
    status: 'active',
    consumedBySubAgents: []
  };
}

export function markContainerReleased(lease: ContainerLease): ContainerLease {
  return { ...lease, status: 'released' };
}

export function markContainerExpired(lease: ContainerLease): ContainerLease {
  return { ...lease, status: 'expired' };
}

export function markContainerGc(lease: ContainerLease): ContainerLease {
  return { ...lease, status: 'gc' };
}

export function recordContainerConsumption(
  lease: ContainerLease,
  subAgentId: string
): ContainerLease {
  if (lease.consumedBySubAgents.includes(subAgentId)) return lease;
  return { ...lease, consumedBySubAgents: [...lease.consumedBySubAgents, subAgentId] };
}

export function isContainerLeaseActive(lease: ContainerLease, now: number = Date.now()): boolean {
  return lease.status === 'active' && lease.expiresAt > now;
}

export function serializeContainerLease(lease: ContainerLease): string {
  return JSON.stringify(lease, null, 2) + '\n';
}

function requireStringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== 'string') throw new Error(`${key} missing`);
  return value;
}

function requireNumberField(obj: Record<string, unknown>, key: string): number {
  const value = obj[key];
  if (typeof value !== 'number') throw new Error(`${key} missing`);
  return value;
}

export function deserializeContainerLease(raw: string): ContainerLease {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('container lease file must contain a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  const leaseId = requireStringField(obj, 'leaseId');
  const rid = requireStringField(obj, 'rid');
  const role = requireStringField(obj, 'role');
  const path = requireStringField(obj, 'path');
  const image = requireStringField(obj, 'image');
  const containerId = requireStringField(obj, 'containerId');
  const createdAt = requireNumberField(obj, 'createdAt');
  const expiresAt = requireNumberField(obj, 'expiresAt');
  const purpose = requireStringField(obj, 'purpose');
  const status = requireStringField(obj, 'status');
  if (!Array.isArray(obj.consumedBySubAgents)) throw new Error('consumedBySubAgents missing');
  return {
    leaseId,
    rid,
    role,
    path,
    image,
    containerId,
    createdAt,
    expiresAt,
    purpose,
    status: status as ContainerLeaseStatus,
    consumedBySubAgents: obj.consumedBySubAgents as ReadonlyArray<string>
  };
}

function joinPath(...segments: ReadonlyArray<string>): string {
  if (segments.length === 0) return '';
  const normalized = segments.map((s) => normalizePath(s));
  let acc: string = normalized[0] as string;
  for (let i = 1; i < normalized.length; i++) {
    acc = path.join(acc, normalized[i] as string);
  }
  return acc;
}
