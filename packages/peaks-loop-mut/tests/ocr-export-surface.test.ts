// packages/peaks-loop-mut/tests/ocr-export-surface.test.ts
//
// The migrated OCR family is exported from the package root so the main repo's
// old paths can be thin `export * from 'peaks-loop-mut'` shims.

import { describe, expect, it } from 'vitest';

import * as pkg from '../src/index.js';

describe('Scenario: behavior — migrated OCR public surface', () => {
  it('when imported from the package root, should expose the OCR routing and delegate APIs', () => {
    // given: the package root module namespace
    // when: the OCR exports are inspected
    // then: routing, delegation, record and acquire entry points are all present
    expect(typeof pkg.languageForPath).toBe('function');
    expect(typeof pkg.parseLanguageSelection).toBe('function');
    expect(typeof pkg.buildDelegatePacket).toBe('function');
    expect(typeof pkg.collectDelegatePacket).toBe('function');
    expect(typeof pkg.parseEnvelope).toBe('function');
    expect(typeof pkg.recordDelegateFindings).toBe('function');
    expect(typeof pkg.detectOcr18).toBe('function');
    expect(typeof pkg.acquireOcr18).toBe('function');
    expect(pkg.OCR_18_PACKAGE).toBe('@alibaba-group/open-code-review@1.14.9');
  });

  it('when routing a path or parsing a selector, should use the single package implementation', () => {
    // given: a TypeScript path and a language selector
    // when: the moved routing helpers run
    // then: they return the expected routing and selection
    expect(pkg.languageForPath('src/a.ts')).toBe('typescript');
    expect(pkg.languageForPath('README.md')).toBeNull();
    expect(pkg.parseLanguageSelection('ts,go')).toEqual({
      auto: false,
      languages: ['typescript', 'go']
    });
    expect(pkg.OCR_18_ALLOWLIST_V1_14_9).toContain('.ts');
  });
});
