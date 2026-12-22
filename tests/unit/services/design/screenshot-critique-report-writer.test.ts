// tests/unit/services/design/screenshot-critique-report-writer.test.ts
//
// The critique report writer: default and .html path derivation, current-date
// stamping, and the unsafe-path and write-failure refusals over a temporary
// project root.
//
// Dimensions:
//   - behavior:    sibling path derivation and date-stamp selection
//   - integration: real files written under a temporary project root
//   - a11y:        refusals carry stable codes and readable sentences
//   - render:      omitted — Markdown rendering is covered by the sibling
//                  screenshot-critique-report-branches.test.ts file

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeCritiqueReport } from '../../../../src/services/design/screenshot-critique-report.js';
import { SCREENSHOT_CRITIQUE_CODES } from '../../../../src/services/design/screenshot-critique-schema.js';
import { cleanupRoots, FIXED_NOW, makeRoot, reportContent } from './_critique-report-fixture.js';

declareDimensions(
  'tests/unit/services/design/screenshot-critique-report-writer.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'Markdown rendering is covered by screenshot-critique-report-branches.test.ts'
    }
  ]
);

afterEach(cleanupRoots);

describe('Scenario: integration — the writer resolves paired paths', () => {
  it('when out is omitted, should use the dated default pair', async () => {
    // given: a temporary project and a fixed clock
    // when: the report is written without an out path
    // then: the dated markdown and html pair is created and both paths are reported
    const root = makeRoot();
    const written = await writeCritiqueReport({
      projectRoot: root,
      ...reportContent(),
      now: FIXED_NOW
    });
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    expect(written.reportPath).toBe('design/critique-2026-12-06.md');
    expect(written.htmlReportPath).toBe('design/critique-2026-12-06.html');
    expect(existsSync(written.absolutePath)).toBe(true);
    expect(existsSync(written.htmlAbsolutePath)).toBe(true);
    expect(readFileSync(written.absolutePath, 'utf8')).toContain('# Design critique — 2026-12-06');
  });

  it('when out ends with .html, should write the markdown sibling under .md', async () => {
    // given: an output path ending in .html
    // when: the report is written
    // then: the markdown sibling path is derived and both files exist
    const root = makeRoot();
    const written = await writeCritiqueReport({
      projectRoot: root,
      out: 'out/critique.html',
      ...reportContent(),
      now: FIXED_NOW
    });
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    expect(written.reportPath).toBe('out/critique.md');
    expect(written.htmlReportPath).toBe('out/critique.html');
    expect(existsSync(join(root, 'out', 'critique.md'))).toBe(true);
    expect(existsSync(join(root, 'out', 'critique.html'))).toBe(true);
    expect(readFileSync(written.htmlAbsolutePath, 'utf8')).toContain('<!doctype html>');
  });

  it('when now is omitted, should stamp the current date', async () => {
    // given: a temporary project and no clock override
    // when: the report is written
    // then: the default dated path is produced
    const root = makeRoot();
    const written = await writeCritiqueReport({ projectRoot: root, ...reportContent() });
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    expect(written.reportPath).toMatch(/^design\/critique-\d{4}-\d{2}-\d{2}\.md$/);
    expect(existsSync(written.absolutePath)).toBe(true);
  });
});

describe('Scenario: a11y — unsafe paths and write failures are named', () => {
  it('when out escapes the project root, should refuse with outPathUnsafe', async () => {
    // given: an output path pointing outside the project
    // when: the report is written
    // then: the refusal names the unsafe path and writes nothing
    const root = makeRoot();
    const written = await writeCritiqueReport({
      projectRoot: root,
      out: '../critique.md',
      ...reportContent(),
      now: FIXED_NOW
    });
    expect(written.ok).toBe(false);
    if (written.ok) return;
    expect(written.failure.code).toBe(SCREENSHOT_CRITIQUE_CODES.outPathUnsafe);
    expect(written.failure.message).toContain('escape');
    expect(written.failure.message).toContain('../critique.md');
  });

  it('when the parent path is a file, should refuse with writeFailed', async () => {
    // given: a regular file where the output directory would be created
    // when: the report is written under that path
    // then: the write failure code and a sentence are returned
    const root = makeRoot();
    writeFileSync(join(root, 'blocker'), 'not a directory', 'utf8');
    const written = await writeCritiqueReport({
      projectRoot: root,
      out: 'blocker/critique.md',
      ...reportContent(),
      now: FIXED_NOW
    });
    expect(written.ok).toBe(false);
    if (written.ok) return;
    expect(written.failure.code).toBe(SCREENSHOT_CRITIQUE_CODES.writeFailed);
    expect(written.failure.message).toContain('could not be written');
  });
});
