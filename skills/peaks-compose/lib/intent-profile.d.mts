export type SourceKind = 'conversation' | 'material' | 'runtime-artifact';

export interface SourceRow {
  kind: SourceKind;
  pointer: string;
  digest: string;
}

export interface FieldRow {
  value: unknown;
  sourceKind: SourceKind;
  sourcePointer: string;
  recordedAt: string;
}

export interface HistoryRow {
  version: number;
  changedAt: string;
  reason: string;
  fromState: string;
  toState: string;
}

export interface IntentProfile {
  [key: string]: unknown;
  schemaVersion: number;
  rid: string;
  sessionId: string;
  version: number;
  state: string;
  updatedAt: string;
  sources: SourceRow[];
  fields: Record<string, FieldRow | FieldRow[] | undefined>;
  laneHints: string[];
  confidence: string;
  history: HistoryRow[];
}

export interface IntentValidationError {
  code: string;
  message: string;
}

export interface IntentValidation {
  ok: boolean;
  errors: IntentValidationError[];
}

export interface ProfileChange {
  changedAt: string;
  reason: string;
  state?: string;
  fields?: Record<string, FieldRow | FieldRow[] | undefined>;
}

export interface PointerOptions {
  sessionId?: string;
  rid?: string;
  sourceKind?: string;
}

export interface AmbiguousReading {
  field: string;
  value: unknown;
  sourceKind: string;
}

export const SOURCE_KINDS: readonly SourceKind[];
export const PRECEDENCE: Readonly<Record<string, number>>;
export const INTENT_STATES: readonly string[];
export const FIELD_NAMES: readonly string[];
export const REQUIRED_FIELDS: readonly string[];
export const CONFIDENCE_LEVELS: readonly string[];
export const FORBIDDEN_POINTER_PREFIXES: readonly string[];
export const ALLOWED_RUNTIME_SUBDIRS: readonly string[];

export function sourcePointerProblem(pointer: string, options?: PointerOptions): string | null;
export function rowsOf(fields: unknown, name: string): Array<Record<string, unknown>>;
export function winningRow(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>
): Record<string, unknown> | null;
export function effectiveValue(fields: Readonly<Record<string, unknown>>, name: string): unknown;
export function hasValue(fields: Readonly<Record<string, unknown>>, name: string): boolean;
export function intentProfilePath(sessionId: string, rid: string): string;
export function deriveIntentState(
  profile: Readonly<Record<string, unknown>>,
  laneIds?: readonly string[]
): string;
export function ambiguousReadings(
  profile: Readonly<Record<string, unknown>>
): AmbiguousReading[];
export function appendVersion(
  profile: Readonly<Record<string, unknown>>,
  change: ProfileChange
): IntentProfile;
export function validateIntentProfile(
  profile: Readonly<Record<string, unknown>>,
  laneIds?: readonly string[]
): IntentValidation;
