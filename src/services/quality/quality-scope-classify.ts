/**
 * Deterministic route classification for a release scope.
 *
 * The rules are fixed and ordered; no source marker is read. Given the base and
 * head manifests, the changed files from `git diff`, and the requirement/bug
 * tickets, every head route receives exactly one decision.
 */

import { normalizePath } from '../../shared/path-utils.js';
import type {
  BugTicket,
  ManifestApi,
  ManifestRoute,
  ReleaseDiff,
  RequirementTicket,
  RouteDecision
} from './quality-types.js';

export type ClassifyInput = {
  readonly baseRoutes: readonly ManifestRoute[];
  readonly headRoutes: readonly ManifestRoute[];
  readonly baseApis?: readonly ManifestApi[];
  readonly headApis?: readonly ManifestApi[];
  readonly changedFiles: readonly string[];
  readonly requirementTickets: readonly RequirementTicket[];
  readonly bugTickets: readonly BugTicket[];
};

type TicketBasis = {
  readonly accepted: readonly string[];
  readonly blocking: readonly string[];
};

function ticketBasis(
  route: string,
  requirements: readonly RequirementTicket[],
  bugs: readonly BugTicket[]
): TicketBasis {
  const accepted: string[] = [];
  const blocking: string[] = [];
  for (const ticket of requirements) {
    if (!ticket.routes.includes(route)) continue;
    if (ticket.status === 'accepted') accepted.push(`requirement ${ticket.id} accepted`);
    else blocking.push(`requirement ${ticket.id} unaccepted`);
  }
  for (const ticket of bugs) {
    if (!ticket.routes.includes(route)) continue;
    if (ticket.status === 'open') blocking.push(`bug ${ticket.id} open`);
    else accepted.push(`bug ${ticket.id} ${ticket.status}`);
  }
  return { accepted, blocking };
}

function normalizeFile(file: string): string {
  return normalizePath(file).replace(/^\.\//, '');
}

function decideRoute(
  entry: ManifestRoute,
  base: ManifestRoute | undefined,
  sourceChanged: boolean,
  basis: TicketBasis
): RouteDecision {
  const ticketIds = [...basis.accepted, ...basis.blocking].map((line) => line.split(' ')[1] ?? '');
  if (base !== undefined && !sourceChanged) {
    return {
      route: entry.route,
      decision: 'production',
      basis: 'unchanged since the base build manifest',
      ticketIds,
      sourceFile: entry.sourceFile,
      line: entry.line
    };
  }
  if (basis.blocking.length > 0) {
    return {
      route: entry.route,
      decision: 'in-test',
      basis: basis.blocking.join('; '),
      ticketIds,
      sourceFile: entry.sourceFile,
      line: entry.line
    };
  }
  if (basis.accepted.length > 0) {
    return {
      route: entry.route,
      decision: 'production',
      basis: basis.accepted.join('; '),
      ticketIds,
      sourceFile: entry.sourceFile,
      line: entry.line
    };
  }
  const decision = base === undefined ? 'blocked' : 'unknown';
  return {
    route: entry.route,
    decision,
    basis:
      decision === 'blocked'
        ? 'new route has no requirement or bug ticket'
        : 'changed route has no requirement or bug ticket',
    ticketIds: [],
    sourceFile: entry.sourceFile,
    line: entry.line
  };
}

function diffFor(
  input: ClassifyInput,
  baseByRoute: ReadonlyMap<string, ManifestRoute>,
  changed: ReadonlySet<string>
): ReleaseDiff {
  const changedRoutes = input.headRoutes
    .filter((entry) => baseByRoute.has(entry.route) && changed.has(normalizeFile(entry.sourceFile)))
    .map((entry) => entry.route)
    .sort();
  const newRoutes = input.headRoutes
    .filter((entry) => !baseByRoute.has(entry.route))
    .map((entry) => entry.route)
    .sort();
  return { newRoutes, changedRoutes, newApis: [], changedApis: [] };
}

/**
 * Classify every head route.
 *
 * Order is the PRD's order:
 *   1. present in the base manifest and unchanged -> production
 *   2. an accepted requirement or a verified/closed bug -> production
 *   3. an unaccepted requirement or an open bug -> in-test
 *   4. a new route with no ticket -> blocked (default deny)
 *   5. a changed route with no ticket -> unknown (default deny)
 */
export function classifyReleaseScope(input: ClassifyInput): {
  routeDecisions: RouteDecision[];
  diff: ReleaseDiff;
} {
  const baseByRoute = new Map(input.baseRoutes.map((entry) => [entry.route, entry]));
  const changed = new Set(input.changedFiles.map(normalizeFile));
  const routeDecisions = [...input.headRoutes]
    .sort((left, right) => left.route.localeCompare(right.route))
    .map((entry) => {
      const base = baseByRoute.get(entry.route);
      const sourceChanged = base !== undefined && changed.has(normalizeFile(entry.sourceFile));
      return decideRoute(
        entry,
        base,
        sourceChanged,
        ticketBasis(entry.route, input.requirementTickets, input.bugTickets)
      );
    });
  return { routeDecisions, diff: diffFor(input, baseByRoute, changed) };
}

/** The routes allowed into a production build: every frozen `production` route. */
export function productionRoutes(decisions: readonly RouteDecision[]): string[] {
  return decisions
    .filter((entry) => entry.decision === 'production')
    .map((entry) => entry.route)
    .sort();
}
