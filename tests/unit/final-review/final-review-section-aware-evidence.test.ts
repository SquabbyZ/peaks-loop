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
    'when the PRD handoff is over the cap, should deliver its required sections',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a 14,842-byte handoff carrying the producer's three headings
      // when: the evidence is collected and the review prompt is assembled
      // then: every required section is found and functional-completeness is not gated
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
    'when the QA test-cases file is 42,335 bytes, should deliver the AC test mapping',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a 42,335-byte test-cases file whose mapping is a table under `## Test cases`
      // when: the evidence is collected and the review prompt is assembled
      // then: the mapping is extracted and problem-resolution is not evidence-gated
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
    "when the producer's real artifacts are collected, should deliver both without invented headings",
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: the real plain-language handoff and test-cases, copied byte for byte
      // when: they are collected as evidence and the review prompt is assembled
      // then: the required sections are found and both dimensions keep their pass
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

  it('when a source has no section rule, should keep the whole-file behavior', () => {
    // given: a source whose delivery rule is `whole`
    // when: its evidence is collected
    // then: it is inlined whole, with no section selection attached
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
    'when a required section is absent, should report MISSING SECTION and refuse the pass',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: an over-cap handoff that is missing `## Non-goals`
      // when: the evidence is collected and the review prompt is assembled
      // then: the gap is reported and functional-completeness cannot pass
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
    'when the extraction exceeds the per-file cap, should truncate only the last section',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a handoff whose acceptance-criteria body is twice the per-file cap
      // when: the sections are extracted
      // then: the excerpt is capped and the prompt states the truncation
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

  it('when the caps are checked, should keep the total, per-file cap and floor reservation', () => {
    // given: the published budget constants
    // when: the floor promise and an extracted evidence set are measured
    // then: both caps hold and the reservation is affordable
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

  it('when a resolved extraction loses the budget, should not report it as undeliverable', () => {
    // given: an over-cap sections source whose extraction resolved but was omitted
    // when: the undeliverable-dimension report is computed
    // then: it is not named as structurally undeliverable
    expect(undeliverableDimensions([omittedSections(true)])).toEqual([]);
  });

  it('when the whole-file fallback is over cap, should still report the structural ceiling', () => {
    // given: the same source with no resolved extraction (whole-file fallback)
    // when: the undeliverable-dimension report is computed
    // then: the structural ceiling is still reported
    expect(undeliverableDimensions([omittedSections(false)])).toHaveLength(1);
  });
});

describe('final-review — the section extractor', () => {
  it('when the markdown uses CRLF, should normalise it and find every required section', () => {
    // given: a handoff whose lines end in CRLF
    // when: its required sections are extracted
    // then: every section is found and the output carries no carriage return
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

  it('when a sub-heading is nested, should keep it inside its parent section', () => {
    // given: a `### Detail` sub-heading under `## Goals`
    // when: the goals section is extracted
    // then: the sub-heading stays inside it and the next same-level heading ends it
    const nested = '## Goals\nintro\n### Detail\nnested-goals\n## Non-goals\nng\n';
    const extraction = extractSections(nested, [{ id: 'goals', headingPrefixes: ['Goals'] }], 4096);
    expect(extraction.text).toContain('### Detail');
    expect(extraction.text).toContain('nested-goals');
    expect(extraction.text).not.toContain('## Non-goals');
  });

  it('when a bold line appears, should not treat it as a heading but should match a bold heading', () => {
    // given: a bare `**Goals**` line and a `## **Goals**` heading
    // when: the goals section is extracted from each
    // then: only the heading form is found
    const boldLine = '**Goals**\nnot a heading\n';
    expect(
      extractSections(boldLine, [{ id: 'goals', headingPrefixes: ['Goals'] }], 4096).missing
    ).toEqual(['goals']);

    const boldHeading = '## **Goals**\nbold body\n';
    expect(
      extractSections(boldHeading, [{ id: 'goals', headingPrefixes: ['Goals'] }], 4096).found
    ).toEqual(['goals']);
  });

  it('when a section is below minBytes, should count it as missing', () => {
    // given: a section whose body is shorter than its minBytes threshold
    // when: the spec is extracted
    // then: the section is reported missing
    const short = '## Findings\nx\n';
    const extraction = extractSections(
      short,
      [{ id: 'findings', headingPrefixes: ['Findings'], minBytes: 100 }],
      4096
    );
    expect(extraction.found).toEqual([]);
    expect(extraction.missing).toEqual(['findings']);
  });

  it('when the extraction exceeds the byte cap, should bound it and report the truncation', () => {
    // given: a section longer than the requested byte cap
    // when: the extraction is bounded at 40 bytes
    // then: the result is at most 40 bytes and is marked truncated
    const long = `## Goals\n${'x'.repeat(500)}\n`;
    const bounded = extractSections(long, [{ id: 'goals', headingPrefixes: ['Goals'] }], 40);
    expect(bounded.truncated).toBe(true);
    expect(Buffer.byteLength(bounded.text, 'utf8')).toBeLessThanOrEqual(40);
  });

  it('when the same input is extracted twice, should yield the same result', () => {
    // given: one markdown document with every required heading
    // when: it is extracted twice
    // then: the two results are deep-equal (the extractor is deterministic)
    const input = '## Goals\ng\n## Non-goals\nn\n## Acceptance criteria\na\n';
    expect(extractSections(input, PRD_HANDOFF_SECTIONS, 4096)).toEqual(
      extractSections(input, PRD_HANDOFF_SECTIONS, 4096)
    );
  });
});
