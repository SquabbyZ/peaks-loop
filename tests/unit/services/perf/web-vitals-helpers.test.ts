// tests/unit/services/perf/web-vitals-helpers.test.ts
//
// Web Vitals helpers: official rating thresholds, reporter snippet generation,
// field-record summary (p75) and the injected browser collector.
// Dimensions covered: behavior, integration, render.
// Dimensions omitted: a11y (no interactive surface or exit code at this layer).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  VITALS_INIT_SCRIPT,
  readVitals
} from '../../../../src/services/web/browser-session-vitals.js';
import {
  readWebVitalsIifeSource,
  readWebVitalsPackageVersion
} from '../../../../src/services/web/web-vitals-package.js';
import {
  WebVitalsSnippetError,
  normalizeWebVitalsEndpoint,
  normalizeWebVitalsFormat,
  normalizeWebVitalsSampleRate,
  renderWebVitalsSnippet
} from '../../../../src/services/perf/web-vitals-snippet.js';
import {
  WebVitalsSummaryError,
  parseWebVitalsRecords,
  summarizeWebVitalsRecords
} from '../../../../src/services/perf/web-vitals-summary.js';
import {
  ratingForVital,
  WEB_VITAL_THRESHOLDS
} from '../../../../src/services/perf/web-vitals-thresholds.js';

declareDimensions(
  'tests/unit/services/perf/web-vitals-helpers.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'pure helpers; CLI exit codes and envelopes live in the CLI test' }]
);

describe('(behavior) rating thresholds and input normalization', () => {
  it('when values sit on the official boundaries, should rate them by web-vitals thresholds', () => {
    // given: values at and around the official LCP, INP and CLS thresholds
    // when: each value is rated
    // then: values at goodMax stay good and only values above it downgrade
    expect(ratingForVital('LCP', 2500)).toBe('good');
    expect(ratingForVital('LCP', 2501)).toBe('needs-improvement');
    expect(ratingForVital('LCP', 4000)).toBe('needs-improvement');
    expect(ratingForVital('LCP', 4001)).toBe('poor');
    expect(ratingForVital('INP', 200)).toBe('good');
    expect(ratingForVital('INP', 500)).toBe('needs-improvement');
    expect(ratingForVital('INP', 501)).toBe('poor');
    expect(ratingForVital('CLS', 0.1)).toBe('good');
    expect(ratingForVital('CLS', 0.25)).toBe('needs-improvement');
    expect(ratingForVital('CLS', 0.26)).toBe('poor');
    expect(WEB_VITAL_THRESHOLDS.CLS.unit).toBe('score');
  });

  it('when an endpoint is relative or https, should normalize it and reject unsafe forms', () => {
    // given: one relative path, one https URL, and several unsafe endpoint forms
    // when: normalization runs
    // then: safe forms pass and unsafe forms throw VITALS_ENDPOINT_INVALID
    expect(normalizeWebVitalsEndpoint('/api/vitals')).toBe('/api/vitals');
    expect(normalizeWebVitalsEndpoint('https://example.test/collect')).toBe(
      'https://example.test/collect'
    );
    for (const bad of [
      '',
      '//example.test/vitals',
      'javascript:alert(1)',
      'https://user:pass@example.test/v',
      'not a url'
    ]) {
      expect(() => normalizeWebVitalsEndpoint(bad)).toThrow(WebVitalsSnippetError);
    }
  });

  it('when sample rate or format is invalid, should reject with a typed error', () => {
    // given: out-of-range rates and an unknown format
    // when: normalization runs
    // then: each invalid value throws the matching error code
    expect(() => normalizeWebVitalsSampleRate(-1)).toThrow(/0 to 100/);
    expect(() => normalizeWebVitalsSampleRate(101)).toThrow(/0 to 100/);
    expect(() => normalizeWebVitalsSampleRate(12.5)).toThrow(/0 to 100/);
    expect(() => normalizeWebVitalsFormat('umd')).toThrow(/module.*iife/);
    expect(normalizeWebVitalsSampleRate(20)).toBe(20);
  });
});

describe('(render) reporter snippet generation', () => {
  it('when module format is requested, should import web-vitals and report five metrics', () => {
    // given: a relative endpoint and a 20 percent sample rate
    // when: the module snippet is rendered
    // then: it imports the five handlers and uses beacon fallback with keepalive
    const snippet = renderWebVitalsSnippet({
      endpoint: '/api/vitals',
      format: 'module',
      sampleRate: 20
    });
    expect(snippet).toContain("import { onCLS, onFCP, onINP, onLCP, onTTFB } from 'web-vitals';");
    expect(snippet).toContain('const ENDPOINT = "/api/vitals";');
    expect(snippet).toContain('const SAMPLE_RATE = 20;');
    expect(snippet).toContain('navigator.sendBeacon');
    expect(snippet).toContain('keepalive: true');
    expect(snippet).toContain('onLCP(report);');
    expect(snippet).toContain('onTTFB(report);');
  });

  it('when iife format is requested, should embed the installed web-vitals bundle', () => {
    // given: an absolute https endpoint and the iife format
    // when: the snippet is rendered
    // then: it embeds the package IIFE and does not emit an import statement
    const snippet = renderWebVitalsSnippet({
      endpoint: 'https://example.test/vitals',
      format: 'iife',
      sampleRate: 100
    });
    expect(snippet).toContain('var webVitals=');
    expect(snippet).toContain('const { onCLS, onFCP, onINP, onLCP, onTTFB } = webVitals;');
    expect(snippet).not.toContain("from 'web-vitals'");
    expect(snippet.length).toBeGreaterThan(readWebVitalsIifeSource().length);
  });
});

describe('(integration) package assets and collector', () => {
  it('when the package is installed, should read a semver version and browser bundle', () => {
    // given: the production web-vitals dependency is installed
    // when: package metadata and the browser bundle are read
    // then: the version is semver and the bundle exposes the global namespace
    expect(readWebVitalsPackageVersion()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(readWebVitalsIifeSource()).toContain('webVitals');
  });

  it('when the init script is built, should register web-vitals observers before collection', () => {
    // given: the injected browser init script
    // when: it is inspected
    // then: it carries the official LCP/CLS/INP observers and the bounded reader still works
    expect(VITALS_INIT_SCRIPT).toContain('webVitals.onLCP');
    expect(VITALS_INIT_SCRIPT).toContain('webVitals.onCLS');
    expect(VITALS_INIT_SCRIPT).toContain('webVitals.onINP');
    expect(readVitals({ lcp: 12.5, cls: 0.02, inp: null })).toEqual({
      lcp: 12.5,
      cls: 0.02,
      inp: null
    });
  });
});

describe('(behavior) field record parsing and p75 summary', () => {
  it('when JSON array, JSONL and single object inputs are parsed, should normalize metric names', () => {
    // given: three accepted input shapes with mixed-case names
    // when: records are parsed
    // then: each shape yields validated records with uppercase names
    const fromArray = parseWebVitalsRecords(
      '[{"name":"lcp","value":2500},{"name":"CLS","value":0.1}]'
    );
    const fromLines = parseWebVitalsRecords(
      '{"name":"INP","value":180}\n{"name":"inp","value":220}'
    );
    const fromSingle = parseWebVitalsRecords('{"name":"TTFB","value":600}');
    expect(fromArray).toEqual([
      { name: 'LCP', value: 2500 },
      { name: 'CLS', value: 0.1 }
    ]);
    expect(fromLines.filter((record) => record.name === 'INP')).toHaveLength(2);
    expect(fromSingle).toEqual([{ name: 'TTFB', value: 600 }]);
  });

  it('when records are summarized, should compute nearest-rank p75 and official rating', () => {
    // given: four LCP values, two CLS values and one INP value
    // when: the records are summarized
    // then: p75 uses ceil(0.75*n) and missing metrics are listed explicitly
    const records = parseWebVitalsRecords(
      JSON.stringify([
        { name: 'LCP', value: 5000 },
        { name: 'LCP', value: 1000 },
        { name: 'LCP', value: 3000 },
        { name: 'LCP', value: 2000 },
        { name: 'CLS', value: 0.2 },
        { name: 'CLS', value: 0.05 },
        { name: 'INP', value: 150 }
      ])
    );
    const summary = summarizeWebVitalsRecords(records);
    expect(summary.totalRecords).toBe(7);
    expect(summary.metrics.find((metric) => metric.name === 'LCP')).toMatchObject({
      count: 4,
      p75: 3000,
      rating: 'needs-improvement'
    });
    expect(summary.metrics.find((metric) => metric.name === 'INP')).toMatchObject({
      count: 1,
      p75: 150,
      rating: 'good'
    });
    expect(summary.metrics.find((metric) => metric.name === 'CLS')).toMatchObject({
      p75: 0.2,
      rating: 'needs-improvement'
    });
    expect(summary.missingMetrics).toEqual(['FCP', 'TTFB']);
  });

  it('when input contains invalid JSON, unknown metrics or bad values, should reject explicitly', () => {
    // given: malformed and out-of-contract inputs
    // when: parsing or summarizing runs
    // then: typed WebVitalsSummaryError is thrown instead of silently dropping rows
    expect(() => parseWebVitalsRecords('')).toThrow(WebVitalsSummaryError);
    expect(() => parseWebVitalsRecords('{bad')).toThrow(/invalid JSON on line 1/);
    expect(() => parseWebVitalsRecords('[{"name":"XYZ","value":1}]')).toThrow(/unknown metric/);
    expect(() => parseWebVitalsRecords('[{"name":"LCP","value":-1}]')).toThrow(
      /non-negative numeric value/
    );
    expect(() => summarizeWebVitalsRecords([])).toThrow(/no metric records/);
  });
});
