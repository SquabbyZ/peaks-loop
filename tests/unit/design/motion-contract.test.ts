import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { MAX_SOURCE_BYTES } from '../../../src/services/design/file-cap.js';
import {
  checkMotionContract,
  readMotionContract,
  type MotionContractRead
} from '../../../src/services/design/motion-contract.js';
import {
  CATALOG_PATTERN_SLUGS,
  MOTION_PATTERNS
} from '../../../src/services/design/motion-patterns.js';
import type { DesignFinding } from '../../../src/services/design/source-scan/scan-file.js';

declareDimensions('tests/unit/design/motion-contract.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function designRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-motion-contract-'));
  roots.push(root);
  mkdirSync(join(root, 'design'), { recursive: true });
  return join(root, 'design');
}

function writeMotion(root: string, value: unknown): void {
  writeFileSync(join(root, 'motion.json'), JSON.stringify(value), 'utf8');
}

function read(root: string): MotionContractRead {
  return readMotionContract(root);
}

function okRoutes(readResult: MotionContractRead) {
  if (readResult.status !== 'ok') throw new Error(`expected ok, got ${readResult.status}`);
  return readResult.routes;
}

function codes(findings: readonly DesignFinding[]): string[] {
  return findings.map((finding) => finding.code);
}

const HEAVY_OK = {
  name: 'parallax-scrolling',
  heavy: true,
  fallback: 'static hero image with plain scroll',
  reducedMotion: 'static hero, no parallax'
};

describe('Scenario: behavior — design/motion.json four states', () => {
  it('when the file is absent, should be not-applicable', () => {
    // given: an adopted design root without a motion contract
    // when: the contract is read
    // then: it is not-applicable, not an empty pass
    expect(read(designRoot())).toEqual({ status: 'not-applicable' });
  });

  it('when a valid contract is present, should parse it and report no findings', () => {
    // given: a route with one heavy pattern that carries both safeguards
    // when: the contract is read and judged
    // then: it is ok and every rule passes
    const design = designRoot();
    writeMotion(design, { schemaVersion: 1, routes: { '/': [HEAVY_OK] } });
    const readResult = read(design);
    expect(readResult.status).toBe('ok');
    expect(checkMotionContract(okRoutes(readResult))).toEqual([]);
  });

  it('when an unknown field is declared, should keep the contract and warn', () => {
    // given: a contract with an extra top-level field and an extra entry field
    // when: the contract is read
    // then: it stays ok and names both unknown fields
    const design = designRoot();
    writeMotion(design, {
      schemaVersion: 1,
      budget: 1,
      routes: { '/': [{ ...HEAVY_OK, easing: 'linear' }] }
    });
    const readResult = read(design);
    expect(readResult.status).toBe('ok');
    if (readResult.status !== 'ok') return;
    expect(readResult.warnings).toEqual([
      "design/motion.json has an unknown field 'budget'; it is ignored",
      "pattern 'parallax-scrolling' on route '/' has an unknown field 'easing'; it is ignored"
    ]);
  });

  it('when the file exceeds the byte cap, should refuse it by name', () => {
    // given: a motion.json one byte over the shared design cap
    // when: the contract is read
    // then: the measured size is returned, not an empty contract
    const design = designRoot();
    writeFileSync(join(design, 'motion.json'), Buffer.alloc(MAX_SOURCE_BYTES + 1, 'x'));
    expect(read(design)).toEqual({ status: 'too-large', bytes: MAX_SOURCE_BYTES + 1 });
  });

  it('when the document is not readable, should be invalid with a reason', () => {
    // given: a motion.json whose routes is not an object, and a non-JSON file
    // when: each is read
    // then: each is invalid and the reason names the shape
    const design = designRoot();
    writeMotion(design, { routes: [] });
    const arrayRoutes = read(design);
    expect(arrayRoutes).toEqual({
      status: 'invalid',
      reason: 'routes is not an object of route -> patterns'
    });
    writeFileSync(join(design, 'motion.json'), '{not json', 'utf8');
    expect(read(design)).toEqual({ status: 'invalid', reason: 'the file is not valid JSON' });
  });
});

describe('Scenario: behavior — the five motion rules', () => {
  it('when one route stacks two heavy patterns, should fail stacking', () => {
    // given: a route with two heavy patterns, and a route with one
    // when: each is judged
    // then: the stacked route fails once and the single route passes
    const stacked = checkMotionContract([
      { route: '/a', entries: [HEAVY_OK, { ...HEAVY_OK, name: 'scrollytelling' }] }
    ]);
    expect(codes(stacked)).toEqual(['DESIGN_MOTION_STACKING']);
    expect(stacked[0]?.severity).toBe('fail');
    const single = checkMotionContract([{ route: '/a', entries: [HEAVY_OK] }]);
    expect(codes(single)).toEqual([]);
  });

  it('when a heavy pattern has no fallback, should fail fallback-missing', () => {
    // given: a heavy pattern with an empty fallback, and the same with one
    // when: each is judged
    // then: only the empty fallback fails
    const missing = checkMotionContract([
      { route: '/a', entries: [{ ...HEAVY_OK, fallback: '' }] }
    ]);
    expect(codes(missing)).toEqual(['DESIGN_MOTION_FALLBACK_MISSING']);
    expect(checkMotionContract([{ route: '/a', entries: [HEAVY_OK] }])).toEqual([]);
  });

  it('when a heavy pattern has no reduced-motion variant, should fail reduced-motion-missing', () => {
    // given: a heavy pattern with an empty reducedMotion, and the same with one
    // when: each is judged
    // then: only the empty variant fails
    const missing = checkMotionContract([
      { route: '/a', entries: [{ ...HEAVY_OK, reducedMotion: '  ' }] }
    ]);
    expect(codes(missing)).toEqual(['DESIGN_MOTION_REDUCED_MOTION_MISSING']);
    expect(checkMotionContract([{ route: '/a', entries: [HEAVY_OK] }])).toEqual([]);
  });

  it('when a red-line pattern lacks a risk and fallback, should fail the red line', () => {
    // given: a marquee (a catalog red line) without the recorded pair, and with both
    // when: each is judged
    // then: only the unaccepted one fails
    const bare = {
      name: 'marquee',
      heavy: false,
      fallback: '',
      reducedMotion: 'static text',
      acceptedRisk: ''
    };
    const missing = checkMotionContract([{ route: '/a', entries: [bare] }]);
    expect(codes(missing)).toEqual(['DESIGN_MOTION_RED_LINE']);
    const accepted = checkMotionContract([
      {
        route: '/a',
        entries: [
          {
            ...bare,
            fallback: 'static list of the same logos',
            acceptedRisk: 'accepted: the loop pauses on hover and on focus'
          }
        ]
      }
    ]);
    expect(accepted).toEqual([]);
  });

  it('when a pattern name is not in the catalog, should warn without failing', () => {
    // given: a declared pattern the catalog does not name
    // when: the route is judged
    // then: one unknown-pattern warning is reported and it is not a fail
    const unknown = checkMotionContract([
      {
        route: '/a',
        entries: [
          {
            name: 'made-up-motion',
            heavy: false,
            fallback: '',
            reducedMotion: ''
          }
        ]
      }
    ]);
    expect(codes(unknown)).toEqual(['DESIGN_MOTION_UNKNOWN_PATTERN']);
    expect(unknown[0]?.severity).toBe('warn');
  });
});

describe('Scenario: integration — the registry and the catalog are one list', () => {
  const catalog = readFileSync(
    join('skills', 'peaks-design', 'references', 'motion-pattern-catalog.md'),
    'utf8'
  );

  function catalogSlugs(): string[] {
    const lines = catalog.split(/\r?\n/);
    const start = lines.findIndex((line) => line.startsWith('## 1.'));
    const end = lines.findIndex((line) => line.startsWith('## Page-type recommendations'));
    const slugs: string[] = [];
    for (const line of lines.slice(start, end)) {
      if (!line.trim().startsWith('|')) continue;
      const cells = line.split('|').map((cell) => cell.trim());
      const first = cells[1];
      if (!first || first === 'Pattern' || first === 'Pattern/strategy') continue;
      if (/^-+$/.test(first)) continue;
      const base = first.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      slugs.push(
        base
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
      );
    }
    return slugs.sort();
  }

  it('when both lists are read, should name exactly the same patterns', () => {
    // given: the catalog's six pattern tables and the shipped registry
    // when: both name lists are derived
    // then: neither has an entry the other lacks
    const registry = MOTION_PATTERNS.map((pattern) => pattern.slug).sort();
    expect(registry).toEqual(catalogSlugs());
    expect([...CATALOG_PATTERN_SLUGS].sort()).toEqual(catalogSlugs());
  });

  it('when a registry pattern is flagged, should flag a pattern the catalog declares', () => {
    // given: the registry's heavy and red-line flags
    // when: each flagged pattern is looked up in the catalog list
    // then: it is a catalog pattern, so no flag names an invented slug
    const known = new Set<string>(CATALOG_PATTERN_SLUGS);
    for (const pattern of MOTION_PATTERNS) {
      if (pattern.heavy || pattern.redLine)
        expect(known.has(pattern.slug), pattern.slug).toBe(true);
    }
    expect(
      MOTION_PATTERNS.filter((pattern) => pattern.redLine).map((pattern) => pattern.slug)
    ).toEqual([
      'scroll-hijacking',
      'video-scrubbing',
      'image-sequence-scrubbing',
      'marquee',
      'carousel-slider'
    ]);
  });
});
