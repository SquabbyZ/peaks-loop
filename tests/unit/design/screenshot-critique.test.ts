// tests/unit/design/screenshot-critique.test.ts
//
// Schema v2 of the advisory design critique: the review is judged, the score is
// deterministic, and the report is one readable screen. Every malformed review is
// blocked with a stable code — a score is never invented.
//
// Dimensions covered:
//   - behavior:    parse/validate/score/top-findings on real temp files
//   - integration: real PNG headers and the shared screenshot inventory caps
//   - render:      the Markdown report and its written path
//   - a11y:        the blocked failure carries a sentence and a stable code
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  DIRECTIONS,
  FINDINGS,
  RUBRIC,
  nonFrontendRoot,
  reviewDocument,
  reviewImage,
  sha256Of,
  writeReview,
  writeScreenshot
} from './_critique-fixture.js';
import {
  buildDesignCritique,
  SCREENSHOT_CRITIQUE_CODES,
  type CritiqueFailure,
  type DesignCritiqueBuild
} from '../../../src/services/design/screenshot-critique.js';
import {
  renderCritiqueReport,
  writeCritiqueReport
} from '../../../src/services/design/screenshot-critique-report.js';
import { renderCritiqueHtml } from '../../../src/services/design/screenshot-critique-html.js';

declareDimensions('tests/unit/design/screenshot-critique.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = nonFrontendRoot();
  roots.push(root);
  return root;
}

function okBuild(built: DesignCritiqueBuild): Extract<DesignCritiqueBuild, { ok: true }> {
  if (!built.ok) throw new Error(`expected an ok build, got ${built.failure.code}`);
  return built;
}

function failureOf(built: DesignCritiqueBuild): CritiqueFailure {
  if (built.ok) throw new Error('expected the critique to block, but it succeeded');
  return built.failure;
}

function expectBlocked(
  root: string,
  screenshots: readonly string[],
  body: unknown,
  code: string
): void {
  const review = writeReview(root, body);
  const built = buildDesignCritique({ projectRoot: root, screenshots, review });
  expect(failureOf(built).code).toBe(code);
}

const FIXED_NOW = (): Date => new Date('2026-12-06T00:00:00Z');

describe('Scenario: behavior — the weighted score is deterministic', () => {
  it('when the review matches the screenshot, should compute the b2b-workbench total', () => {
    // given: one inspected PNG and a review naming its sha256
    // when: the critique builds
    // then: the total is 43 and the ninety line is not reached
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(
      root,
      reviewDocument([reviewImage({ path: rel, sha256: sha256Of(root, rel) })])
    );
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    expect(built.score.total).toBe(43);
    expect(built.score.ninety).toBe(false);
    expect(built.score.preset).toBe('b2b-workbench');
    expect(built.score.dimensions).toEqual(RUBRIC);
  });

  it('when the marketing preset is declared, should weight type and color higher', () => {
    // given: the same rubric under the marketing preset
    // when: the critique builds
    // then: the total is 46, different from the workbench preset
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(
      root,
      reviewDocument([reviewImage({ path: rel })], { preset: 'marketing' })
    );
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    expect(built.score.preset).toBe('marketing');
    expect(built.score.total).toBe(46);
  });

  it('when two screenshots disagree, should take the floor per dimension', () => {
    // given: two screenshots whose second view scores hierarchy 1
    // when: the critique builds
    // then: the floor is 1 and the total drops to 39
    const root = makeRoot();
    const low = writeScreenshot(root, 'phone.png');
    const high = writeScreenshot(root, 'desktop.png', 8, 6);
    const review = writeReview(
      root,
      reviewDocument([
        reviewImage({ path: high }),
        reviewImage({ path: low, rubric: { ...RUBRIC, hierarchy: 1 } })
      ])
    );
    const built = okBuild(
      buildDesignCritique({ projectRoot: root, screenshots: [high, low], review })
    );
    expect(built.score.dimensions.hierarchy).toBe(1);
    expect(built.score.total).toBe(39);
  });

  it('when findings are out of order, should rank by weight times gap then dimension order', () => {
    // given: findings recorded in an arbitrary order
    // when: the critique builds
    // then: hierarchy, spacing and density lead; accessibility trails
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    expect(built.score.topFindings.map((finding) => finding.dimension)).toEqual([
      'hierarchy',
      'spacing',
      'density'
    ]);
    expect(built.score.topFindings[0]?.priority).toBe(60);
  });
});

describe('Scenario: behavior — malformed reviews are blocked with stable codes', () => {
  it('when schemaVersion is not 2, should block with the schema code', () => {
    // given: a v1 document and one screenshot
    // when: the critique builds
    // then: the failure names the unsupported schema
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    expectBlocked(
      root,
      [rel],
      reviewDocument([reviewImage({ path: rel })], { schemaVersion: 1 }),
      SCREENSHOT_CRITIQUE_CODES.schemaUnsupported
    );
  });

  it('when a rubric score is outside 1..5, should block as invalid', () => {
    // given: a rubric whose states score is 6
    // when: the critique builds
    // then: the failure is the invalid-review code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    expectBlocked(
      root,
      [rel],
      reviewDocument([reviewImage({ path: rel, rubric: { ...RUBRIC, states: 6 } })]),
      SCREENSHOT_CRITIQUE_CODES.reviewInvalid
    );
  });

  it('when a finding has an empty observation, should block as invalid', () => {
    // given: a finding without a visible observation
    // when: the critique builds
    // then: the failure is the invalid-review code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    expectBlocked(
      root,
      [rel],
      reviewDocument([
        reviewImage({ path: rel, findings: [{ ...FINDINGS[1], observation: '  ' }] })
      ]),
      SCREENSHOT_CRITIQUE_CODES.reviewInvalid
    );
  });

  it('when directions are not exactly conservative/balanced/bold, should block as invalid', () => {
    // given: three directions but a duplicated id
    // when: the critique builds
    // then: the failure is the invalid-review code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    expectBlocked(
      root,
      [rel],
      reviewDocument([reviewImage({ path: rel })], {
        directions: [DIRECTIONS[0], DIRECTIONS[1], DIRECTIONS[0]]
      }),
      SCREENSHOT_CRITIQUE_CODES.reviewInvalid
    );
  });

  it('when reviewedBy is blank, should block as invalid', () => {
    // given: a review with no judge named
    // when: the critique builds
    // then: the failure is the invalid-review code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    expectBlocked(
      root,
      [rel],
      reviewDocument([reviewImage({ path: rel })], { reviewedBy: '   ' }),
      SCREENSHOT_CRITIQUE_CODES.reviewInvalid
    );
  });

  it('when the review is missing a screenshot entry, should block as image-missing', () => {
    // given: two supplied screenshots and a review naming only one
    // when: the critique builds
    // then: the failure names the missing entry
    const root = makeRoot();
    const a = writeScreenshot(root, 'a.png');
    const b = writeScreenshot(root, 'b.png');
    expectBlocked(
      root,
      [a, b],
      reviewDocument([reviewImage({ path: a })]),
      SCREENSHOT_CRITIQUE_CODES.imageMissing
    );
  });

  it('when the review names an extra screenshot, should block as image-extra', () => {
    // given: one supplied screenshot and a review naming two
    // when: the critique builds
    // then: the failure names the extra entry
    const root = makeRoot();
    const a = writeScreenshot(root, 'a.png');
    const b = writeScreenshot(root, 'b.png');
    expectBlocked(
      root,
      [a],
      reviewDocument([reviewImage({ path: a }), reviewImage({ path: b })]),
      SCREENSHOT_CRITIQUE_CODES.imageExtra
    );
  });

  it('when the review digest differs from the file, should block as image-mismatch', () => {
    // given: a review whose sha256 is not the file's digest
    // when: the critique builds
    // then: the failure names the mismatch
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    expectBlocked(
      root,
      [rel],
      reviewDocument([reviewImage({ path: rel, sha256: 'a'.repeat(64) })]),
      SCREENSHOT_CRITIQUE_CODES.imageMismatch
    );
  });

  it('when the review path escapes the project, should block as unreadable', () => {
    // given: a review path outside the project root
    // when: the critique builds
    // then: the failure is the unreadable-review code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const built = buildDesignCritique({
      projectRoot: root,
      screenshots: [rel],
      review: '../review.json'
    });
    expect(failureOf(built).code).toBe(SCREENSHOT_CRITIQUE_CODES.reviewUnreadable);
  });
});

describe('Scenario: integration — the screenshot inventory is reused', () => {
  it('when the screenshot exists, should carry its measured digest and dimensions', () => {
    // given: a 7x5 PNG
    // when: the critique builds
    // then: the matched image carries the measured width, height and sha256
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png', 7, 5);
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    expect(built.images[0]?.width).toBe(7);
    expect(built.images[0]?.height).toBe(5);
    expect(built.images[0]?.sha256).toBe(sha256Of(root, rel));
  });

  it('when a screenshot exceeds the 2 MiB cap, should block with the inventory code', () => {
    // given: a .png larger than the cap
    // when: the critique builds
    // then: the failure is the existing too-large code, before any score
    const root = makeRoot();
    writeFileSync(join(root, 'screens', 'huge.png'), Buffer.alloc(2 * 1024 * 1024 + 1));
    const review = writeReview(root, reviewDocument([reviewImage({ path: 'screens/huge.png' })]));
    const built = buildDesignCritique({
      projectRoot: root,
      screenshots: ['screens/huge.png'],
      review
    });
    expect(failureOf(built).code).toBe('DESIGN_SCREENSHOT_TOO_LARGE');
  });
});

describe('Scenario: a11y — a blocked critique names a sentence and a stable code', () => {
  it('when a digest mismatches, should return a readable message beside the code', () => {
    // given: a review whose digest differs
    // when: the critique builds
    // then: the failure has a non-empty sentence and a DESIGN_CRITIQUE_ code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(
      root,
      reviewDocument([reviewImage({ path: rel, sha256: 'b'.repeat(64) })])
    );
    const failure = failureOf(
      buildDesignCritique({ projectRoot: root, screenshots: [rel], review })
    );
    expect(failure.message.length).toBeGreaterThan(0);
    expect(failure.message).not.toBe(failure.code);
    expect(failure.code.startsWith('DESIGN_CRITIQUE_')).toBe(true);
  });
});

describe('Scenario: render — the Markdown report is one readable screen', () => {
  it('when the critique succeeds, should render the score, top findings and directions', () => {
    // given: a built critique with the reference rubric
    // when: the report renders
    // then: every required section and the advisory status line appear
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    const report = renderCritiqueReport(built, FIXED_NOW());
    expect(report).toContain('# Design critique — 2026-12-06');
    expect(report).toContain('Status: advisory, not a gate. Preset: b2b-workbench.');
    expect(report).toContain('| hierarchy | 2 | 20 | 40 | Every KPI card has the same size. |');
    expect(report).toContain('- Total: **43 / 100** — not yet 90.');
    expect(report).toContain('## Top 3 findings');
    expect(report).toContain('1. **hierarchy** — Every KPI card has the same size.');
    expect(report).toContain('### A. Fix hierarchy (conservative) — expected 43 -> 62');
    expect(report).toContain('## Before / after');
    expect(report).toContain('| hierarchy | 2 | 4 |');
    expect(report).toContain('## Limitations');
    expect(report).toContain('- Single desktop screenshot; no phone view.');
  });

  it('when a dimension already scores 4, should render keep instead of a target', () => {
    // given: a rubric whose type score is 4
    // when: the report renders
    // then: the before/after row for type says keep
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(
      root,
      reviewDocument([reviewImage({ path: rel, rubric: { ...RUBRIC, type: 4 } })])
    );
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    const report = renderCritiqueReport(built, FIXED_NOW());
    expect(report).toContain('| type | 4 | keep |');
  });

  it('when the report renders as HTML, should embed the total and the three direction names', () => {
    // given: a built critique with the reference rubric
    // when: the self-contained HTML view renders
    // then: it shows the total and every direction name, with no external asset
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    const html = renderCritiqueHtml(built, FIXED_NOW());
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('43 / 100');
    for (const direction of DIRECTIONS) expect(html).toContain(direction.name);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
  });

  it('when --out names a nested path, should create the parents and report both paths', async () => {
    // given: a built critique and a nested output path
    // when: the report pair is written
    // then: both files exist and the envelope paths are repo-relative
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    const written = await writeCritiqueReport({
      projectRoot: root,
      out: 'deep/nested/critique.md',
      critique: built.critique,
      images: built.images,
      score: built.score,
      now: FIXED_NOW
    });
    expect(written.ok).toBe(true);
    if (written.ok) {
      expect(written.reportPath).toBe('deep/nested/critique.md');
      expect(written.htmlReportPath).toBe('deep/nested/critique.html');
    }
    expect(existsSync(join(root, 'deep', 'nested', 'critique.md'))).toBe(true);
    expect(existsSync(join(root, 'deep', 'nested', 'critique.html'))).toBe(true);
  });

  it('when --out escapes the project, should refuse with the path-safety code', async () => {
    // given: an output path outside the project root
    // when: the report is written
    // then: nothing is written and the failure names the unsafe path
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const built = okBuild(buildDesignCritique({ projectRoot: root, screenshots: [rel], review }));
    const written = await writeCritiqueReport({
      projectRoot: root,
      out: '../critique.md',
      critique: built.critique,
      images: built.images,
      score: built.score
    });
    expect(written.ok).toBe(false);
    if (!written.ok) expect(written.failure.code).toBe(SCREENSHOT_CRITIQUE_CODES.outPathUnsafe);
  });
});
