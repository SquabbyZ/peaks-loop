export interface PresentationValidationError {
  code: string;
  message: string;
}

export interface PresentationValidation {
  ok: boolean;
  errors: PresentationValidationError[];
}

export interface Picker {
  multiSelect: boolean;
  maxOptions: number;
  options: string[];
  overflow: string[];
  allLabels: string[];
}

export interface KeepRevertPicker {
  multiSelect: boolean;
  options: string[];
}

export const DIMENSION_LABELS: Readonly<Record<string, string>>;
export const CARD_SECTIONS: ReadonlyArray<readonly [string, string]>;
export const PICKER_MAX_OPTIONS: number;
export const METHOD_LINE_PREFIX: string;
export const KEEP_CHOICE_LABEL: string;
export const REVERT_CHOICE_LABEL: string;

export function optionLabelProblem(label: string): string | null;
export function validateOptionLabels(labels: readonly string[]): PresentationValidation;
export function buildPicker(labels: readonly string[]): Picker;
export function labelsInDimensionOrder(): string[];
export function renderCardLines(candidate: Readonly<Record<string, unknown>>): string[];
export function renderCards(
  candidates: ReadonlyArray<Readonly<Record<string, unknown>>>
): string[];
export function validateLabels(): PresentationValidation;
export function renderNodeMethodLine(
  node: Readonly<Record<string, unknown>>,
  cardRows: ReadonlyArray<Readonly<Record<string, unknown>>> | null
): string;
export function validateMethodLine(
  line: string,
  cardRows: ReadonlyArray<Readonly<Record<string, unknown>>> | null
): PresentationValidation;
export function buildKeepRevertPicker(): KeepRevertPicker;
export function validateKeepRevertLabels(): PresentationValidation;
