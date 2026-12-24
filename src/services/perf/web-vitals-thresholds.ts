/**
 * Official Core Web Vitals rating thresholds and names.
 *
 * Values mirror `web-vitals@6.2.3` (LCP [2500, 4000] ms, INP [200, 500] ms,
 * CLS [0.1, 0.25], FCP [1800, 3000] ms, TTFB [800, 1800] ms). A value equal to
 * the first threshold is still "good"; only values above it are downgraded.
 */

/* eslint-disable no-magic-numbers -- Web Vitals rating thresholds are protocol constants */

export const WEB_VITAL_NAMES = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const;

export type WebVitalName = (typeof WEB_VITAL_NAMES)[number];
export type WebVitalRating = 'good' | 'needs-improvement' | 'poor';
export type WebVitalUnit = 'ms' | 'score';

export interface WebVitalThreshold {
  readonly unit: WebVitalUnit;
  readonly goodMax: number;
  readonly needsImprovementMax: number;
}

export const WEB_VITAL_THRESHOLDS: Readonly<Record<WebVitalName, WebVitalThreshold>> = {
  LCP: { unit: 'ms', goodMax: 2500, needsImprovementMax: 4000 },
  INP: { unit: 'ms', goodMax: 200, needsImprovementMax: 500 },
  CLS: { unit: 'score', goodMax: 0.1, needsImprovementMax: 0.25 },
  FCP: { unit: 'ms', goodMax: 1800, needsImprovementMax: 3000 },
  TTFB: { unit: 'ms', goodMax: 800, needsImprovementMax: 1800 }
};

/** True when `value` is one of the five web-vitals metric names. */
export function isWebVitalName(value: string): value is WebVitalName {
  return (WEB_VITAL_NAMES as readonly string[]).includes(value);
}

/** Rate one metric value with the official two-threshold scale. */
export function ratingForVital(name: WebVitalName, value: number): WebVitalRating {
  const threshold = WEB_VITAL_THRESHOLDS[name];
  if (value <= threshold.goodMax) return 'good';
  if (value <= threshold.needsImprovementMax) return 'needs-improvement';
  return 'poor';
}
