/**
 * The pure summarizer for the measured DOM facts: contrast counts, type facts,
 * the 4px spacing ladder and alignment edges. Absent facts become named
 * `unmeasured` notes; nothing is reported as a zero that was never measured.
 */
/* eslint-disable no-magic-numbers -- the sample cap and the failure-sample cap are declared bounds. */
import {
  contrastRatio,
  parseCssColor,
  requiredContrastRatio,
  WCAG_NORMAL
} from './dom-measure-contrast.js';
import {
  SPACING_LADDER_NAME,
  SPACING_LADDER_PX,
  type AlignmentFacts,
  type ContrastFacts,
  type ContrastPair,
  type DomMeasureMeta,
  type DomMeasurement,
  type RawDomMeasure,
  type RawSpacingCount,
  type RawTextPair,
  type SpacingFacts,
  type TypeFacts
} from './dom-measure-model.js';

const FAILURE_SAMPLES = 10;
const MAX_ALIGNMENT_EDGES = 20;
const MAX_TEXT_ELEMENTS = 400;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function distinct(values: readonly number[]): number[] {
  return [...new Set(values.map(round2))].sort((a, b) => a - b);
}

function modeSize(sizes: readonly number[]): number | null {
  const counts = new Map<number, number>();
  for (const size of sizes) counts.set(size, (counts.get(size) ?? 0) + 1);
  let chosen: number | null = null;
  let chosenCount = 0;
  for (const [size, count] of counts) {
    if (count > chosenCount || (count === chosenCount && (chosen === null || size < chosen))) {
      chosen = size;
      chosenCount = count;
    }
  }
  return chosen;
}

function ratioOf(pair: RawTextPair): ContrastPair | null {
  const foreground = parseCssColor(pair.color);
  const background = parseCssColor(pair.background);
  if (foreground === null || background === null) return null;
  const ratio = contrastRatio(foreground, background);
  if (ratio === null) return null;
  const required = requiredContrastRatio(pair.fontSize, pair.fontWeight);
  return {
    selector: pair.selector,
    text: pair.text,
    color: pair.color,
    background: pair.background,
    fontSize: pair.fontSize,
    fontWeight: pair.fontWeight,
    ratio: round2(ratio),
    required,
    passes: ratio + Number.EPSILON >= required
  };
}

function summarizeContrast(text: readonly RawTextPair[]): ContrastFacts {
  const failures: ContrastPair[] = [];
  let pairs = 0;
  let normalPairs = 0;
  let largePairs = 0;
  let unmeasurable = 0;
  for (const item of text) {
    const pair = ratioOf(item);
    if (pair === null) {
      unmeasurable += 1;
      continue;
    }
    pairs += 1;
    if (pair.required === WCAG_NORMAL) normalPairs += 1;
    else largePairs += 1;
    if (!pair.passes) failures.push(pair);
  }
  failures.sort((a, b) => a.ratio - b.ratio);
  return {
    pairs,
    failures: failures.length,
    normalPairs,
    largePairs,
    unmeasurable,
    samples: failures.slice(0, FAILURE_SAMPLES)
  };
}

function summarizeType(text: readonly RawTextPair[]): TypeFacts {
  const sizes = text.map((item) => item.fontSize);
  return {
    sizes: distinct(sizes),
    weights: distinct(text.map((item) => item.fontWeight)),
    lineHeights: distinct(
      text.map((item) => item.lineHeight).filter((value): value is number => value !== null)
    ),
    bodySize: modeSize(sizes),
    minSize: sizes.length === 0 ? null : Math.min(...sizes),
    sampled: text.length
  };
}

function onLadder(value: number): boolean {
  return Number.isInteger(value) && value % SPACING_LADDER_PX === 0;
}

function summarizeSpacing(spacing: readonly RawSpacingCount[]): SpacingFacts {
  const measured = spacing.filter((item) => Number.isFinite(item.value) && item.value > 0);
  const values = distinct(measured.map((item) => item.value));
  const offScale = values.filter((value) => !onLadder(value));
  const offScaleSites = measured
    .filter((item) => !onLadder(item.value))
    .reduce((sum, item) => sum + item.count, 0);
  return {
    ladderName: SPACING_LADDER_NAME,
    ladderPx: SPACING_LADDER_PX,
    values,
    offScale,
    offScaleSites
  };
}

function summarizeAlignment(leftEdges: number[] | null): AlignmentFacts {
  if (leftEdges === null || leftEdges.length === 0) {
    return { measured: false, distinctLeftEdges: 0, leftEdges: [] };
  }
  const edges = distinct(leftEdges);
  return {
    measured: true,
    distinctLeftEdges: edges.length,
    leftEdges: edges.slice(0, MAX_ALIGNMENT_EDGES)
  };
}

function noteUnmeasured(measurement: Omit<DomMeasurement, 'unmeasured'>): string[] {
  const notes: string[] = [];
  if (measurement.type.sampled === 0) notes.push('No visible text elements were sampled.');
  if (measurement.contrast.unmeasurable > 0) {
    notes.push(
      `${measurement.contrast.unmeasurable} text pair(s) had an unreadable colour and were not scored.`
    );
  }
  if (measurement.type.lineHeights.length === 0) notes.push('No numeric line-height was reported.');
  if (measurement.spacing.values.length === 0) {
    notes.push('No non-zero margin, padding or gap was found.');
  }
  if (!measurement.alignment.measured) {
    notes.push('Alignment was not measured: no card/section-level elements were found.');
  }
  return notes;
}

/** Turn the raw evaluate result into the measured block the report carries. */
export function summarizeDomMeasure(raw: RawDomMeasure, meta: DomMeasureMeta): DomMeasurement {
  const text = raw.text.filter((item) => item.text.trim().length > 0).slice(0, MAX_TEXT_ELEMENTS);
  const base: Omit<DomMeasurement, 'unmeasured'> = {
    url: meta.url,
    viewport: meta.viewport,
    elements: raw.elements,
    contrast: summarizeContrast(text),
    type: summarizeType(text),
    spacing: summarizeSpacing(raw.spacing),
    alignment: summarizeAlignment(raw.leftEdges)
  };
  return { ...base, unmeasured: noteUnmeasured(base) };
}
