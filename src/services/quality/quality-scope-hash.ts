/**
 * The scope and allowlist hashes.
 *
 * Both hashes are computed over the classification inputs only; freeze metadata
 * is excluded, so confirming a scope does not change its identity.
 */

import { hashValue } from './quality-canonical.js';
import { productionRoutes } from './quality-scope-classify.js';
import type { ReleaseScope } from './quality-types.js';

/** The hash over every classification input; freeze metadata is excluded. */
export function computeScopeHash(scope: ReleaseScope): string {
  return hashValue({
    schemaVersion: scope.schemaVersion,
    releaseId: scope.releaseId,
    baseCommit: scope.baseCommit,
    headCommit: scope.headCommit,
    requirementTickets: [...scope.requirementTickets].sort((left, right) =>
      left.id.localeCompare(right.id)
    ),
    bugTickets: [...scope.bugTickets].sort((left, right) => left.id.localeCompare(right.id)),
    diff: scope.diff,
    routeDecisions: scope.routeDecisions,
    sourceProvenance: [...scope.sourceProvenance].sort((left, right) =>
      left.source.localeCompare(right.source)
    )
  });
}

export function computeAllowlistHash(scope: ReleaseScope): string {
  return hashValue({
    releaseId: scope.releaseId,
    scopeHash: scope.scopeHash,
    routes: productionRoutes(scope.routeDecisions)
  });
}
