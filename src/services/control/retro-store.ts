/**
 * The retro-ticket store: one validated retrospective ticket per rid.
 *
 * A ticket is the analysis-layer artifact of the control loop — the mechanism
 * a failure was traced to, the attribution layer it landed on, and the human
 * signature that accepted it. Storing it per rid lets a later reader replay the
 * failure against the reasoning that closed it.
 *
 * Reading is fail-closed. A missing, unreadable, malformed or wrongly shaped
 * document resolves to `null` — never to a default ticket and never to an
 * error — so a damaged store cannot take a caller down with it.
 *
 * Storage is project-scoped under `.peaks/control/retro/`. A rid becomes a
 * filename here, so an unsafe rid is refused before any filesystem call rather
 * than silently escaping the project.
 *
 * The cost-override guard is asymmetric on purpose: raising a failure's cost
 * needs no justification, lowering it needs evidence. A tool that guesses low
 * is the only way the floor slides down.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { FailureCost } from './control-contract-types.js';
import { validateRetroTicket, type RetroTicket } from './retro-ticket.js';

const SAFE_RID = /^[A-Za-z0-9._-]+$/;

/** Cheapest first: moving toward index 0 is a downgrade. */
const COST_ORDER: readonly FailureCost[] = ['reversible', 'needs-discovery', 'irreversible'];

type TicketSource = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

export interface CostOverride {
  readonly from: FailureCost;
  readonly to: FailureCost;
  readonly evidence: string;
}

function costIndex(value: unknown): number {
  return typeof value === 'string' ? COST_ORDER.indexOf(value as FailureCost) : -1;
}

/**
 * The on-disk location of a rid's ticket. An unsafe rid is refused before any
 * filesystem call rather than being turned into a path.
 */
export function retroTicketPath(projectRoot: string, rid: string): string {
  if (!SAFE_RID.test(rid) || rid === '.' || rid === '..') {
    throw new Error(`rid must be a safe path segment: ${rid}`);
  }
  return join(projectRoot, '.peaks', 'control', 'retro', `${rid}.json`);
}

function readTicketSource(projectRoot: string, rid: string): TicketSource {
  try {
    const filePath = retroTicketPath(projectRoot, rid);
    return { ok: true, value: JSON.parse(readFileSync(filePath, 'utf8')) as unknown };
  } catch {
    // Missing, unreadable, unparseable, or an unsafe rid: there is no ticket
    // to trust, and the caller sees "none recorded".
    return { ok: false };
  }
}

/** The rid's ticket, or `null` when none can be read without guessing. */
export function readRetroTicket(projectRoot: string, rid: string): RetroTicket | null {
  const source = readTicketSource(projectRoot, rid);
  if (!source.ok) return null;
  const verdict = validateRetroTicket(source.value);
  return verdict.ok ? verdict.value : null;
}

/**
 * Persist a ticket, refusing one that does not validate. The validated value is
 * what lands on disk, so a caller cannot store a ticket with no mechanism, an
 * unclear mechanism that still wants to promote, or no human signature.
 */
export function writeRetroTicket(projectRoot: string, ticket: RetroTicket): void {
  const verdict = validateRetroTicket(ticket);
  if (!verdict.ok) {
    throw new Error(`refusing to write an invalid retro ticket: ${verdict.errors.join(', ')}`);
  }
  const filePath = retroTicketPath(projectRoot, verdict.value.rid);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(verdict.value, null, 2)}\n`, 'utf8');
}

/** A raise is always allowed; a fall needs non-blank evidence; unknown costs refuse. */
export function checkCostOverride(input: CostOverride): {
  readonly ok: boolean;
  readonly reason?: 'DOWNGRADE_NEEDS_EVIDENCE' | 'UNKNOWN_COST';
} {
  const from = costIndex(input.from);
  const to = costIndex(input.to);
  if (from < 0 || to < 0) return { ok: false, reason: 'UNKNOWN_COST' };
  if (to < from && input.evidence.trim().length === 0) {
    return { ok: false, reason: 'DOWNGRADE_NEEDS_EVIDENCE' };
  }
  return { ok: true };
}
