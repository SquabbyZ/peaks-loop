export interface UsageEvent {
  v: number;
  at: string | number;
  lane: string;
  kind: 'explicit' | 'plan-confirmed';
}

export interface LaneRank {
  laneId: string;
  score: number;
  explicitCount: number;
  planCount: number;
}

export interface RankLanesInput {
  events?: ReadonlyArray<unknown> | null;
  laneIds?: ReadonlyArray<string> | null;
  now?: string | number;
}

export const USAGE_SCHEMA_VERSION: number;
export const USAGE_HALF_LIFE_DAYS: number;
export const USAGE_MAX_AGE_DAYS: number;
export const EXPLICIT_WEIGHT: number;
export const PLAN_WEIGHT: number;

export function isUsageEvent(value: unknown): value is UsageEvent;
export function parseUsageLines(text: string): UsageEvent[];
export function rankLanes(input?: RankLanesInput): LaneRank[];
