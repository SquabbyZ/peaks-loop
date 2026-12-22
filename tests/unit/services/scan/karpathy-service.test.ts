// tests/unit/services/scan/karpathy-service.test.ts
//
// Behavior, filesystem integration and message-surface coverage for the
// Karpathy structural scanner: section coverage detection, anti-pattern
// collection, fenced-code suppression, missing-file reporting and the
// pass/warn/block gate actions.
//
// Dimensions covered:
//   - behavior:    scan decisions, counts, section coverage and violations
//   - integration: temp review files read from disk (present/missing)
//   - a11y:        warning text, hints and gateAction surfaced to callers
//   - render:      OMITTED — the service returns a structured report; markdown
//                  rendering is a separate karpathy-format module

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { scanKarpathy } from '../../../../src/services/scan/karpathy-service.js';

declareDimensions(
  'tests/unit/services/scan/karpathy-service.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'returns a structured report; markdown rendering lives in karpathy-format.ts'
    }
  ]
);

const roots: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-karpathy-'));
  roots.push(root);
  return root;
}

function writeReview(root: string, rel: string, body: string): string {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body, 'utf8');
  return full;
}

const ALL_HEADINGS = [
  '# §1 Think Before Coding',
  '## 2. Simplicity First',
  '### 3 - Surgical Changes',
  '## Goal Driven Execution'
].join('\n');

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('behavior — guideline section coverage', () => {
  it('when all four guideline headings are present without anti-patterns, should pass', async () => {
    // given: a review file carrying every guideline heading variant
    // when: scanKarpathy scans the default review path
    // then: all sections are covered and the gate passes with a warning line
    const root = makeProject();
    writeReview(root, 'rd/karpathy-review.md', `${ALL_HEADINGS}\n`);
    const report = await scanKarpathy({ projectRoot: root });
    expect(report.present).toBe(true);
    expect(report.gateAction).toBe('pass');
    expect(report.totalViolations).toBe(0);
    expect(report.sectionCoverage).toEqual({
      'think-before-coding': true,
      'simplicity-first': true,
      'surgical-changes': true,
      'goal-driven-execution': true
    });
    expect(report.counts).toEqual({
      'think-before-coding': 0,
      'simplicity-first': 0,
      'surgical-changes': 0,
      'goal-driven-execution': 0
    });
    expect(report.warnings).toEqual(['No anti-patterns detected. Karpathy-Gate passes.']);
  });

  it('when guideline headings are missing, should record one missing-section violation per heading', async () => {
    // given: an empty review file with no guideline headings
    // when: scanKarpathy checks section coverage
    // then: every guideline is uncovered and flagged at line 1
    const root = makeProject();
    writeReview(root, 'rd/karpathy-review.md', '');
    const report = await scanKarpathy({ projectRoot: root });
    expect(report.totalViolations).toBe(4);
    expect(report.sectionCoverage).toEqual({
      'think-before-coding': false,
      'simplicity-first': false,
      'surgical-changes': false,
      'goal-driven-execution': false
    });
    expect(report.violations.every((v) => v.line === 1)).toBe(true);
    expect(report.violations.every((v) => v.snippet === '(missing section)')).toBe(true);
    expect(report.counts).toEqual({
      'think-before-coding': 1,
      'simplicity-first': 1,
      'surgical-changes': 1,
      'goal-driven-execution': 1
    });
    expect(report.gateAction).toBe('warn');
  });

  it('when only some headings match case-insensitively, should cover exactly those sections', async () => {
    // given: a review file with two headings in mixed case and plain prose for the rest
    // when: scanKarpathy evaluates coverage
    // then: only the two matched headings are marked covered
    const root = makeProject();
    const body = '## simplicity first\n# goal driven execution\nsimplicity first\n';
    writeReview(root, 'rd/karpathy-review.md', body);
    const report = await scanKarpathy({ projectRoot: root });
    expect(report.sectionCoverage).toEqual({
      'think-before-coding': false,
      'simplicity-first': true,
      'surgical-changes': false,
      'goal-driven-execution': true
    });
    expect(report.counts['think-before-coding']).toBe(1);
    expect(report.counts['surgical-changes']).toBe(1);
  });
});

describe('behavior — anti-pattern detection', () => {
  it('when all anti-pattern families appear outside fences, should count each violation by kind', async () => {
    // given: a covered review whose body contains every anti-pattern family
    // when: scanKarpathy runs
    // then: each matching line becomes a violation of the expected kind
    const root = makeProject();
    const body = [
      ALL_HEADINGS,
      'TODO: finish the refactor',
      'FIXME later',
      'This is a temporary workaround',
      'for now, maybe add a flag',
      "We'll see; probably should be fine"
    ].join('\n');
    writeReview(root, 'rd/karpathy-review.md', body);
    const report = await scanKarpathy({ projectRoot: root });
    expect(report.gateAction).toBe('warn');
    expect(report.warnings).toEqual([]);
    expect(report.counts['surgical-changes']).toBe(2);
    expect(report.counts['simplicity-first']).toBe(2);
    expect(report.counts['goal-driven-execution']).toBe(2);
    expect(report.counts['think-before-coding']).toBe(0);
    expect(report.totalViolations).toBe(report.violations.length);
    expect(report.violations.map((v) => v.line)).toEqual([5, 6, 7, 8, 8, 9]);
  });

  it('when an anti-pattern line is very long, should trim and cap the snippet at 120 characters', async () => {
    // given: a review containing a long line with a TODO marker and surrounding spaces
    // when: scanKarpathy records the violation snippet
    // then: leading whitespace is stripped and the snippet is 120 characters long
    const root = makeProject();
    const longTail = 'x'.repeat(300);
    writeReview(root, 'rd/karpathy-review.md', `${ALL_HEADINGS}\n   TODO ${longTail}   \n`);
    const report = await scanKarpathy({ projectRoot: root });
    const violation = report.violations.find((v) => v.kind === 'surgical-changes');
    expect(violation?.snippet).toBe(`TODO ${longTail}`.slice(0, 120));
    expect(violation?.snippet).toHaveLength(120);
    expect(violation?.hint).toContain('unresolved TODO/FIXME');
  });

  it('when anti-patterns appear inside fenced code blocks, should ignore fenced lines but flag later lines', async () => {
    // given: a review with a fence hiding a TODO and a workaround, then a real TODO after it
    // when: scanKarpathy scans line by line
    // then: only the line outside the fence is flagged
    const root = makeProject();
    const body = [
      ALL_HEADINGS,
      '```ts',
      'const TODO = "temporary workaround";',
      '```',
      'TODO outside the fence'
    ].join('\n');
    writeReview(root, 'rd/karpathy-review.md', body);
    const report = await scanKarpathy({ projectRoot: root });
    const surgical = report.violations.filter((v) => v.kind === 'surgical-changes');
    expect(surgical).toHaveLength(1);
    expect(surgical[0]?.line).toBe(8);
    expect(surgical[0]?.snippet).toBe('TODO outside the fence');
    expect(report.counts['simplicity-first']).toBe(0);
  });

  it('when fences are indented or reopened, should toggle fence state using the trimmed marker', async () => {
    // given: a review with an indented fence pair and a second fence later
    // when: scanKarpathy scans the lines
    // then: only the line between the two fence pairs is flagged
    const root = makeProject();
    const body = [
      ALL_HEADINGS,
      '  ```',
      'TODO hidden one',
      '  ```',
      'TODO visible',
      '```',
      'FIXME hidden two',
      '```'
    ].join('\n');
    writeReview(root, 'rd/karpathy-review.md', body);
    const report = await scanKarpathy({ projectRoot: root });
    const surgical = report.violations.filter((v) => v.kind === 'surgical-changes');
    expect(surgical.map((v) => v.line)).toEqual([8]);
    expect(report.counts['surgical-changes']).toBe(1);
  });
});

describe('integration — review file loading', () => {
  it('when the default review file is missing under working-tree scope, should report present false and warn', async () => {
    // given: a project root without the default review file
    // when: scanKarpathy runs with default scope
    // then: the report marks the file missing, warns and does not block
    const root = makeProject();
    const report = await scanKarpathy({ projectRoot: root });
    expect(report.present).toBe(false);
    expect(report.reviewFile).toBe('rd/karpathy-review.md');
    expect(report.gateAction).toBe('warn');
    expect(report.totalViolations).toBe(0);
    expect(report.warnings[0]).toBe(
      'Karpathy review file missing: rd/karpathy-review.md (scope=working-tree; not blocking).'
    );
    expect(Number.isNaN(Date.parse(report.scannedAt))).toBe(false);
  });

  it('when the review file is missing under all scope, should block with migration guidance', async () => {
    // given: a project root without a custom review file
    // when: scanKarpathy runs with scope all and a custom path
    // then: the gate blocks and the warnings name the rid-scoped transition gate
    const root = makeProject();
    const report = await scanKarpathy({
      projectRoot: root,
      reviewFile: 'custom/review.md',
      scope: 'all'
    });
    expect(report.present).toBe(false);
    expect(report.reviewFile).toBe('custom/review.md');
    expect(report.gateAction).toBe('block');
    expect(report.warnings).toHaveLength(3);
    expect(report.warnings[0]).toBe('Karpathy review file missing: custom/review.md');
    expect(report.warnings[2]).toContain('peaks request transition --state qa-handoff');
  });

  it('when a custom review file exists, should read it and stamp projectRoot and reviewFile', async () => {
    // given: a project with review content stored under a custom relative path
    // when: scanKarpathy scans that path
    // then: the report echoes the root and relative path and parses the content
    const root = makeProject();
    writeReview(root, 'reviews/custom.md', ALL_HEADINGS);
    const report = await scanKarpathy({ projectRoot: root, reviewFile: 'reviews/custom.md' });
    expect(report.projectRoot).toBe(root);
    expect(report.reviewFile).toBe('reviews/custom.md');
    expect(report.present).toBe(true);
    expect(report.gateAction).toBe('pass');
  });
});

describe('a11y — hints and gate messages', () => {
  it('when sections are missing, should surface actionable hints and violation kinds', async () => {
    // given: a review file without any guideline headings
    // when: scanKarpathy builds missing-section violations
    // then: each violation carries a kind-specific heading hint
    const root = makeProject();
    writeReview(root, 'rd/karpathy-review.md', 'nothing here');
    const report = await scanKarpathy({ projectRoot: root });
    const byKind = new Map(report.violations.map((v) => [v.kind, v]));
    expect(byKind.get('think-before-coding')?.hint).toContain('State assumptions explicitly');
    expect(byKind.get('simplicity-first')?.hint).toContain('If 200 lines could be 50');
    expect(byKind.get('surgical-changes')?.hint).toContain('Touch only what the user asked');
    expect(byKind.get('goal-driven-execution')?.hint).toContain(
      'Define verifiable success criteria'
    );
  });

  it('when a missing review file is reported under working-tree scope, should warn to surface the gap', async () => {
    // given: an empty project root
    // when: scanKarpathy reports the missing file
    // then: the second warning tells the caller to surface it to the user
    const root = makeProject();
    const report = await scanKarpathy({ projectRoot: root });
    expect(report.warnings[1]).toBe(
      'Per karpathy §1 Think Before Coding: surface the missing file to the user.'
    );
  });
});
