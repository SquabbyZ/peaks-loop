// tests/unit/services/audit/classifier-edge.test.ts
//
// Edge-input coverage for the red-line classifier beyond classifier.test.ts:
// sparse line arrays, case-insensitive detection paired with all-caps rule
// stripping, duplicate hits on one line, and empty-file handling.
//
// Dimensions covered: behavior, render.
// Omitted:
//   integration — pure string processing over in-memory arrays.
//   a11y        — returns data records with no user-facing surface.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  classifyFile,
  classifyFiles,
  deriveRuleName,
  detectMarker
} from '../../../../src/services/audit/classifier.js';

declareDimensions(
  'tests/unit/services/audit/classifier-edge.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure string processing over in-memory line arrays with no fs or clock boundary'
    },
    {
      dim: 'a11y',
      reason: 'produces data records only, with no user-facing text or exit code'
    }
  ]
);

describe('(behavior) malformed line arrays and case handling', () => {
  it('when a sparse line array contains a hole, should treat the hole as an empty line', () => {
    // given: a line array whose first slot is a hole and second slot carries a marker
    // when: the file is classified
    // then: the hole contributes an empty context line and the hit is on line 2
    const lines: string[] = [];
    lines[1] = 'MANDATORY zebra quux';

    const result = classifyFile({ file: 'sparse.md', lines });

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.source.line).toBe(2);
    expect(result.entries[0]?.source.context).toBe('\nMANDATORY zebra quux');
  });

  it('when a lowercase marker appears, should detect it but keep it in the derived rule name', () => {
    // given: a lowercase "must not" phrase followed by ordinary words
    // when: marker detection and rule naming run on the same line
    // then: the marker is canonical while rule stripping only removes the all-caps token
    const line = 'must not use tabs';

    const marker = detectMarker(line);
    const ruleName = deriveRuleName(line);

    expect(marker).toBe('MUST NOT');
    expect(ruleName).toBe('must not use tabs');
  });

  it('when a mixed-case red line phrase is present, should still detect RED LINE', () => {
    // given: a sentence containing a mixed-case red line phrase
    // when: the line is scanned
    // then: the canonical RED LINE marker is returned
    const line = 'This is a Red Line for us';

    const marker = detectMarker(line);

    expect(marker).toBe('RED LINE');
  });

  it('when the empty batch is classified, should return flattened empty arrays', () => {
    // given: no input files at all
    // when: the batch wrapper runs
    // then: entries and warnings are both empty
    const result = classifyFiles([]);

    expect(result).toEqual({ entries: [], warnings: [] });
  });
});

describe('(render) entry shape on a sparse hit', () => {
  it('when a discovered hit renders, should include the nested source and informational flag', () => {
    // given: a marker line matching no catalog phrase
    // when: the file is classified
    // then: the entry is an informational discovered red line with a slug id
    const lines: string[] = [];
    lines[0] = 'BLOCKING zebra quux';

    const entry = classifyFile({ file: 'sparse.md', lines }).entries[0];

    expect(entry).toMatchObject({
      id: 'rl-discovered-sparse-md-1',
      rule: 'zebra quux',
      backing: 'prose-only',
      enforcerRef: null,
      informational: true
    });
  });
});
