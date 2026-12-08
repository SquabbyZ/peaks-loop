export interface MethodCardRow {
  cardId: string;
  kind: string;
  version: string;
  lanes: string;
  oneLine: string;
  method: string;
  signal: string;
  tuning: string;
  source: string;
  [column: string]: string;
}

export interface CardValidationError {
  code: string;
  message: string;
}

export interface CardValidation {
  ok: boolean;
  errors: CardValidationError[];
}

export interface MethodCardOptions {
  laneIds?: readonly string[];
  sourceExists?: (source: string) => boolean;
}

export const CARD_KINDS: readonly string[];
export const CARD_COLUMNS: readonly string[];
export const SYSTEMIC_CARD_IDS: readonly string[];
export const OBSERVABILITY_CATEGORIES: readonly string[];

export function parseMethodCards(markdown: string): MethodCardRow[];
export function digestMethodCards(rows: ReadonlyArray<Readonly<Record<string, unknown>>>): string;
export function findCard(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  cardId: string
): MethodCardRow | null;
export function lanesOf(row: Readonly<Record<string, unknown>>): string[];
export function cardsForLane(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  laneId: string
): MethodCardRow[];
export function annotationSetForLane(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  laneId: string
): string[];
export function validateMethodCards(
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  options?: MethodCardOptions
): CardValidation;
export function validateAnnotations(
  ids: readonly string[],
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>
): CardValidation;
