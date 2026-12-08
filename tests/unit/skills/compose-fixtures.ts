// Shared fixtures for the peaks-compose tests. Not a test file: vitest only
// picks up `*.test.ts`, and every value here is built from the real lane table
// so a fixture cannot drift from the shipped tree unnoticed.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { digestLanePool, parseLanePool } from '../../../skills/peaks-compose/lib/lane-pool.mjs';
import type { LaneRow } from '../../../skills/peaks-compose/lib/lane-pool.mjs';
import {
  annotationSetForLane,
  digestMethodCards,
  parseMethodCards
} from '../../../skills/peaks-compose/lib/method-cards.mjs';
import type { MethodCardRow } from '../../../skills/peaks-compose/lib/method-cards.mjs';

export const REPO_ROOT = resolve(__dirname, '..', '..', '..');
export const COMPOSE_DIR = join(REPO_ROOT, 'skills', 'peaks-compose');
export const LANE_POOL_PATH = join(COMPOSE_DIR, 'references', 'lane-pool.md');
export const METHOD_CARDS_PATH = join(
  REPO_ROOT,
  'skills',
  'peaks-methodology',
  'references',
  'method-cards.md'
);

export type { LaneRow, MethodCardRow };

/**
 * The forbidden upstream and absolute spellings a distributed file may not
 * carry.
 *
 * `.peaks/memory/`, `docs/superpowers/` and a repository-absolute path are all
 * refused. The ONE exemption is a `FORBIDDEN_PREFIXES`-style constant (and a
 * comment that names the path as a rule): a prohibition must be allowed to name
 * what it forbids. The exemption is a narrow span around that constant, never a
 * filename, so it cannot silently widen to cover a real dependency. A
 * `.peaks/memory/` read path anywhere else is caught.
 */
export function findUpstreamDependency(text: string): string[] {
  const findings: string[] = [];
  let inForbiddenConstant = false;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (
      !inForbiddenConstant &&
      /FORBIDDEN[A-Z_]*PREFIXES\s*=\s*(?:Object\.freeze\()?\s*\[/.test(line)
    ) {
      inForbiddenConstant = true;
    }
    const isComment = /^\s*(?:\*|\/\/|\/\*)/.test(line);
    const namesRule = /forbidden|never|must not|不读|禁止|不可/i.test(line);
    if (!inForbiddenConstant && !(isComment && namesRule)) {
      if (line.includes('docs/superpowers/')) findings.push('docs/superpowers/');
      if (line.includes('.peaks/memory/')) findings.push('.peaks/memory/');
      if (/[A-Za-z]:[\\/]/.test(line)) findings.push('windows-absolute');
      if (/(^|\s)\/(?:home|Users|mnt|opt|var|tmp)\//.test(line)) findings.push('posix-absolute');
    }
    if (inForbiddenConstant && /^\s*\]\s*\)?\s*;?\s*$/.test(line)) inForbiddenConstant = false;
  }
  return findings;
}

/** The real lane rows, parsed the same way the planner parses them. */
export function laneRows(): LaneRow[] {
  return parseLanePool(readFileSync(LANE_POOL_PATH, 'utf8'));
}

/** The digest of the real table. */
export function laneDigest(rows: LaneRow[] = laneRows()): string {
  return digestLanePool(rows);
}

/** The real method-card rows. */
export function methodCardRows(): MethodCardRow[] {
  return parseMethodCards(readFileSync(METHOD_CARDS_PATH, 'utf8'));
}

/** The digest of the real method-card table. */
export function methodDigest(rows: MethodCardRow[] = methodCardRows()): string {
  return digestMethodCards(rows);
}

/** A row for the lane's own gate and confirmation, copied — never invented. */
export function laneRow(rows: LaneRow[], laneId: string): LaneRow {
  const row = rows.find((entry) => entry.laneId === laneId);
  if (row === undefined) throw new Error(`lane ${laneId} is not in the table`);
  return row;
}

/** One recorded field row. */
export function record(
  value: unknown,
  sourceKind: string,
  recordedAt: string,
  sourcePointer = `${sourceKind}:1`
): Record<string, unknown> {
  return { value, sourceKind, sourcePointer, recordedAt };
}

/** A complete profile; `overrides` replace top-level keys only. */
export function settledProfile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const at = '2026-12-08T00:00:00Z';
  return {
    schemaVersion: 1,
    rid: 'rid-1',
    sessionId: 'session-1',
    version: 1,
    state: 'settled',
    updatedAt: at,
    sources: [{ kind: 'conversation', pointer: 'turn 1', digest: 'digest-1' }],
    fields: {
      goal: record('ship one page and one launch note', 'conversation', at),
      scopeIn: record(['page', 'launch note'], 'conversation', at),
      acceptance: record(['the page renders', 'the note is publishable'], 'conversation', at)
    },
    laneHints: ['peaks-design', 'peaks-content'],
    confidence: 'high',
    history: [],
    ...overrides
  };
}

/** One plan node, with the lane's own gate and confirmation copied in. */
export function planNode(
  rows: LaneRow[],
  id: string,
  laneId: string,
  dependsOn: string[],
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  const lane = laneRow(rows, laneId);
  return {
    id,
    laneId,
    plainLabel: `step ${id}`,
    input: ['the previous step output'],
    output: [`the ${laneId} artifact`],
    acceptanceGate: lane.acceptanceGate,
    humanConfirmation: lane.humanConfirmation,
    dependsOn,
    methodologyCardIds: annotationSetForLane(methodCardRows(), laneId),
    ...overrides
  };
}

/** A valid two-node draft plan. */
export function draftPlan(
  rows: LaneRow[] = laneRows(),
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    rid: 'rid-1',
    sessionId: 'session-1',
    profileVersion: 1,
    lanePoolDigest: laneDigest(rows),
    methodCardsDigest: methodDigest(),
    status: 'draft',
    nodes: [
      planNode(rows, 'n1', 'peaks-design', []),
      planNode(rows, 'n2', 'peaks-content', ['n1'])
    ],
    edges: [{ from: 'n1', to: 'n2' }],
    createdAt: '2026-12-08T00:00:00Z',
    confirmedAt: null,
    confirmation: null,
    stop: null,
    artifactPath: 'sc/plan-rid-1.json',
    ...overrides
  };
}

/** One candidate card over the valid two-node graph. */
export function candidateOf(
  rows: LaneRow[],
  dimension: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    dimension,
    plainLabel: `route ${dimension}`,
    plainSummary: 'what it does',
    costLine: 'what it costs',
    riskLine: 'what could go wrong',
    tradeOff: 'the trade it buys',
    dieOn: 'the assumption it would die on',
    auditAnnotation: 'one audit note',
    nodes: [
      planNode(rows, 'n1', 'peaks-design', []),
      planNode(rows, 'n2', 'peaks-content', ['n1'])
    ],
    edges: [{ from: 'n1', to: 'n2' }],
    ...overrides
  };
}
