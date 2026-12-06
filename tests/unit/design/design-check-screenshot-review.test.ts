// tests/unit/design/design-check-screenshot-review.test.ts
//
// G56: a repository with no frontend app root but with screenshots returns the
// distinct advisory verdict `screenshot-review` instead of `not-applicable`.
// The inventory is measured (path, sha256, bytes, header dimensions), a judged
// review is matched, and every unreadable/oversized/unsupported/traversing
// input is `blocked` — a score is never invented.
//
// Dimensions covered:
//   - behavior:    the verdict matrix, review matching and stable blocked codes
//   - integration: real temp projects and real image headers on disk
//   - render:      the CLI envelope and the gate markdown inventory
//   - a11y:        exit codes and the advisory (never a pass) rule
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { rgbPng } from './_png-bytes.js';
import { checkDesign, exitCodeForVerdict } from '../../../src/services/design/design-check.js';
import { writeConformanceEvidence } from '../../../src/services/design/design-evidence.js';
import { runDesignCheck } from '../../../src/cli/commands/design-commands.js';

declareDimensions('tests/unit/design/design-check-screenshot-review.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

/** A repo with no frontend evidence: no package.json, a non-UI marker file. */
function nonFrontend(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-shot-review-'));
  roots.push(root);
  writeFileSync(join(root, 'go.mod'), 'module example.com/app\n', 'utf8');
  mkdirSync(join(root, 'screens'), { recursive: true });
  return root;
}

function png(root: string, name: string, width = 4, height = 3): string {
  const rel = `screens/${name}`;
  writeFileSync(join(root, rel), rgbPng({ width, height, pixel: () => [10, 20, 30] }));
  return rel;
}

const JPEG_48x32 = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x30, 0x03, 0x01, 0x22, 0x00, 0x02,
  0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9
]);

function sha256File(root: string, rel: string): string {
  return createHash('sha256')
    .update(readFileSync(join(root, rel)))
    .digest('hex');
}

const RUBRIC = {
  hierarchy: 4,
  spacing: 3,
  type: 5,
  color: 4,
  states: 2,
  accessibility: 3
};

function writeReview(root: string, body: unknown): string {
  writeFileSync(join(root, 'review.json'), JSON.stringify(body, null, 2), 'utf8');
  return 'review.json';
}

describe('Scenario: behavior — screenshots without a frontend root', () => {
  it('when screenshots are supplied, should return the advisory verdict with a measured inventory', async () => {
    // given: a non-frontend repo with three PNGs
    // when: the design check runs with --screenshots
    // then: the verdict is screenshot-review, with sha256/bytes/dimensions per image
    const root = nonFrontend();
    const shots = [png(root, 'a.png'), png(root, 'b.png', 8, 6), png(root, 'c.png', 2, 2)];

    const result = await checkDesign({ projectRoot: root, screenshots: shots });

    expect(result.verdict).toBe('screenshot-review');
    expect(result.errorCode).toBeUndefined();
    expect(exitCodeForVerdict(result.verdict)).toBe(0);
    const evidence = result.screenshotReview;
    expect(evidence?.advisory).toBe(true);
    expect(evidence?.images).toHaveLength(3);
    expect(evidence?.images.map((image) => [image.width, image.height])).toEqual([
      [4, 3],
      [8, 6],
      [2, 2]
    ]);
    for (const image of evidence?.images ?? []) {
      expect(image.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(image.bytes).toBeGreaterThan(0);
      expect(image.path).toMatch(/^screens\//);
    }
  });

  it('when no screenshots are supplied, should keep not-applicable + DESIGN_NOT_FRONTEND', async () => {
    // given: the same non-frontend repo without --screenshots
    // when: the design check runs
    // then: the pre-existing behavior is unchanged
    const root = nonFrontend();
    const result = await checkDesign({ projectRoot: root });
    expect(result.verdict).toBe('not-applicable');
    expect(result.errorCode).toBe('DESIGN_NOT_FRONTEND');
  });

  it('when a JPEG header is supplied, should measure its dimensions', async () => {
    // given: a non-frontend repo with one JPEG
    // when: the design check runs with --screenshots
    // then: the measured dimensions are 48x32
    const root = nonFrontend();
    writeFileSync(join(root, 'screens', 'photo.jpg'), JPEG_48x32);
    const result = await checkDesign({ projectRoot: root, screenshots: ['screens/photo.jpg'] });
    expect(result.screenshotReview?.images[0]?.width).toBe(48);
    expect(result.screenshotReview?.images[0]?.height).toBe(32);
    expect(result.screenshotReview?.images[0]?.format).toBe('jpeg');
  });
});

describe('Scenario: render — the judged review is attached only when it matches', () => {
  it('when a matching review is supplied, should attach the per-image rubric', async () => {
    // given: one screenshot and a review naming its path and sha256
    // when: the design check runs with --screenshot-review
    // then: the rubric, findings, limitations and reviewedBy are attached
    const root = nonFrontend();
    const rel = png(root, 'a.png');
    const sha = sha256File(root, rel);
    const review = writeReview(root, {
      schemaVersion: 1,
      reviewedBy: 'peaks-ui (review)',
      images: [
        {
          path: rel,
          sha256: sha,
          rubric: RUBRIC,
          findings: ['title too loud'],
          limitations: ['one viewport']
        }
      ]
    });

    const result = await checkDesign({
      projectRoot: root,
      screenshots: [rel],
      screenshotReview: review
    });

    expect(result.verdict).toBe('screenshot-review');
    expect(result.screenshotReview?.review?.reviewedBy).toBe('peaks-ui (review)');
    expect(result.screenshotReview?.review?.images[0]?.rubric).toEqual(RUBRIC);
    expect(result.screenshotReview?.review?.images[0]?.findings).toEqual(['title too loud']);
    expect(result.screenshotReview?.review?.images[0]?.limitations).toEqual(['one viewport']);
  });

  it('when the review digest does not match, should block with a stable code', async () => {
    // given: a screenshot and a review that names the wrong sha256
    // when: the design check runs
    // then: the verdict is blocked with DESIGN_SCREENSHOT_REVIEW_MISMATCH
    const root = nonFrontend();
    const rel = png(root, 'a.png');
    const review = writeReview(root, {
      schemaVersion: 1,
      reviewedBy: 'peaks-ui',
      images: [{ path: rel, sha256: 'a'.repeat(64), rubric: RUBRIC }]
    });
    const result = await checkDesign({
      projectRoot: root,
      screenshots: [rel],
      screenshotReview: review
    });
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_SCREENSHOT_REVIEW_MISMATCH');
    expect(result.screenshotReview).toBeUndefined();
  });

  it('when the review is invalid JSON, should block with a stable code', async () => {
    // given: a screenshot and a review file that is not JSON
    // when: the design check runs
    // then: the verdict is blocked with DESIGN_SCREENSHOT_REVIEW_INVALID
    const root = nonFrontend();
    const rel = png(root, 'a.png');
    writeFileSync(join(root, 'review.json'), '{ not json', 'utf8');
    const result = await checkDesign({
      projectRoot: root,
      screenshots: [rel],
      screenshotReview: 'review.json'
    });
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_SCREENSHOT_REVIEW_INVALID');
  });
});

describe('Scenario: a11y — bad inputs are blocked, never not-applicable', () => {
  it('when the extension is unsupported, should block with DESIGN_SCREENSHOT_UNSUPPORTED', async () => {
    // given: a non-frontend repo with a .gif
    // when: the design check runs
    // then: the verdict is blocked with the stable unsupported code
    const root = nonFrontend();
    writeFileSync(join(root, 'screens', 'a.gif'), Buffer.from('GIF89a'));
    const result = await checkDesign({ projectRoot: root, screenshots: ['screens/a.gif'] });
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_SCREENSHOT_UNSUPPORTED');
  });

  it('when the image exceeds the 2 MiB cap, should block with DESIGN_SCREENSHOT_TOO_LARGE', async () => {
    // given: a .png larger than the cap
    // when: the design check runs
    // then: the verdict is blocked with the stable too-large code
    const root = nonFrontend();
    writeFileSync(join(root, 'screens', 'huge.png'), Buffer.alloc(2 * 1024 * 1024 + 1));
    const result = await checkDesign({ projectRoot: root, screenshots: ['screens/huge.png'] });
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_SCREENSHOT_TOO_LARGE');
  });

  it('when the path escapes the project root, should block with DESIGN_SCREENSHOT_PATH_UNSAFE', async () => {
    // given: a traversal path
    // when: the design check runs
    // then: the verdict is blocked before any read
    const root = nonFrontend();
    const result = await checkDesign({ projectRoot: root, screenshots: ['../escape.png'] });
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_SCREENSHOT_PATH_UNSAFE');
  });

  it('when the header is unreadable, should block with DESIGN_SCREENSHOT_INVALID', async () => {
    // given: a .png that is not a PNG
    // when: the design check runs
    // then: the verdict is blocked with the stable invalid code
    const root = nonFrontend();
    writeFileSync(join(root, 'screens', 'fake.png'), 'not a png', 'utf8');
    const result = await checkDesign({ projectRoot: root, screenshots: ['screens/fake.png'] });
    expect(result.verdict).toBe('blocked');
    expect(result.errorCode).toBe('DESIGN_SCREENSHOT_INVALID');
  });
});

describe('Scenario: integration — the CLI and the gate evidence render the advisory review', () => {
  it('when the CLI runs, should print the screenshot-review envelope at exit 0', async () => {
    // given: a non-frontend repo with two screenshots
    // when: `design check` runs with both paths (comma separated and repeatable)
    // then: the envelope carries the advisory verdict and the process exits 0
    const root = nonFrontend();
    const a = png(root, 'a.png');
    const b = png(root, 'b.png');
    const { io, captured } = makeCapturedIo();
    const previousExitCode = process.exitCode;
    process.exitCode = 0;
    try {
      await runDesignCheck({ project: root, screenshots: [a, b], json: true }, io);
      const envelope = JSON.parse(captured.text()) as {
        ok: boolean;
        data: { verdict: string; screenshotReview: { images: unknown[] } };
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.data.verdict).toBe('screenshot-review');
      expect(envelope.data.screenshotReview.images).toHaveLength(2);
      expect(process.exitCode).toBe(0);
    } finally {
      process.exitCode = previousExitCode;
    }
  });

  it('when --gate writes evidence, should record the inventory and a not-applicable marker', async () => {
    // given: a screenshot-review result
    // when: conformance evidence is written
    // then: the markdown names the advisory section and stays not-applicable
    const root = nonFrontend();
    const rel = png(root, 'a.png', 7, 5);
    const result = await checkDesign({ projectRoot: root, screenshots: [rel], rid: 'rid-shot' });
    const written = await writeConformanceEvidence({
      projectRoot: root,
      sessionId: 'session-shot',
      rid: 'rid-shot',
      result
    });
    const markdown = readFileSync(written.markdownPath, 'utf8');
    expect(markdown).toContain('## Screenshot review');
    expect(markdown).toContain('advisory: true (never a pass)');
    expect(markdown).toContain('7x5 png');
    expect(markdown).toContain('design-conformance: not-applicable');
    expect(markdown).toContain('sha256:');
  });
});
