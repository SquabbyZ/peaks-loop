// tests/unit/cli/design-critique-command.test.ts
//
// `peaks design critique` is an advisory CLI surface: it validates a judged
// review, computes the weighted score and writes the Markdown report. It works
// with or without a frontend app root and leaves the v1 `design check` /
// screenshot-review semantics untouched.
//
// Dimensions covered:
//   - render:      the registered command's help and the success envelope
//   - behavior:    the default report path, the v1 check untouched
//   - integration: real temp projects (with and without a frontend root)
//   - a11y:        blocked paths exit 1 with a stable code
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import {
  DIRECTIONS,
  frontendRoot,
  nonFrontendRoot,
  reviewDocument,
  reviewImage,
  writeReview,
  writeScreenshot
} from '../design/_critique-fixture.js';
import { registerDesignCommands } from '../../../src/cli/commands/design-commands.js';
import { runDesignCritique } from '../../../src/cli/commands/design-critique-command.js';
import {
  DOM_MEASURE_VIEWPORT,
  summarizeDomMeasure
} from '../../../src/services/design/dom-measure.js';
import { checkDesign } from '../../../src/services/design/design-check.js';

declareDimensions('tests/unit/cli/design-critique-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(kind: () => string = nonFrontendRoot): string {
  const root = kind();
  roots.push(root);
  return root;
}

function designCommand(name: string): Command {
  const program = new Command();
  registerDesignCommands(program, makeCapturedIo().io);
  const design = program.commands.find((command) => command.name() === 'design');
  const command = design?.commands.find((candidate) => candidate.name() === name);
  if (command === undefined) throw new Error(`design ${name} is not registered`);
  return command;
}

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  data: {
    verdict: string;
    total: number;
    ninety: boolean;
    preset: string;
    directions: unknown[];
    images: Array<{ width: number; height: number }>;
    measured: unknown;
    fidelity: { status: string } | null;
    visualBefore: string | null;
    visualAfter: string | null;
    reportPath: string;
    htmlReportPath: string;
  };
};

describe('Scenario: render — the registered command and the success envelope', () => {
  it('when the command help renders, should list the project, screenshots, review and out flags', () => {
    // given: the registered design critique command
    // when: its help is rendered
    // then: every input the surface accepts appears
    const help = designCommand('critique').helpInformation();
    expect(help).toContain('--project <path>');
    expect(help).toContain('--screenshots <paths>');
    expect(help).toContain('--review <json>');
    expect(help).toContain('--url <url>');
    expect(help).toContain('--design <png>');
    expect(help).toContain('--before <path>');
    expect(help).toContain('--after <path>');
    expect(help).toContain('--out <path>');
    expect(help).toContain('--json');
  });

  it('when the critique succeeds, should print the advisory envelope and write the report', async () => {
    // given: a non-frontend repo with one screenshot and a matching review
    // when: design critique runs as JSON
    // then: the envelope is ok and the report file exists
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, out: 'design/report.md', json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.critique');
    expect(envelope.data.verdict).toBe('critique');
    expect(envelope.data.total).toBe(43);
    expect(envelope.data.ninety).toBe(false);
    expect(envelope.data.preset).toBe('b2b-workbench');
    expect(envelope.data.directions).toHaveLength(3);
    expect(envelope.data.images[0]?.width).toBe(4);
    expect(envelope.data.reportPath).toBe('design/report.md');
    expect(envelope.data.htmlReportPath).toBe('design/report.html');
    expect(existsSync(join(root, 'design', 'report.md'))).toBe(true);
    expect(existsSync(join(root, 'design', 'report.html'))).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when the critique succeeds, should write a self-contained HTML sibling', async () => {
    // given: a non-frontend repo with one screenshot and a matching review
    // when: design critique runs
    // then: the HTML file exists, shows the total and names the three directions
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, out: 'design/report.md', json: true },
      io
    );
    const html = readFileSync(join(root, 'design', 'report.html'), 'utf8');
    expect(html).toContain('43 / 100');
    for (const direction of DIRECTIONS) expect(html).toContain(direction.name);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
  });
});

describe('Scenario: behavior — the default path and the v1 check', () => {
  it('when --out is omitted, should write design/critique-<yyyy-mm-dd>.md', async () => {
    // given: a valid critique and no --out
    // when: design critique runs
    // then: the default report path carries the date stamp
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique({ project: root, screenshots: [rel], review, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.data.reportPath).toMatch(/^design\/critique-\d{4}-\d{2}-\d{2}\.md$/);
    expect(existsSync(join(root, envelope.data.reportPath))).toBe(true);
  });

  it('when no frontend root and no screenshots are supplied, should keep the v1 not-applicable check', async () => {
    // given: a non-frontend repo and the existing design check
    // when: the check runs without screenshots
    // then: the v1 verdict is unchanged and the critique command coexists
    const root = makeRoot();
    const result = await checkDesign({ projectRoot: root });
    expect(result.verdict).toBe('not-applicable');
    expect(result.errorCode).toBe('DESIGN_NOT_FRONTEND');
    expect(designCommand('check').helpInformation()).toContain('--screenshot-review');
  });
});

describe('Scenario: integration — the critique is independent of the frontend root', () => {
  it('when a frontend app root exists, should still score the supplied screenshots', async () => {
    // given: a repo with a react app and one screenshot
    // when: design critique runs
    // then: it succeeds instead of reporting DESIGN_NOT_FRONTEND
    const root = makeRoot(frontendRoot);
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, out: 'design/report.md', json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.verdict).toBe('critique');
    expect(readFileSync(join(root, 'design', 'report.md'), 'utf8')).toContain(
      'advisory, not a gate'
    );
  });
});

describe('Scenario: a11y — blocked paths exit 1 with a stable code', () => {
  it('when the review schemaVersion is wrong, should exit 1 with the schema code', async () => {
    // given: a v1 review document
    // when: design critique runs
    // then: the envelope is not ok and the exit code is 1
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(
      root,
      reviewDocument([reviewImage({ path: rel })], { schemaVersion: 1 })
    );
    const { io, captured } = makeCapturedIo();
    await runDesignCritique({ project: root, screenshots: [rel], review, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CRITIQUE_SCHEMA_UNSUPPORTED');
    expect(process.exitCode).toBe(1);
  });

  it('when --out escapes the project, should exit 1 with the path-safety code', async () => {
    // given: a valid review and an output path outside the project
    // when: design critique runs
    // then: the envelope is not ok and nothing is written outside
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, out: '../escape.md', json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CRITIQUE_OUT_PATH_UNSAFE');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: behavior — measured DOM and before/after are evidence', () => {
  const MEASURED = summarizeDomMeasure(
    {
      text: [
        {
          selector: 'p:nth-of-type(1)',
          text: 'Quarterly report',
          color: 'rgb(128, 128, 128)',
          background: 'rgb(255, 255, 255)',
          fontSize: 16,
          fontWeight: 400,
          lineHeight: 24
        }
      ],
      spacing: [{ value: 14, count: 2 }],
      leftEdges: [0, 8],
      elements: 9
    },
    { url: 'http://localhost:3000/', viewport: DOM_MEASURE_VIEWPORT }
  );

  it('when a measurement is injected, should add it to the envelope and both reports', async () => {
    // given: a valid critique and an injected successful measurement
    // when: design critique runs with --url
    // then: the envelope and the reports carry the measured block
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      {
        project: root,
        screenshots: [rel],
        review,
        url: 'http://localhost:3000/',
        out: 'design/report.md',
        json: true
      },
      io,
      { measureUrl: async () => ({ ok: true, measurement: MEASURED }) }
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.measured).toEqual(MEASURED);
    const html = readFileSync(join(root, 'design', 'report.html'), 'utf8');
    expect(html).toContain('Measured (DOM)');
    expect(html).toContain('Contrast:');
    expect(readFileSync(join(root, 'design', 'report.md'), 'utf8')).toContain('## Measured (DOM)');
  });

  it('when the URL is not http(s), should block with the URL-invalid code', async () => {
    // given: a URL the measurement refuses before launching a browser
    // when: design critique runs
    // then: the envelope is blocked and the exit code is 1
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, url: 'not a url', json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CRITIQUE_URL_INVALID');
    expect(process.exitCode).toBe(1);
  });

  it('when the injected browser fails, should block with the URL-navigate code', async () => {
    // given: a measurement that fails to navigate
    // when: design critique runs
    // then: the failure is the URL-navigate code, never a score
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, url: 'http://localhost:3000/', json: true },
      io,
      {
        measureUrl: async () => ({
          ok: false,
          failure: {
            code: 'DESIGN_CRITIQUE_URL_NAVIGATE',
            message: 'The page could not be reached.',
            nextActions: ['Retry.']
          }
        })
      }
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CRITIQUE_URL_NAVIGATE');
    expect(process.exitCode).toBe(1);
  });

  it('when only --before is supplied, should block with the image-pair code', async () => {
    // given: a before image and no after image
    // when: design critique runs
    // then: the envelope is blocked with the image-pair code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, before: rel, json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CRITIQUE_IMAGE_PAIR');
    expect(process.exitCode).toBe(1);
  });

  it('when a before/after pair is supplied, should embed it and name both paths', async () => {
    // given: a valid critique and two tiny screenshots
    // when: design critique runs with --before and --after
    // then: the envelope names both paths and the HTML embeds a data URI
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const before = writeScreenshot(root, 'before.png');
    const after = writeScreenshot(root, 'after.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      {
        project: root,
        screenshots: [rel],
        review,
        before,
        after,
        out: 'design/report.md',
        json: true
      },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.measured).toBeNull();
    expect(envelope.data.visualBefore).toBe('screens/before.png');
    expect(envelope.data.visualAfter).toBe('screens/after.png');
    expect(readFileSync(join(root, 'design', 'report.html'), 'utf8')).toContain(
      'data:image/png;base64,'
    );
    expect(readFileSync(join(root, 'design', 'report.md'), 'utf8')).toContain(
      '## Visual comparison'
    );
  });
});
