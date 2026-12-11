/**
 * Waiver validity for the release gate.
 *
 * A waiver is a temporary, named exception. It must carry an owner, a reason, an
 * approver, an approval time and an expiry no more than seven days after
 * approval. Anything missing, expired, or longer than seven days blocks.
 */

import type { QualityWaiver } from './quality-types.js';

/* eslint-disable no-magic-numbers -- milliseconds per day is a protocol constant */
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/* eslint-enable no-magic-numbers */

export const MAX_WAIVER_DAYS = 7;

export function waiverFor(
  waivers: readonly QualityWaiver[],
  checkId: string
): QualityWaiver | null {
  return waivers.find((waiver) => waiver.checkId === checkId) ?? null;
}

export function waiverProblem(waiver: QualityWaiver, now: Date): string | null {
  const approved = Date.parse(waiver.approvedAt);
  const expires = Date.parse(waiver.expiresAt);
  if (!Number.isFinite(approved) || !Number.isFinite(expires)) {
    return `waiver for ${waiver.checkId} has an unreadable approvedAt/expiresAt`;
  }
  if (expires <= now.getTime()) {
    return `waiver for ${waiver.checkId} expired at ${waiver.expiresAt}`;
  }
  if (expires - approved > MAX_WAIVER_DAYS * MS_PER_DAY) {
    return `waiver for ${waiver.checkId} exceeds the ${MAX_WAIVER_DAYS}-day limit`;
  }
  if (waiver.owner.trim().length === 0 || waiver.approvedBy.trim().length === 0) {
    return `waiver for ${waiver.checkId} has no owner or approver`;
  }
  return null;
}
