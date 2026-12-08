// tests/unit/final-review/final-review-section-aware-evidence.test.ts
//
// Section-aware evidence selection. The allocator used to inline only the HEAD
// of an over-cap source, so the 14,842-byte PRD handoff (and the 42,335-byte
// QA test-cases file measured on the same run) arrived as front matter and
// could never back a verdict. These arms pin the replacement: the required
// sections are extracted deterministically, delivered as the source's unit,
// labelled `SECTIONS:`, and a missing required section is stated as
// `MISSING SECTION:` instead of being silently treated as delivered.
//
// The whole-file rule is unchanged for every source without a section rule,
// and a `sections` source whose headings cannot all be found falls back to it.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MAX_EVIDENCE_BYTES_PER_FILE,
  MAX_EVIDENCE_BYTES_TOTAL,
  assertFloorReservationAffordable,
  isDelivered,
  prepareFinalReview,
  undeliverableDimensions
} from '~/src/services/final-review/final-review-service';
import { collectEvidence } from '~/src/services/final-review/final-review-evidence-collect';
import type { CollectedEvidence } from '~/src/services/final-review/final-review-evidence-sources';
import {
  PRD_HANDOFF_SECTIONS,
  QA_TEST_CASES_SECTIONS,
  extractSections
} from '~/src/services/final-review/final-review-section-extractor';
import {
  RID,
  SESSION_ID,
  allVerdicts,
  captureRunner,
  makeProject,
  reviewJson,
  writeAuditGoal,
  writeUnderProject
} from './final-review-service-helpers.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';

/** Exactly `bytes` UTF-8 bytes, with the readable body kept in the head. */
function padTo(body: string, bytes: number): string {
  return body + 'X'.repeat(Math.max(0, bytes - Buffer.byteLength(body)));
}

/** A 14,842-byte handoff using the PRODUCER's real headings (no `## Scope`). */
function fullHandoff(): string {
  return padTo(
    [
      '# PRD Request',
      '',
      '## Goals',
      'GOALS-MARKER: deliver the required sections',
      '',
      '## Non-goals',
      'NONGOALS-MARKER: no whole-file head truncation',
      '',
      '## Acceptance criteria',
      'ACCEPTANCE-MARKER: AC-1 through AC-6',
      '',
      '## Appendix',
      ''
    ].join('\n'),
    14842
  );
}

/** A 42,335-byte QA test-cases file using the PRODUCER's real heading. */
function fullTestCases(): string {
  return padTo(
    [
      '# QA test cases',
      '',
      '## Test cases',
      '| ID | AC | Case | Expected |',
      '|---|---|---|---|',
      '| TC-1 | AC-1 | AC1 -> tests/unit/final-review/final-review-section-aware-evidence.test.ts | required sections found |',
      '| TC-2 | AC-2 | AC2 -> tests/unit/final-review/final-review-section-aware-evidence.test.ts | mapping delivered |',
      '',
      '## Round-2 results',
      'all pass',
      '',
      '## Appendix',
      ''
    ].join('\n'),
    42335
  );
}

/** An over-cap handoff using the producer's headings, missing `non-goals`. */
function handoffMissingNonGoals(): string {
  return padTo(
    [
      '# PRD Request',
      '',
      '## Goals',
      'GOALS-MARKER',
      '',
      '## Acceptance criteria',
      'ACCEPTANCE-MARKER',
      ''
    ].join('\n'),
    20000
  );
}

/** Everyone passes; the service's gates decide what may stand. */
function fourPasses(): string {
  return reviewJson(allVerdicts('pass'), { allPass: true, needsAttention: [] });
}

describe('final-review — section-aware evidence selection', () => {
  it(
    'delivers the required sections of a 14,842-byte PRD handoff',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const root = makeProject();
      writeAuditGoal(root, ['AC1: the widget renders']);
      writeUnderProject(root, ['prd', `handoff-${RID}.md`], fullHandoff());

      const handoff = collectEvidence(root, SESSION_ID, RID, false).find(
        (item) => item.source.key === 'prd-handoff'
      );
      expect(handoff?.totalBytes).toBe(14842);
      expect(handoff?.sections?.extracted).toBe(true);
      expect(handoff?.sections?.missing).toEqual([]);
      expect(handoff?.sections?.found).toEqual(['goals', 'non-goals', 'acceptance-criteria']);
      expect(handoff?.includedBytes).toBeLessThan(MAX_EVIDENCE_BYTES_PER_FILE);
      expect(handoff?.content).toContain('GOALS-MARKER');
      expect(handoff?.content).toContain('NONGOALS-MARKER');

      const { runner, calls } = captureRunner(fourPasses());
      const out = await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner
      });
      const prompt = calls[0]?.userPrompt ?? '';
      expect(prompt).toContain('SECTIONS: goals, non-goals, acceptance-criteria');
      expect(prompt).toContain(handoff?.absolutePath ?? '');
      expect(prompt).toContain('withheld');

      // The contract was delivered, so the dimension is no longer structurally
      // inconclusive: the reviewer's pass survives the scope contract gate.
      const dimension = out.dimensions.find((d) => d.dimension === 'functional-completeness');
      expect(dimension?.verdict).toBe('pass');
      expect(dimension?.summary).not.toContain('scope-contract-gate');
    }
  );

  it(
    'delivers the AC→test mapping from a 42,335-byte QA test-cases file',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const root = makeProject();
      writeAuditGoal(root, ['AC1: the widget renders']);
      writeUnderProject(root, ['qa', 'test-cases', `${RID}.md`], fullTestCases());

      const testCases = collectEvidence(root, SESSION_ID, RID, false).find(
        (item) => item.source.key === 'qa-test-cases'
      );
      expect(testCases?.totalBytes).toBe(42335);
      expect(testCases?.sections?.extracted).toBe(true);
      expect(testCases?.sections?.found).toEqual(['test-cases']);
      expect(testCases?.content).toContain('TC-1');
      expect(testCases?.content).toContain('AC-1');
      expect(testCases?.includedBytes).toBeLessThan(MAX_EVIDENCE_BYTES_PER_FILE);

      const { runner } = captureRunner(fourPasses());
      const out = await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner
      });
      const dimension = out.dimensions.find((d) => d.dimension === 'problem-resolution');
      expect(dimension?.verdict).toBe('pass');
      expect(dimension?.summary).not.toContain('evidence-gate');
    }
  );

  it(
    "delivers the producer's REAL handoff and test-cases artifacts (no invented headings)",
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const root = makeProject();
      writeAuditGoal(root, ['AC1: the widget renders']);
      writeUnderProject(
        root,
        ['prd', `handoff-${RID}.md`],
        readFileSync(
          new URL('../../fixtures/final-review/plain-language-handoff.md', import.meta.url),
          'utf8'
        )
      );
      writeUnderProject(
        root,
        ['qa', 'test-cases', `${RID}.md`],
        readFileSync(
          new URL('../../fixtures/final-review/plain-language-test-cases.md', import.meta.url),
          'utf8'
        )
      );

      const collected = collectEvidence(root, SESSION_ID, RID, false);
      const handoff = collected.find((item) => item.source.key === 'prd-handoff');
      const testCases = collected.find((item) => item.source.key === 'qa-test-cases');
      if (handoff === undefined || testCases === undefined) {
        throw new Error('the real fixtures were not collected as evidence');
      }

      // 14,842 bytes is over the per-file cap, so only the extracted sections
      // can deliver it. The producer's real headings must be what is required.
      expect(handoff.totalBytes).toBe(14842);
      expect(handoff.sections?.missing).toEqual([]);
      expect(handoff.sections?.found).toEqual(['goals', 'non-goals', 'acceptance-criteria']);
      expect(isDelivered(handoff, 'functional-completeness')).toBe(true);

      expect(testCases.sections?.missing).toEqual([]);
      expect(testCases.sections?.found).toEqual(['test-cases']);
      expect(isDelivered(testCases, 'problem-resolution')).toBe(true);

      const { runner } = captureRunner(fourPasses());
      const out = await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner
      });
      for (const dimension of ['functional-completeness', 'problem-resolution'] as const) {
        const entry = out.dimensions.find((d) => d.dimension === dimension);
        expect(entry?.verdict).toBe('pass');
        expect(entry?.summary).not.toContain('scope-contract-gate');
        expect(entry?.summary).not.toContain('evidence-gate');
      }
    }
  );

  it('keeps the whole-file behavior for a source with no section rule', () => {
    const root = makeProject();
    const body = '# Tech doc\n\ntech-doc-body\n';
    writeUnderProject(root, ['rd', 'tech-doc.md'], body);

    const doc = collectEvidence(root, SESSION_ID, RID, false).find(
      (item) => item.source.key === 'rd-tech-doc'
    );
    expect(doc?.sections).toBeUndefined();
    expect(doc?.content).toBe(body);
    expect(doc?.includedBytes).toBe(doc?.totalBytes);
    expect(doc?.excerpt).toBe(false);
  });

  it(
    'reports MISSING SECTION and refuses to back a pass on it',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const root = makeProject();
      writeAuditGoal(root, ['AC1: the widget renders']);
      writeUnderProject(root, ['prd', `handoff-${RID}.md`], handoffMissingNonGoals());

      const handoff = collectEvidence(root, SESSION_ID, RID, false).find(
        (item) => item.source.key === 'prd-handoff'
      );
      expect(handoff?.sections?.extracted).toBe(false);
      expect(handoff?.sections?.missing).toEqual(['non-goals']);
      // The fallback is the whole-file rule: an over-cap file is an excerpt,
      // which is not delivery.
      expect(handoff?.includedBytes).toBe(MAX_EVIDENCE_BYTES_PER_FILE);

      const { runner, calls } = captureRunner(fourPasses());
      const out = await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner
      });
      expect(calls[0]?.userPrompt ?? '').toContain('MISSING SECTION: non-goals');
      const dimension = out.dimensions.find((d) => d.dimension === 'functional-completeness');
      expect(dimension?.verdict).not.toBe('pass');
      expect(dimension?.summary).toContain('scope-contract-gate');
    }
  );

  it(
    'truncates only the last section when the extraction exceeds the per-file cap',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const root = makeProject();
      writeAuditGoal(root, ['AC1: the widget renders']);
      const huge = padTo(
        [
          '## Goals',
          'goals',
          '',
          '## Non-goals',
          'non-goals',
          '',
          '## Acceptance criteria',
          'x'.repeat(MAX_EVIDENCE_BYTES_PER_FILE * 2)
        ].join('\n'),
        MAX_EVIDENCE_BYTES_PER_FILE * 2
      );
      writeUnderProject(root, ['prd', `handoff-${RID}.md`], huge);

      const handoff = collectEvidence(root, SESSION_ID, RID, false).find(
        (item) => item.source.key === 'prd-handoff'
      );
      expect(handoff?.sections?.extracted).toBe(true);
      expect(handoff?.sections?.truncated).toBe(true);
      expect(handoff?.includedBytes).toBeLessThanOrEqual(MAX_EVIDENCE_BYTES_PER_FILE);

      const { runner, calls } = captureRunner(fourPasses());
      await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner
      });
      expect(calls[0]?.userPrompt ?? '').toContain('truncated at the per-file cap');
    }
  );

  it('keeps the total and per-file caps and the floor reservation', () => {
    expect(MAX_EVIDENCE_BYTES_TOTAL).toBe(40960);
    expect(MAX_EVIDENCE_BYTES_PER_FILE).toBe(10240);
    expect(() => assertFloorReservationAffordable()).not.toThrow();

    const root = makeProject();
    writeUnderProject(root, ['prd', `handoff-${RID}.md`], fullHandoff());
    writeUnderProject(root, ['qa', 'test-cases', `${RID}.md`], fullTestCases());
    const collected = collectEvidence(root, SESSION_ID, RID, false);
    const inlined = collected.reduce((sum, item) => sum + item.includedBytes, 0);
    for (const item of collected) {
      expect(item.includedBytes).toBeLessThanOrEqual(MAX_EVIDENCE_BYTES_PER_FILE);
    }
    expect(inlined).toBeLessThanOrEqual(MAX_EVIDENCE_BYTES_TOTAL);
    expect(inlined).toBeGreaterThan(0);
  });
});

describe('final-review — an extracted-but-omitted source is not structurally undeliverable (M-1)', () => {
  /** An over-cap sections source that lost the budget, in both states. */
  const omittedSections = (extracted: boolean): CollectedEvidence => ({
    source: {
      key: 'qa-test-cases',
      label: 'QA test cases',
      segments: ['qa', 'test-cases', 'x.md'],
      supports: ['problem-resolution'],
      delivery: { kind: 'sections', required: QA_TEST_CASES_SECTIONS }
    },
    relativePath: '.peaks/_runtime/sid/qa/test-cases/x.md',
    absolutePath: '/nonexistent/qa/test-cases/x.md',
    status: 'omitted',
    totalBytes: 42335,
    includedBytes: 0,
    excerpt: false,
    content: '',
    sections: {
      extracted,
      found: extracted ? ['test-cases'] : [],
      missing: extracted ? [] : ['test-cases'],
      truncated: false,
      text: extracted ? '## Test cases\n' : ''
    },
    reason: 'the total evidence budget is exhausted'
  });

  it('does not report a resolved extraction that merely lost the budget', () => {
    expect(undeliverableDimensions([omittedSections(true)])).toEqual([]);
  });

  it('still reports the whole-file fallback, which carries the structural ceiling', () => {
    expect(undeliverableDimensions([omittedSections(false)])).toHaveLength(1);
  });
});

describe('final-review — the section extractor', () => {
  it('normalises CRLF and finds every required section', () => {
    const crlf = [
      '# PRD',
      '## Goals',
      'goals body',
      '## Non-goals',
      'non-goals body',
      '## Acceptance criteria',
      'acceptance body'
    ].join('\r\n');
    const extraction = extractSections(crlf, PRD_HANDOFF_SECTIONS, 4096);
    expect(extraction.missing).toEqual([]);
    expect(extraction.found).toEqual(['goals', 'non-goals', 'acceptance-criteria']);
    expect(extraction.text).not.toContain('\r');
    expect(extraction.text).toContain('acceptance body');
  });

  it('keeps a nested sub-heading inside its parent section', () => {
    const nested = '## Goals\nintro\n### Detail\nnested-goals\n## Non-goals\nng\n';
    const extraction = extractSections(nested, [{ id: 'goals', headingPrefixes: ['Goals'] }], 4096);
    expect(extraction.text).toContain('### Detail');
    expect(extraction.text).toContain('nested-goals');
    expect(extraction.text).not.toContain('## Non-goals');
  });

  it('does not treat a bold line as a heading, but does match a bold heading', () => {
    const boldLine = '**Goals**\nnot a heading\n';
    expect(
      extractSections(boldLine, [{ id: 'goals', headingPrefixes: ['Goals'] }], 4096).missing
    ).toEqual(['goals']);

    const boldHeading = '## **Goals**\nbold body\n';
    expect(
      extractSections(boldHeading, [{ id: 'goals', headingPrefixes: ['Goals'] }], 4096).found
    ).toEqual(['goals']);
  });

  it('counts a section below minBytes as missing', () => {
    const short = '## Findings\nx\n';
    const extraction = extractSections(
      short,
      [{ id: 'findings', headingPrefixes: ['Findings'], minBytes: 100 }],
      4096
    );
    expect(extraction.found).toEqual([]);
    expect(extraction.missing).toEqual(['findings']);
  });

  it('bounds the extraction at the byte cap and reports the truncation', () => {
    const long = `## Goals\n${'x'.repeat(500)}\n`;
    const bounded = extractSections(long, [{ id: 'goals', headingPrefixes: ['Goals'] }], 40);
    expect(bounded.truncated).toBe(true);
    expect(Buffer.byteLength(bounded.text, 'utf8')).toBeLessThanOrEqual(40);
  });

  it('is deterministic: the same input yields the same extraction', () => {
    const input = '## Goals\ng\n## Non-goals\nn\n## Acceptance criteria\na\n';
    expect(extractSections(input, PRD_HANDOFF_SECTIONS, 4096)).toEqual(
      extractSections(input, PRD_HANDOFF_SECTIONS, 4096)
    );
  });
});
