// tests/unit/skills/_skill-statusline-sid-only-marker-helpers.ts
//
// Shared tmp-project fixtures for the sid-only-marker unit tests, split out of
// skill-statusline-sid-only-marker.test.ts (5.0.8). Every fixture is moved
// verbatim; the two tmp-root builders keep their original prefixes.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

export const SID = '2026-08-04-session-3fe1be';
export const CALLER_ACTIVE = '6ae5eda0-1111-4111-8111-111111111111';
export const CALLER_SHELL = '2a5dd5e9-2222-4222-8222-222222222222';
export const NOW_MS = Date.parse('2026-08-05T12:00:00.000Z');
export const STALE_LEASE_START = '2026-08-03T12:00:00.000Z'; // > 24h before NOW_MS

export function runWithNoCallerIdEnv<T>(fn: () => T): T {
  const prev = process.env['CLAUDE_CODE_SESSION_ID'];
  delete process.env['CLAUDE_CODE_SESSION_ID'];
  try {
    return fn();
  } finally {
    if (prev === undefined) {
      delete process.env['CLAUDE_CODE_SESSION_ID'];
    } else {
      process.env['CLAUDE_CODE_SESSION_ID'] = prev;
    }
  }
}

export function withPinnedClock<T>(nowMs: number, fn: () => T): T {
  vi.spyOn(Date, 'now').mockReturnValue(nowMs);
  try {
    return fn();
  } finally {
    vi.restoreAllMocks();
  }
}

export function makeProjectRoot(): string {
  const parent = mkdtempSync(join(tmpdir(), 'peaks-statusline-sid-only-parent-'));
  const root = join(parent, 'peaks-loop');
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }), 'utf8');
  return root;
}

export function makeSessionBinding(projectRoot: string, sessionId: string): void {
  const dir = join(projectRoot, '.peaks', '_runtime');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.json'), JSON.stringify({ sessionId, projectRoot }), 'utf8');
}

export function writePresenceLease(
  projectRoot: string,
  sessionId: string,
  callerId: string,
  workflowId: string,
  skill: string,
  mode: string,
  status: 'preparing' | 'running' | 'terminalized' | 'lost' = 'running',
  startedAt: string = '2026-08-05T11:55:00.000Z',
  lastHeartbeat: string = '2026-08-05T11:59:00.000Z'
): void {
  const sessionDir = join(projectRoot, '.peaks', '_runtime', sessionId);
  const leaseDir = join(sessionDir, 'leases');
  mkdirSync(leaseDir, { recursive: true });
  writeFileSync(
    join(sessionDir, `presence-${callerId}-${workflowId}.json`),
    JSON.stringify({ stub: true }),
    'utf8'
  );
  writeFileSync(
    join(leaseDir, `presence-${callerId}-${workflowId}.json`),
    JSON.stringify({
      callerId,
      workflowId,
      graphRef: `graphs/${workflowId}.json`,
      skill,
      depth: 0,
      startedAt,
      lastHeartbeat,
      status,
      mode,
      schemaVersion: 1
    }),
    'utf8'
  );
}

export const SID_24H = '2026-08-10-test-sid';
export const CALLER_24H = 'b1d2d2c0-1111-4111-8111-111111111111';

export function makeOverlayProjectRoot(): string {
  const parent = mkdtempSync(join(tmpdir(), 'peaks-statusline-24h-parent-'));
  const root = join(parent, 'peaks-loop');
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), JSON.stringify({ schemaVersion: 1 }), 'utf8');
  return root;
}

export function write24hState(projectRoot: string, sessionId: string, payload: unknown): void {
  const dir = join(projectRoot, '.peaks', '_runtime', sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '24h-state.json'),
    typeof payload === 'string' ? payload : JSON.stringify(payload),
    'utf8'
  );
}
