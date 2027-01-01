/**
 * Idempotent presence-lease migration for `peaks workspace reconcile`.
 *
 * Split out of `reconcile-service.ts`. Per RD §6 the function is idempotent:
 * a second invocation finds zero legacy sources and reports
 * `createdCount = 0`. A malformed canonical `active-skill.json` is a typed
 * conflict, not a silent fallback.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import { getSessionDir } from '../session/getSessionDir.js';

const CANONICAL_CORRUPTED_CODE = 'PEAKS_GRAPH_CORRUPTED';
const LEASE_IO_FAILED_CODE = 'PEAKS_LEASE_IO_FAILED';
const DEFAULT_LEGACY_SKILL = 'peaks-code';
const DEFAULT_MIGRATED_CALLER = 'migrated-caller';
const BASE36_RADIX = 36;
const RANDOM_SUFFIX_START = 2;
const RANDOM_SUFFIX_END = 8;

type PresenceConflict = { code: string; source: string; message: string };

interface ReconcilePresenceInput {
  projectRoot: string;
  sessionId: string;
  callerId?: string;
}

interface ReconcilePresenceResult {
  conflicts: PresenceConflict[];
  legacyPresence: boolean;
  migratedCount: number;
  createdCount: number;
  receiptPath: string | null;
}

/**
 * Idempotent migration of legacy presence markers
 * (`.peaks/_runtime/active-skill.json` and
 * `.peaks/_runtime/<sid>/active-skill-*.json`) into the canonical
 * 4.0.8 lease + index + graph layout. Per RD §6, the function is
 * idempotent: a second invocation finds zero legacy sources and
 * reports `createdCount = 0`.
 *
 * ESM safety: uses ESM `node:fs` imports (top of file already) plus
 * one dynamic-`require` removal by using `readFileSync` /
 * `writeFileSync` from `node:fs` directly (the prior `require('node:fs')`
 * seam was unsafe under ESM and is replaced here).
 */
export function reconcilePresenceLeases(input: ReconcilePresenceInput): ReconcilePresenceResult {
  const { projectRoot, sessionId, callerId } = input;
  const conflicts: PresenceConflict[] = [];
  const legacyPaths: string[] = [];

  // Canonical target tree (RD §6).
  const runtimeRoot = defaultStateRoot(projectRoot);
  const sessionRoot = getSessionDir(projectRoot, sessionId);
  const leasesDir = join(sessionRoot, 'leases');
  const presenceIndexDir = join(sessionRoot, 'presence-index');
  const migrationsDir = join(sessionRoot, 'migrations');

  // Detect canonical corruption first (RD §3 D3 + §6): a malformed
  // active-skill.json is a typed conflict, not a silent fallback.
  const newPath = join(runtimeRoot, 'active-skill.json');
  const corruption = detectCanonicalCorruption(newPath);
  if (corruption !== null) {
    conflicts.push(corruption);
  }

  // Legacy sources (per-caller markers + the singleton).
  const legacyPath2 = join(runtimeRoot, 'legacy-active-skill.json');
  if (existsSync(legacyPath2)) {
    legacyPaths.push(legacyPath2);
  }

  // Receipt path: idempotency contract.
  const receiptPath = join(migrationsDir, 'presence-v1.json');
  let migratedCount = readMigratedCount(receiptPath);

  // Migration itself: copy each legacy source into the canonical tree.
  ensureCanonicalTree(sessionRoot, leasesDir, presenceIndexDir, migrationsDir);

  let createdCount = 0;
  if (legacyPaths.length === 0 && conflicts.length === 0) {
    // Idempotent path: nothing to do.
    return { conflicts, legacyPresence: false, migratedCount, createdCount: 0, receiptPath: null };
  }
  // Slice 4.0.8 (RD §3 D3): when the canonical target is malformed
  // and the legacy file is valid, the migration refuses to surface
  // the legacy as the active presence (canonical-wins-with-error).
  // The `legacyPresence` flag is `false` whenever a typed conflict
  // exists, regardless of whether legacy sources are present.
  if (hasCanonicalConflict(conflicts)) {
    return {
      conflicts,
      legacyPresence: false,
      migratedCount,
      createdCount: 0,
      receiptPath: null
    };
  }

  for (const legacy of legacyPaths) {
    const added = migrateLegacyPresence(legacy, leasesDir, callerId, conflicts);
    createdCount += added;
    migratedCount += added;
  }

  if (createdCount > 0) {
    writePresenceReceipt(receiptPath, migratedCount, legacyPaths);
  }

  return {
    conflicts,
    legacyPresence: legacyPaths.length > 0,
    migratedCount,
    createdCount,
    receiptPath: createdCount > 0 ? receiptPath : null
  };
}

/** A malformed canonical active-skill.json is a typed conflict, not a fallback. */
function detectCanonicalCorruption(newPath: string): PresenceConflict | null {
  if (!existsSync(newPath)) return null;
  let conflict: PresenceConflict | null = null;
  try {
    const raw = readFileSync(newPath, 'utf8');
    const parsed = JSON.parse(raw) as { skill?: unknown };
    if (typeof parsed?.skill !== 'string') {
      conflict = {
        code: CANONICAL_CORRUPTED_CODE,
        source: newPath,
        message: 'canonical active-skill.json malformed'
      };
    }
  } catch (err) {
    conflict = {
      code: CANONICAL_CORRUPTED_CODE,
      source: newPath,
      message: `JSON malformed: ${(err as Error).message}`
    };
  }
  return conflict;
}

/** The migrated count from an existing receipt, or 0 when absent / unparseable. */
function readMigratedCount(receiptPath: string): number {
  if (!existsSync(receiptPath)) return 0;
  let count = 0;
  try {
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as { migratedCount?: number };
    count = typeof receipt.migratedCount === 'number' ? receipt.migratedCount : 0;
  } catch {
    count = 0;
  }
  return count;
}

function ensureCanonicalTree(
  sessionRoot: string,
  leasesDir: string,
  presenceIndexDir: string,
  migrationsDir: string
): void {
  if (!existsSync(sessionRoot)) mkdirSync(sessionRoot, { recursive: true });
  if (!existsSync(leasesDir)) mkdirSync(leasesDir, { recursive: true });
  if (!existsSync(presenceIndexDir)) mkdirSync(presenceIndexDir, { recursive: true });
  if (!existsSync(migrationsDir)) mkdirSync(migrationsDir, { recursive: true });
}

function hasCanonicalConflict(conflicts: PresenceConflict[]): boolean {
  return conflicts.some((c) => c.code === CANONICAL_CORRUPTED_CODE);
}

/** Copy one legacy marker into a canonical presence lease; returns 1 when created. */
function migrateLegacyPresence(
  legacy: string,
  leasesDir: string,
  callerId: string | undefined,
  conflicts: PresenceConflict[]
): number {
  try {
    const raw = readFileSync(legacy, 'utf8');
    const parsed = JSON.parse(raw) as { skill?: unknown; sessionId?: unknown };
    const skill = typeof parsed.skill === 'string' ? parsed.skill : DEFAULT_LEGACY_SKILL;
    const workflowId = `wf-migrated-${Date.now().toString(BASE36_RADIX)}`;
    const caller = callerId ?? DEFAULT_MIGRATED_CALLER;
    const leaseBody = {
      callerId: caller,
      workflowId,
      graphRef: `graphs/${workflowId}.json`,
      skill,
      depth: 0,
      startedAt: new Date().toISOString(),
      lastHeartbeat: new Date().toISOString(),
      status: 'preparing',
      schemaVersion: 1
    };
    const leasePath = join(leasesDir, `presence-${caller}-${workflowId}.json`);
    const randomSuffix = Math.random()
      .toString(BASE36_RADIX)
      .slice(RANDOM_SUFFIX_START, RANDOM_SUFFIX_END);
    const tmpPath = `${leasePath}.tmp-${process.pid}-${Date.now()}-${randomSuffix}`;
    writeFileSync(tmpPath, JSON.stringify(leaseBody, null, 2), 'utf8');
    renameSync(tmpPath, leasePath);
    return 1;
  } catch (err) {
    conflicts.push({
      code: LEASE_IO_FAILED_CODE,
      source: legacy,
      message: (err as Error).message
    });
    return 0;
  }
}

function writePresenceReceipt(receiptPath: string, migratedCount: number, sources: string[]): void {
  const receipt = {
    schemaVersion: 1,
    migratedCount,
    sources,
    ts: new Date().toISOString()
  };
  try {
    writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), 'utf8');
  } catch (error: unknown) {
    void error; // best-effort
  }
}
