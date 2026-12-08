export interface PlanValidationError {
  code: string;
  message: string;
}

export interface PlanValidation {
  ok: boolean;
  errors: PlanValidationError[];
}

export const DIMENSIONS: readonly string[];
export const PLAN_STATUSES: readonly string[];
export const MIN_COMPOSED_NODES: number;
export const NODE_FIELDS: readonly string[];
export const FORBIDDEN_FIELDS: readonly string[];

export function planPath(sessionId: string, rid: string): string;
export function candidateSetPath(sessionId: string, rid: string): string;
export function validatePlanNode(
  node: Readonly<Record<string, unknown>>,
  laneById: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
  cardRows?: ReadonlyArray<Readonly<Record<string, unknown>>> | null
): PlanValidation;
export function validateGraph(
  nodes: ReadonlyArray<Readonly<Record<string, unknown>>>,
  edges?: ReadonlyArray<Readonly<Record<string, unknown>>>
): PlanValidation;
export function validateLanePlan(
  plan: Readonly<Record<string, unknown>>,
  laneRows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  cardRows?: ReadonlyArray<Readonly<Record<string, unknown>>> | null
): PlanValidation;
export function confirmPlan(
  plan: Readonly<Record<string, unknown>>,
  currentLanePoolDigest: string,
  laneRows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  currentMethodCardsDigest?: string,
  cardRows?: ReadonlyArray<Readonly<Record<string, unknown>>> | null
): PlanValidation;
export function mayRunLane(plan: Readonly<Record<string, unknown>> | null | undefined): boolean;
export function validateCandidate(
  candidate: Readonly<Record<string, unknown>>,
  laneRows: ReadonlyArray<Readonly<Record<string, unknown>>>
): PlanValidation;
export function validateCandidateSet(
  set: Readonly<Record<string, unknown>>,
  laneRows: ReadonlyArray<Readonly<Record<string, unknown>>>
): PlanValidation;
