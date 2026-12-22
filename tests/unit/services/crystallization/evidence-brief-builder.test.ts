// tests/unit/services/crystallization/evidence-brief-builder.test.ts
//
// Behaviour coverage for the evidence-brief builder: Zod translation into
// BriefSectionError versus rethrown ZodError, four-section assembly, the
// recommendation envelope defaults and trimming, recommendation refusal on
// invalid payloads, the safe render result mapping (brief vs non-brief
// findings), and the exported input schemas' defaults and bounds.
//
// Dimensions covered: behavior, render, a11y.
// Omitted:
//   integration — pure in-memory Zod validation with no fs/clock boundary.

import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BriefSectionError,
  BriefTraceInputSchema,
  EvaluatorSummarySchema,
  RecommendationPayloadSchema,
  buildEvidenceBrief,
  renderRecommendationPayload,
  safeRenderRecommendationPayload,
  type BriefTraceInput
} from '../../../../src/services/crystallization/evidence-brief-builder.js';

declareDimensions(
  'tests/unit/services/crystallization/evidence-brief-builder.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory Zod validation and assembly with no fs/env/clock boundary'
    }
  ]
);

const BASE: BriefTraceInput = {
  trace_id: 'trace-1',
  what_happened: 'Ran the slice end to end.',
  why_it_matters: 'The workflow repeated across projects.',
  what_learned: 'A guard caught the missing brief.',
  what_action: 'Promote the guard to the shared skill.'
};

const VALID_BRIEF = {
  what_happened: 'Ran the slice.',
  why_it_matters: 'It repeated.',
  what_learned: 'A guard caught it.',
  what_action: 'Promote it.'
};

function captureError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('behavior — buildEvidenceBrief section assembly', () => {
  it('when a trace has all four sections, should return a trimmed four-key brief', () => {
    // given: a trace whose sections carry surrounding spaces and an evaluator summary
    // when: the brief is built with that summary
    // then: only the four trimmed section keys are returned
    const brief = buildEvidenceBrief(
      {
        ...BASE,
        what_happened: '  ran  ',
        why_it_matters: '  matters ',
        what_learned: ' learned ',
        what_action: ' act '
      },
      { one_liner: 'fine', risk_tags: [] }
    );

    expect(brief).toEqual({
      what_happened: 'ran',
      why_it_matters: 'matters',
      what_learned: 'learned',
      what_action: 'act'
    });
    expect(Object.keys(brief).sort()).toEqual([
      'what_action',
      'what_happened',
      'what_learned',
      'why_it_matters'
    ]);
  });

  it('when the evaluator summary is omitted, should still build the brief', () => {
    // given: a valid trace with no second argument
    // when: the brief is built
    // then: the brief carries the verbatim trace sections
    const brief = buildEvidenceBrief(BASE);

    expect(brief).toEqual({
      what_happened: BASE.what_happened,
      why_it_matters: BASE.why_it_matters,
      what_learned: BASE.what_learned,
      what_action: BASE.what_action
    });
  });

  it('when a brief section is empty or whitespace, should throw BriefSectionError with findings', () => {
    // given: traces with an empty what_happened, a blank what_learned and a blank why_it_matters
    // when: each brief is built
    // then: each failure is a MISSING_BRIEF_SECTION error naming the offending section
    const empty = captureError(() => buildEvidenceBrief({ ...BASE, what_happened: '' }));
    const blank = captureError(() => buildEvidenceBrief({ ...BASE, what_learned: '   ' }));
    const two = captureError(() =>
      buildEvidenceBrief({ ...BASE, why_it_matters: ' ', what_action: '' })
    );

    expect(empty).toBeInstanceOf(BriefSectionError);
    expect(two).toBeInstanceOf(BriefSectionError);
    expect((empty as BriefSectionError).code).toBe('MISSING_BRIEF_SECTION');
    expect((empty as BriefSectionError).name).toBe('BriefSectionError');
    expect((empty as BriefSectionError).findings.map((f) => f.path)).toContain('what_happened');
    expect((blank as BriefSectionError).findings.map((f) => f.path)).toContain('what_learned');
    expect((two as BriefSectionError).findings.map((f) => f.path).sort()).toEqual([
      'what_action',
      'why_it_matters'
    ]);
    expect((empty as BriefSectionError).message).toContain('all 4 sections');
  });

  it('when a required section key is missing, should report the missing key path', () => {
    // given: a trace object with what_action deleted
    // when: the brief is built
    // then: the BriefSectionError findings name what_action
    const missing = { ...BASE } as Record<string, unknown>;
    delete missing.what_action;

    const error = captureError(() => buildEvidenceBrief(missing as unknown as BriefTraceInput));

    expect(error).toBeInstanceOf(BriefSectionError);
    const findings = (error as BriefSectionError).findings;
    expect(findings.map((f) => f.path)).toContain('what_action');
  });

  it('when only trace_id is invalid, should rethrow the raw ZodError', () => {
    // given: a trace whose trace_id is empty while all sections are valid
    // when: the brief is built
    // then: the ZodError is propagated rather than translated to BriefSectionError
    const error = captureError(() => buildEvidenceBrief({ ...BASE, trace_id: '   ' }));

    expect(error).toBeInstanceOf(z.ZodError);
    expect(error).not.toBeInstanceOf(BriefSectionError);
  });

  it('when a non-section field and a section both fail, should rethrow the raw ZodError', () => {
    // given: a trace with an oversized trace_id and a blank what_happened
    // when: the brief is built
    // then: the mixed issue list is not all brief sections, so ZodError propagates
    const error = captureError(() =>
      buildEvidenceBrief({ ...BASE, trace_id: 't'.repeat(300), what_happened: '' })
    );

    expect(error).toBeInstanceOf(z.ZodError);
    expect(error).not.toBeInstanceOf(BriefSectionError);
  });
});

describe('behavior — BriefSectionError surface', () => {
  it('when constructed without findings, should default to an empty findings list', () => {
    // given: a BriefSectionError created with only a message
    // when: its fields are read
    // then: findings is empty and the code and name are fixed
    const error = new BriefSectionError('incomplete');

    expect(error.code).toBe('MISSING_BRIEF_SECTION');
    expect(error.name).toBe('BriefSectionError');
    expect(error.message).toBe('incomplete');
    expect(error.findings).toEqual([]);
    expect(error).toBeInstanceOf(Error);
  });

  it('when constructed with findings, should retain the supplied findings', () => {
    // given: a findings list passed to the constructor
    // when: the error is inspected
    // then: the same findings are exposed unchanged
    const findings = [{ path: 'what_action', message: 'missing' }];
    const error = new BriefSectionError('incomplete', findings);

    expect(error.findings).toEqual(findings);
  });
});

describe('behavior — renderRecommendationPayload envelope', () => {
  it('when bullets, pointers and summary are supplied, should trim and include them', () => {
    // given: a trace with bullets and pointers plus a padded evaluator summary
    // when: the recommendation payload is rendered
    // then: every list and string is trimmed into the validated envelope
    const payload = renderRecommendationPayload(
      {
        ...BASE,
        bullets: ['  one  ', 'two'],
        source_trace_pointers: [' trace-1 ']
      },
      { one_liner: '  fine  ', risk_tags: ['  risk  '] }
    );

    expect(payload.bullets).toEqual(['one', 'two']);
    expect(payload.source_trace_pointers).toEqual(['trace-1']);
    expect(payload.evaluator_summary).toEqual({ one_liner: 'fine', risk_tags: ['risk'] });
    expect(payload.brief).toEqual({
      what_happened: BASE.what_happened,
      why_it_matters: BASE.why_it_matters,
      what_learned: BASE.what_learned,
      what_action: BASE.what_action
    });
  });

  it('when optional lists and the summary are omitted, should apply empty defaults', () => {
    // given: a trace without bullets or pointers and no evaluator summary argument
    // when: the payload is rendered
    // then: both lists are empty and the summary is blank
    const payload = renderRecommendationPayload(BASE);

    expect(payload.bullets).toEqual([]);
    expect(payload.source_trace_pointers).toEqual([]);
    expect(payload.evaluator_summary).toEqual({ one_liner: '', risk_tags: [] });
  });

  it('when the summary is partially supplied, should default only the missing field', () => {
    // given: an empty object, a one-liner-only object and a risk-tags-only object
    // when: each payload is rendered
    // then: each missing evaluator-summary field defaults independently
    const both = renderRecommendationPayload(BASE, {});
    const oneLiner = renderRecommendationPayload(BASE, { one_liner: 'only' });
    const tags = renderRecommendationPayload(BASE, { risk_tags: ['r'] });

    expect(both.evaluator_summary).toEqual({ one_liner: '', risk_tags: [] });
    expect(oneLiner.evaluator_summary).toEqual({ one_liner: 'only', risk_tags: [] });
    expect(tags.evaluator_summary).toEqual({ one_liner: '', risk_tags: ['r'] });
  });

  it('when a bullet is blank, should throw a ZodError', () => {
    // given: a trace whose single bullet is whitespace only
    // when: the payload is rendered
    // then: the schema rejects the blank bullet
    expect(() => renderRecommendationPayload({ ...BASE, bullets: ['   '] })).toThrow(z.ZodError);
  });

  it('when a source pointer is empty or an evaluator one-liner is too long, should throw', () => {
    // given: an empty source pointer and an evaluator one-liner over 1000 chars
    // when: each payload is rendered
    // then: each invalid field raises a ZodError
    expect(() => renderRecommendationPayload({ ...BASE, source_trace_pointers: [''] })).toThrow(
      z.ZodError
    );
    expect(() => renderRecommendationPayload(BASE, { one_liner: 'x'.repeat(1001) })).toThrow(
      z.ZodError
    );
  });

  it('when the trace has a blank section, should propagate BriefSectionError', () => {
    // given: a trace whose what_action is blank
    // when: the payload is rendered
    // then: the brief builder failure surfaces before envelope parsing
    expect(() => renderRecommendationPayload({ ...BASE, what_action: '' })).toThrow(
      BriefSectionError
    );
  });
});

describe('behavior — safeRenderRecommendationPayload result mapping', () => {
  it('when the input is a minimal valid payload, should return ok with schema defaults', () => {
    // given: an input carrying only a valid brief
    // when: the safe render runs
    // then: the payload gains empty lists and a blank evaluator summary
    const result = safeRenderRecommendationPayload({ brief: VALID_BRIEF });

    expect(result).toEqual({
      ok: true,
      payload: {
        brief: VALID_BRIEF,
        bullets: [],
        source_trace_pointers: [],
        evaluator_summary: { one_liner: '', risk_tags: [] }
      }
    });
  });

  it('when the brief is missing entirely, should map the failure to MISSING_BRIEF_SECTION', () => {
    // given: an empty input object
    // when: the safe render runs
    // then: the failure names the brief path and carries the brief code
    const result = safeRenderRecommendationPayload({});

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.code).toBe('MISSING_BRIEF_SECTION');
    expect(result.findings.map((f) => f.path)).toContain('brief');
    expect(Object.keys(result).sort()).toEqual(['code', 'findings', 'ok']);
  });

  it('when a nested brief section is missing, should still map to MISSING_BRIEF_SECTION', () => {
    // given: a brief lacking what_action
    // when: the safe render runs
    // then: the finding path is dotted under brief and the brief code is set
    const result = safeRenderRecommendationPayload({
      brief: {
        what_happened: 'ran',
        why_it_matters: 'matters',
        what_learned: 'learned'
      }
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.code).toBe('MISSING_BRIEF_SECTION');
    expect(result.findings.map((f) => f.path)).toContain('brief.what_action');
  });

  it('when a brief section is blank, should map to MISSING_BRIEF_SECTION', () => {
    // given: a brief whose what_action is whitespace only
    // when: the safe render runs
    // then: the failure carries the brief code and the nested section path
    const result = safeRenderRecommendationPayload({
      brief: { ...VALID_BRIEF, what_action: '  ' }
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.code).toBe('MISSING_BRIEF_SECTION');
    expect(result.findings.map((f) => f.path)).toContain('brief.what_action');
  });

  it('when a non-brief field is wrong and the brief is valid, should omit the brief code', () => {
    // given: a valid brief paired with a non-array bullets field and a blank bullet
    // when: each safe render runs
    // then: findings are returned without a MISSING_BRIEF_SECTION code
    const wrongType = safeRenderRecommendationPayload({ brief: VALID_BRIEF, bullets: 'nope' });
    const blankBullet = safeRenderRecommendationPayload({ brief: VALID_BRIEF, bullets: [''] });

    for (const result of [wrongType, blankBullet]) {
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected failure');
      expect(result.code).toBeUndefined();
      expect(result.findings.length).toBeGreaterThan(0);
      expect(Object.keys(result).sort()).toEqual(['findings', 'ok']);
    }
    if (!wrongType.ok) expect(wrongType.findings[0]?.path).toBe('bullets');
    if (!blankBullet.ok) expect(blankBullet.findings[0]?.path).toBe('bullets.0');
  });

  it('when a root non-object is supplied, should return findings without a brief code', () => {
    // given: a string payload that is not an envelope object
    // when: the safe render runs
    // then: the finding path is the empty root and no brief code is attached
    const result = safeRenderRecommendationPayload('not-an-envelope');

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.code).toBeUndefined();
    expect(result.findings[0]?.path).toBe('');
  });

  it('when brief and non-brief fields fail together, should omit the brief code', () => {
    // given: a blank brief section together with a non-array bullets field
    // when: the safe render runs
    // then: the mixed issue list is not all brief-related and no code is set
    const result = safeRenderRecommendationPayload({
      brief: { ...VALID_BRIEF, what_action: '' },
      bullets: 'nope'
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.code).toBeUndefined();
    expect(result.findings.length).toBeGreaterThanOrEqual(2);
  });
});

describe('behavior — exported schema defaults and bounds', () => {
  it('when input schemas omit optional fields, should default lists and summary fields', () => {
    // given: a minimal trace input and an empty evaluator summary input
    // when: both schemas parse
    // then: bullets and pointers default to empty arrays and the summary fields do too
    const trace = BriefTraceInputSchema.parse(BASE);
    const summary = EvaluatorSummarySchema.parse({});

    expect(trace.bullets).toEqual([]);
    expect(trace.source_trace_pointers).toEqual([]);
    expect(summary).toEqual({ one_liner: '', risk_tags: [] });
  });

  it('when list entries carry spaces or exceed their caps, should trim or reject', () => {
    // given: padded entries plus an overlong bullet, pointer and risk tag
    // when: the schemas parse each input
    // then: padded values are trimmed and each overlong value is rejected
    const parsed = BriefTraceInputSchema.parse({
      ...BASE,
      bullets: ['  b  '],
      source_trace_pointers: ['  p  ']
    });
    expect(parsed.bullets).toEqual(['b']);
    expect(parsed.source_trace_pointers).toEqual(['p']);

    expect(() => BriefTraceInputSchema.parse({ ...BASE, bullets: ['x'.repeat(1001)] })).toThrow(
      z.ZodError
    );
    expect(() =>
      BriefTraceInputSchema.parse({ ...BASE, source_trace_pointers: ['x'.repeat(257)] })
    ).toThrow(z.ZodError);
    expect(() => EvaluatorSummarySchema.parse({ risk_tags: ['x'.repeat(201)] })).toThrow(
      z.ZodError
    );
  });

  it('when recommendation payload schema inputs omit optional fields, should default them', () => {
    // given: a recommendation payload containing only a valid brief
    // when: the schema parses it
    // then: lists and evaluator summary receive their defaults
    const parsed = RecommendationPayloadSchema.parse({ brief: VALID_BRIEF });

    expect(parsed).toEqual({
      brief: VALID_BRIEF,
      bullets: [],
      source_trace_pointers: [],
      evaluator_summary: { one_liner: '', risk_tags: [] }
    });
  });
});

describe('a11y — refusal messages', () => {
  it('when a brief is refused, should use the four-section explanation message', () => {
    // given: a trace with a blank what_happened
    // when: the brief builder refuses it
    // then: the error message explains all four sections are required
    const error = captureError(() => buildEvidenceBrief({ ...BASE, what_happened: '' }));

    expect((error as Error).message).toBe(
      'evidence_brief must contain all 4 sections (what_happened, why_it_matters, what_learned, what_action) with non-empty content (spec §4.7 / RL-7)'
    );
  });

  it('when a safe render fails, should expose readable path and message findings', () => {
    // given: an envelope missing the brief entirely
    // when: the safe render returns its failure
    // then: every finding carries string path and message fields
    const result = safeRenderRecommendationPayload({});

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    for (const finding of result.findings) {
      expect(Object.keys(finding).sort()).toEqual(['message', 'path']);
      expect(typeof finding.message).toBe('string');
      expect(finding.message.length).toBeGreaterThan(0);
    }
  });
});
