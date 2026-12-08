export interface LaneRow {
  laneId: string;
  tier: string;
  oneLine: string;
  input: string;
  output: string;
  acceptanceGate: string;
  humanConfirmation: string;
  source: string;
  [column: string]: string;
}

export interface LaneValidationError {
  code: string;
  message: string;
}

export interface LaneValidation {
  ok: boolean;
  errors: LaneValidationError[];
}

export interface UnknownLaneRefusal {
  ok: false;
  code: 'UNKNOWN_LANE';
  laneId: string;
  message: string;
}

export const REQUIRED_LANES: readonly string[];
export const LANE_COLUMNS: readonly string[];
export const LANE_TIER: string;

export function parseLanePool(markdown: string): LaneRow[];
export function digestLanePool(rows: ReadonlyArray<Readonly<Record<string, unknown>>>): string;
export function findLane(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  laneId: string
): LaneRow | null;
export function nearestLaneIds(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  laneId: string,
  limit?: number
): string[];
export function refuseUnknownLane(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  laneId: string
): UnknownLaneRefusal;
export function validateLanePool(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>
): LaneValidation;
