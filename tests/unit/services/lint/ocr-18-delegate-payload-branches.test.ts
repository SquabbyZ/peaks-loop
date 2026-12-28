// tests/unit/services/lint/ocr-18-delegate-payload-branches.test.ts
//
// Branch coverage for the OCR delegation payload parsers: non-object roots,
// malformed file entries and lists, optional-field defaults, malformed rule
// groups and the non-ok invocation state.
//
// Dimensions covered: render, behavior, integration, a11y.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions('tests/unit/services/lint/ocr-18-delegate-payload-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const seam = vi.hoisted(() => ({
  next: [] as unknown[]
}));

vi.mock(
  '../../../../packages/peaks-loop-mut/dist/services/agent/ocr/ocr-multilang-adapter.js',
  async () => {
    const actual = await vi.importActual<Record<string, unknown>>(
      '../../../../packages/peaks-loop-mut/dist/services/agent/ocr/ocr-multilang-adapter.js'
    );
    return {
      ...actual,
      invokeOcr: () => seam.next.shift() ?? { ok: true, stdout: '{}', stderr: '' }
    };
  }
);

import {
  parseDelegatePreview,
  parseDelegateRules,
  runDelegatePreview
} from '../../../../src/services/lint/ocr-18-delegate-payload.js';

const COST = {
  total_files: 0,
  reviewable_count: 0,
  excluded_count: 0,
  total_insertions: 0,
  total_deletions: 0
};

const VALID_GROUP = {
  group_id: 1,
  source: 'system',
  pattern: '**/*.ts',
  files: ['src/a.ts'],
  rule: 'rule text'
};

beforeEach(() => {
  seam.next.length = 0;
});

describe('Scenario: behavior — preview root and file validation', () => {
  it('when the preview root is an array or null, should refuse it as not a JSON object', () => {
    // given: JSON array and null roots
    // when: each preview root is parsed
    // then: both are refused with the not-a-JSON-object reason
    for (const raw of ['[]', 'null']) {
      expect(parseDelegatePreview(raw)).toEqual({
        ok: false,
        reason: 'stdout is not a JSON object'
      });
    }
  });

  it('when a file entry is null or an array, should name the offending index', () => {
    // given: reviewable_files holding a null entry and an array entry
    // when: each preview is parsed
    // then: each is refused naming index 0 as not a file entry
    for (const entry of [null, []]) {
      const parsed = parseDelegatePreview(
        JSON.stringify({ ...COST, reviewable_files: [entry], excluded_files: [] })
      );
      expect(parsed).toEqual({
        ok: false,
        reason: 'reviewable_files[0] is not a file entry'
      });
    }
  });

  it('when excluded_files is not an array, should refuse with the excluded field name', () => {
    // given: a preview whose excluded_files is a string
    // when: the preview is parsed
    // then: the refusal names excluded_files as not an array
    const parsed = parseDelegatePreview(
      JSON.stringify({ ...COST, reviewable_files: [], excluded_files: 'none' })
    );
    expect(parsed).toEqual({ ok: false, reason: 'excluded_files is not an array' });
  });

  it('when optional preview fields are absent or non-string, should apply defaults and omit them', () => {
    // given: a minimal preview with only cost fields and empty file lists, plus a non-string from
    // when: the preview is parsed
    // then: schema_version, mode and repository default and optional range fields are omitted
    const parsed = parseDelegatePreview(
      JSON.stringify({
        ...COST,
        from: 5,
        reviewable_files: [],
        excluded_files: []
      })
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.preview).toEqual({
      schema_version: '1',
      mode: 'range',
      repository: '',
      ...COST,
      reviewable_files: [],
      excluded_files: []
    });
    expect('from' in parsed.preview).toBe(false);
    expect('to' in parsed.preview).toBe(false);
    expect('merge_base' in parsed.preview).toBe(false);
  });
});

describe('Scenario: render — rule group validation', () => {
  it('when the rules root is an array, should refuse with the no-groups reason', () => {
    // given: a JSON array root for delegate rules
    // when: the rules output is parsed
    // then: it is refused as having no groups
    expect(parseDelegateRules('[]')).toEqual({
      ok: false,
      state: 'execution-failed',
      rawOutput: 'delegate rule output has no groups[]'
    });
  });

  it('when rules output is not JSON, should refuse with the not-JSON reason', () => {
    // given: stdout that cannot be parsed as JSON
    // when: parseDelegateRules runs
    // then: it refuses with execution-failed and the not-JSON reason
    expect(parseDelegateRules('not json')).toEqual({
      ok: false,
      state: 'execution-failed',
      rawOutput: 'delegate rule output is not JSON'
    });
  });

  it('when a rule group is malformed, should name the offending index', () => {
    // given: a null group, a group without a files array and a group with an empty file path
    // when: each rules payload is parsed
    // then: each is refused naming groups[0]
    const malformed = [
      null,
      { ...VALID_GROUP, files: 'src/a.ts' },
      { ...VALID_GROUP, files: ['src/a.ts', ''] }
    ];
    for (const group of malformed) {
      expect(parseDelegateRules(JSON.stringify({ groups: [group] }))).toEqual({
        ok: false,
        state: 'execution-failed',
        rawOutput: 'groups[0] is not a rule group'
      });
    }
  });
});

describe('Scenario: integration — delegate preview invocation state', () => {
  it('when the pinned OCR invocation cannot run, should carry its state and raw output', () => {
    // given: an invokeOcr seam that reports the OCR binary is missing
    // when: runDelegatePreview runs
    // then: the invocation failure state and raw output are returned unchanged
    seam.next.push({ ok: false, state: 'ocr18-missing', rawOutput: 'ENOENT' });
    const result = runDelegatePreview(process.cwd(), { from: 'main', to: 'HEAD' });
    expect(result).toEqual({ ok: false, state: 'ocr18-missing', rawOutput: 'ENOENT' });
  });
});
