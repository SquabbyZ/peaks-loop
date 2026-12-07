/**
 * The compact-progress segment of the status line.
 *
 * Compact state REPLACES the skill content while active (`kind !== 'none'`).
 * The renderer lays out `<stage-glyph> <bar> <label>[ · <before>%][ → <after>%]`.
 * `armed` is the one exception: it renders WITHOUT the bar, because a bar is a
 * progress claim and a registered-but-unfired trigger has no progress.
 */

import type { CompactStatuslineState } from '../compact-statusline/compact-statusline-service.js';
import type { CompactLifecycleStage } from '../compact-statusline/compact-lifecycle-store.js';
import { AUTO_COMPACT_RED_LINE_RATIO } from '../context/auto-compact-types.js';
import type { StatusPalette } from './statusline-palette.js';

const COMPACT_BAR_WIDTH = 8;
const BAR_HALF = COMPACT_BAR_WIDTH / 2;
const BAR_THREE_QUARTERS = COMPACT_BAR_WIDTH - 2;
const PREPARING_CELLS = 2;
const QUEUED_CELLS = 0;

function renderCompactBar(filledCells: number, palette: StatusPalette): string {
  const filled = palette.barFilled.repeat(filledCells);
  const empty = palette.barEmpty.repeat(COMPACT_BAR_WIDTH - filledCells);
  return `[${filled}${empty}]`;
}

function formatRatio(value: number): string {
  // Brief ratio labels use 2-decimal precision: 0.87 → "87%".
  return `${Math.round(value * 100)}%`;
}

/** ` · <before>%` when a trigger ratio is recorded, else the empty string. */
function renderRatioSuffix(state: CompactStatuslineState, palette: StatusPalette): string {
  return typeof state.triggerRatio === 'number'
    ? `${palette.inlineSeparator}${formatRatio(state.triggerRatio)}`
    : '';
}

interface StageSpec {
  readonly glyph: string;
  readonly filledCells: number;
  readonly label: string;
}

function renderStageSegment(
  state: CompactStatuslineState,
  palette: StatusPalette,
  stage: StageSpec
): string {
  return `${stage.glyph} ${renderCompactBar(stage.filledCells, palette)} ${stage.label}${renderRatioSuffix(state, palette)}`;
}

function renderInFlightCompact(state: CompactStatuslineState, palette: StatusPalette): string {
  switch (state.kind) {
    case 'queued':
      return renderStageSegment(state, palette, {
        glyph: palette.compact.queued,
        filledCells: QUEUED_CELLS,
        label: 'queued'
      });
    case 'preparing':
      return renderStageSegment(state, palette, {
        glyph: palette.compact.preparing,
        filledCells: PREPARING_CELLS,
        label: 'preparing'
      });
    default:
      return renderStageSegment(state, palette, {
        glyph: palette.compact.compacting,
        filledCells: BAR_HALF,
        label: 'compacting'
      });
  }
}

function filledCellsForFailedStage(stage: CompactLifecycleStage | undefined): number {
  const failedAt = stage ?? 'compacting';
  if (failedAt === 'queued') return QUEUED_CELLS;
  if (failedAt === 'preparing') return PREPARING_CELLS;
  if (failedAt === 'compacting') return BAR_HALF;
  return BAR_THREE_QUARTERS;
}

function renderCompletedSuffix(state: CompactStatuslineState, palette: StatusPalette): string {
  const before =
    typeof state.triggerRatio === 'number'
      ? `${palette.inlineSeparator}${formatRatio(state.triggerRatio)}`
      : '';
  const after =
    typeof state.afterRatio === 'number'
      ? typeof state.triggerRatio === 'number'
        ? ` ${palette.ratioArrow} ${formatRatio(state.afterRatio)}`
        : `${palette.inlineSeparator}${formatRatio(state.afterRatio)}`
      : '';
  return `${before}${after}`;
}

function renderTerminalCompact(state: CompactStatuslineState, palette: StatusPalette): string {
  switch (state.kind) {
    case 'armed':
      return `${palette.compact.armed} armed${renderRatioSuffix(state, palette)}${palette.inlineSeparator}fires at ${formatRatio(
        AUTO_COMPACT_RED_LINE_RATIO
      )}`;
    case 'verifying':
      return `${palette.compact.verifying} ${renderCompactBar(BAR_THREE_QUARTERS, palette)} verifying`;
    case 'completed':
      return `${palette.compact.completed} ${renderCompactBar(COMPACT_BAR_WIDTH, palette)} compacted${renderCompletedSuffix(state, palette)}`;
    case 'failed': {
      const failedAt = state.failedAt ?? 'compacting';
      return `${palette.compact.failed} ${renderCompactBar(filledCellsForFailedStage(state.failedAt), palette)} compact failed${palette.inlineSeparator}${failedAt}`;
    }
    case 'stalled':
      return `${palette.compact.compacting} ${renderCompactBar(state.filledCells, palette)} stalled`;
    default: {
      const detail = state.detail ?? 'lifecycle record malformed';
      return `${palette.warning} ${detail}`;
    }
  }
}

export function renderCompact(state: CompactStatuslineState, palette: StatusPalette): string {
  switch (state.kind) {
    case 'none':
      return '';
    case 'queued':
    case 'preparing':
    case 'compacting':
      return renderInFlightCompact(state, palette);
    default:
      return renderTerminalCompact(state, palette);
  }
}
