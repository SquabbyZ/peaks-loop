/**
 * The control contract store: one JSON document per lane.
 *
 * A contract is the declaration that governed a lane's work — what it
 * controlled, the constraint it ran under, the cost of getting it wrong, and
 * the version of the criteria bundle in force when it was declared. Storing it
 * per lane lets a later reader compare a dispatch against the contract that
 * was live at the time, and the criteria version is what links the two.
 *
 * Reading is fail-closed. A missing, unreadable, malformed or wrongly shaped
 * document resolves to `null` — never to a default contract and never to an
 * error — so a damaged store cannot take a caller down with it.
 *
 * Storage is project-scoped under `.peaks/control/contracts/`. A lane becomes
 * a filename here, so an unsafe lane is refused before any filesystem call
 * rather than silently escaping the project.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type {
  ControlContract,
  ControlledQuantity,
  EvidenceDensity,
  FailureCost
} from './control-contract-types.js';

const SAFE_LANE = /^[A-Za-z0-9._-]+$/;

const CONTROLLED_QUANTITIES: readonly ControlledQuantity[] = ['correctness', 'information-gain'];
const FAILURE_COSTS: readonly FailureCost[] = ['reversible', 'needs-discovery', 'irreversible'];
const EVIDENCE_DENSITIES: readonly EvidenceDensity[] = [
  'post-hoc-sample',
  'pre-and-post',
  'pre-independent-full'
];

type ContractSource = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function isControlContract(value: unknown): value is ControlContract {
  if (!isRecord(value)) return false;
  return (
    typeof value.lane === 'string' &&
    typeof value.constraint === 'string' &&
    typeof value.declaredAt === 'string' &&
    typeof value.criteriaSetVersion === 'string' &&
    isOneOf(value.controlledQuantity, CONTROLLED_QUANTITIES) &&
    isOneOf(value.failureCost, FAILURE_COSTS) &&
    isOneOf(value.evidenceDensity, EVIDENCE_DENSITIES)
  );
}

function readContractSource(projectRoot: string, lane: string): ContractSource {
  try {
    const filePath = contractStorePath(projectRoot, lane);
    return { ok: true, value: JSON.parse(readFileSync(filePath, 'utf8')) as unknown };
  } catch {
    // Missing, unreadable, unparseable, or an unsafe lane: there is no
    // contract to trust, and the caller sees "none declared".
    return { ok: false };
  }
}

/**
 * The on-disk location of a lane's contract. An unsafe lane is refused before
 * any filesystem call rather than being turned into a path.
 */
export function contractStorePath(projectRoot: string, lane: string): string {
  if (!SAFE_LANE.test(lane) || lane === '.' || lane === '..') {
    throw new Error(`lane must be a safe path segment: ${lane}`);
  }
  return join(projectRoot, '.peaks', 'control', 'contracts', `${lane}.json`);
}

/** The lane's contract, or `null` when none can be read without guessing. */
export function readControlContract(projectRoot: string, lane: string): ControlContract | null {
  const source = readContractSource(projectRoot, lane);
  if (!source.ok) return null;
  return isControlContract(source.value) ? source.value : null;
}

/** Persist a lane's contract as pretty JSON, creating the store directory. */
export function writeControlContract(
  projectRoot: string,
  lane: string,
  contract: ControlContract
): void {
  const filePath = contractStorePath(projectRoot, lane);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(contract, null, 2)}\n`, 'utf8');
}
