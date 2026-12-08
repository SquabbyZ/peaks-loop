export type RouteClass = 'explicit' | 'single-lane' | 'multi-lane' | 'ambiguous' | 'zero-lane';

export type RouteOutcome = 'single-lane' | 'multi-lane' | 'question';

export interface RouteInput {
  /** The one shipped skill the request names, or undefined. */
  namedSkill?: string | null;
  /** The lane rows whose output is part of what the person asked for. */
  laneHints?: readonly string[] | null;
  /** False when two admissible readings give different lane counts. */
  readingsAgree?: boolean;
}

export interface RouteRecord {
  [key: string]: unknown;
  schemaVersion: number;
  rid: string;
  sessionId: string;
  decidedAt: string;
  outcome: RouteOutcome;
  laneHints: string[];
  requestExcerpt: string;
  laneId?: string;
  planPath?: string;
  question?: string;
  answer?: string;
}

export interface RouteValidationError {
  code: string;
  message: string;
}

export interface RouteValidation {
  ok: boolean;
  errors: RouteValidationError[];
}

export const ROUTE_CLASSES: readonly RouteClass[];
export const ROUTE_OUTCOMES: readonly RouteOutcome[];
export const ROUTE_FORBIDDEN_FIELDS: readonly string[];
export const MAX_REQUEST_EXCERPT: number;

export function routeRecordPath(sessionId: string, rid: string): string;
export function classifyRoute(input?: RouteInput): RouteClass;
export function validateRouteRecord(
  record: Readonly<Record<string, unknown>>
): RouteValidation;
