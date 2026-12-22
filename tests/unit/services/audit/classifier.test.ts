// tests/unit/services/audit/classifier.test.ts
//
// Behaviour coverage for the red-line classifier: marker detection across
// cases and word boundaries, rule-name derivation (marker stripping, symbol
// stripping, 8-word cap, empty fallback), catalog lookups for both
// cli-backed and prose-only entries, discovered informational entries,
// ±2-line context extraction at file edges, and the multi-file wrapper.
//
// Dimensions covered: behavior, render.
// Omitted:
//   integration — pure string processing over in-memory line arrays.
//   a11y        — no user-facing text or exit code; entries are data records.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  classifyFile,
  classifyFiles,
  deriveRuleName,
  detectMarker
} from '../../../../src/services/audit/classifier.js';

declareDimensions(
  'tests/unit/services/audit/classifier.test.ts',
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

describe('behavior — detectMarker', () => {
  it('when no marker token is present, should return null', () => {
    // given: plain prose, an empty line and a token that only shares a prefix
    // when: each line is scanned for a marker
    // then: none is reported as a marker
    expect(detectMarker('plain prose with no marker')).toBeNull();
    expect(detectMarker('')).toBeNull();
    expect(detectMarker('MANDATORYX and BLOCKINGS')).toBeNull();
  });

  it('when a marker appears in any letter case, should return its canonical spelling', () => {
    // given: lowercase, mixed-case and uppercase marker phrases
    // when: each line is scanned
    // then: the canonical uppercase marker is returned
    expect(detectMarker('this is mandatory')).toBe('MANDATORY');
    expect(detectMarker('Blocking issue ahead')).toBe('BLOCKING');
    expect(detectMarker('you must not do this')).toBe('MUST NOT');
    expect(detectMarker('a red line reference')).toBe('RED LINE');
  });

  it('when the line has a lone MUST or embedded marker, should respect word boundaries', () => {
    // given: a bare MUST, an unspaced MUSTNOT and a hyphen-wrapped RED-LINE
    // when: each line is scanned
    // then: only the properly bounded marker phrase is recognized
    expect(detectMarker('MUST NOT is the only marker')).toBe('MUST NOT');
    expect(detectMarker('MUST')).toBeNull();
    expect(detectMarker('MUSTNOT')).toBeNull();
    expect(detectMarker('RED-LINE')).toBeNull();
  });

  it('when two markers appear on one line, should report the first one', () => {
    // given: a line containing BLOCKING before MANDATORY
    // when: the line is scanned
    // then: the leftmost marker wins
    expect(detectMarker('BLOCKING beats MANDATORY here')).toBe('BLOCKING');
  });
});

describe('behavior — deriveRuleName', () => {
  it('when the line starts with markdown syntax, should strip markers and symbols then lowercase', () => {
    // given: a heading line with bold syntax and an all-caps marker
    // when: the rule name is derived
    // then: only the plain lowercase words remain
    expect(deriveRuleName('## **MANDATORY** Never write to root')).toBe('never write to root');
    expect(deriveRuleName('> MUST NOT use tabs')).toBe('use tabs');
  });

  it('when inline formatting appears, should remove symbols and collapse whitespace', () => {
    // given: a line with backticks, asterisks, underscores and a hash tag
    // when: the rule name is derived
    // then: formatting characters vanish and words join with single spaces
    expect(deriveRuleName('MANDATORY `code` *bold* _em_ #tag')).toBe('code bold em tag');
  });

  it('when the line has more than eight words, should keep only the first eight', () => {
    // given: a marker line with ten words after it
    // when: the rule name is derived
    // then: exactly the first eight words are joined in lowercase
    expect(deriveRuleName('MANDATORY one two three four five six seven eight nine ten')).toBe(
      'one two three four five six seven eight'
    );
  });

  it('when no words survive stripping, should return the unspecified fallback', () => {
    // given: a bare marker and a marker followed only by punctuation
    // when: each rule name is derived
    // then: both return the unspecified red-line fallback
    expect(deriveRuleName('MANDATORY')).toBe('unspecified red line');
    expect(deriveRuleName('BLOCKING ***')).toBe('unspecified red line');
  });

  it('when the marker is lowercase, should leave it in the derived name', () => {
    // given: a line whose marker is lowercase prose rather than the all-caps token
    // when: the rule name is derived
    // then: the lowercase word is kept because stripping uses the all-caps pattern
    expect(deriveRuleName('mandatory lowercase phrase')).toBe('mandatory lowercase phrase');
  });
});

describe('behavior — classifyFile catalog matching', () => {
  it('when no line carries a marker, should return empty entries and warnings', () => {
    // given: a two-line file with no marker words
    // when: the file is classified
    // then: no entries or warnings are produced
    expect(classifyFile({ file: 'docs/plain.md', lines: ['hello', 'world'] })).toEqual({
      entries: [],
      warnings: []
    });
    expect(classifyFile({ file: 'docs/empty.md', lines: [] }).entries).toEqual([]);
  });

  it('when a marker line matches a cli-backed catalog entry, should emit a cli-backed entry', () => {
    // given: a MANDATORY line naming the peaks-code code-ban phrase
    // when: the file is classified
    // then: the catalog id, rule and enforcer reference are emitted
    const result = classifyFile({
      file: 'skills/peaks-code/SKILL.md',
      lines: ['intro', 'MANDATORY peaks-code orchestrator, NOT an implementer']
    });

    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry?.id).toBe('rl-code-ban-001');
    expect(entry?.rule).toBe('Code Commit Ban');
    expect(entry?.backing).toBe('cli-backed');
    expect(entry?.enforcerRef).toBe('src/services/audit/enforcers/code-ban.ts');
    expect(entry?.source.marker).toBe('MANDATORY');
    expect(entry?.source.line).toBe(2);
    expect(entry?.source.file).toBe('skills/peaks-code/SKILL.md');
    expect(entry).not.toHaveProperty('informational');
  });

  it('when a marker line matches a prose-only catalog entry, should emit prose-only backing', () => {
    // given: a MANDATORY line carrying the audit-runtime catalog phrase
    // when: the file is classified
    // then: the entry is backed only by prose with a null enforcer reference
    const result = classifyFile({
      file: 'skills/peaks-audit/SKILL.md',
      lines: ['MANDATORY audit log is machine-readable']
    });

    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry?.id).toBe('rl-peaks-audit-runtime-001');
    expect(entry?.backing).toBe('prose-only');
    expect(entry?.enforcerRef).toBeNull();
    expect(entry).not.toHaveProperty('informational');
  });

  it('when a marker line matches no catalog entry, should emit a discovered informational entry', () => {
    // given: a BLOCKING line with prose found nowhere in the catalog
    // when: the file is classified as `My Rules (v2).md`
    // then: the discovered id slugifies the filename and flags it informational
    const result = classifyFile({
      file: 'docs/My Rules (v2).md',
      lines: ['zebra line', 'BLOCKING zebra quux frobnicate']
    });

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toEqual({
      id: 'rl-discovered-docs-my-rules-v2-md-2',
      rule: 'zebra quux frobnicate',
      source: {
        file: 'docs/My Rules (v2).md',
        line: 2,
        marker: 'BLOCKING',
        context: 'zebra line\nBLOCKING zebra quux frobnicate'
      },
      backing: 'prose-only',
      enforcerRef: null,
      informational: true
    });
  });

  it('when one line carries two markers, should emit one entry and advance to later hits', () => {
    // given: a line with two markers followed by a separate MANDATORY line
    // when: the file is classified
    // then: the duplicate-marker line yields one entry and the later line yields another
    const result = classifyFile({
      file: 'docs/rules.md',
      lines: ['MANDATORY BLOCKING zebra quux', 'clean', 'MANDATORY red line quux']
    });

    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]?.source.line).toBe(1);
    expect(result.entries[0]?.source.marker).toBe('MANDATORY');
    expect(result.entries[1]?.source.line).toBe(3);
    expect(result.entries[1]?.source.marker).toBe('MANDATORY');
  });

  it('when a marker is at a file edge, should clamp the ±2 context window', () => {
    // given: one file with a marker at line 1 and another with a marker at the last line
    // when: each file is classified
    // then: context includes only lines that exist on each side
    const firstHit = classifyFile({
      file: 'a.md',
      lines: ['MANDATORY zebra quux', 'second', 'third', 'fourth']
    });
    const lastHit = classifyFile({
      file: 'b.md',
      lines: ['one', 'two', 'three', 'fourth', 'BLOCKING zebra quux']
    });

    expect(firstHit.entries[0]?.source.context).toBe('MANDATORY zebra quux\nsecond\nthird');
    expect(lastHit.entries[0]?.source.context).toBe('three\nfourth\nBLOCKING zebra quux');
  });

  it('when a marker is in the middle, should include two lines on each side', () => {
    // given: a seven-line file with a marker at line 4
    // when: the file is classified
    // then: the context is the marker plus exactly two lines before and after
    const result = classifyFile({
      file: 'mid.md',
      lines: ['l1', 'l2', 'l3', 'MANDATORY zebra quux', 'l5', 'l6', 'l7']
    });

    expect(result.entries[0]?.source.context).toBe('l2\nl3\nMANDATORY zebra quux\nl5\nl6');
  });
});

describe('behavior — classifyFiles batch wrapper', () => {
  it('when multiple files are classified, should flatten entries in input order', () => {
    // given: two inputs, one with two marker hits and one without
    // when: classifyFiles processes the batch
    // then: entries from both inputs are concatenated with no warnings
    const result = classifyFiles([
      {
        file: 'a.md',
        lines: ['MANDATORY zebra quux', 'MANDATORY peaks-code orchestrator, NOT an implementer']
      },
      { file: 'b.md', lines: ['nothing here'] }
    ]);

    expect(result.warnings).toEqual([]);
    expect(result.entries.map((e) => e.source.file)).toEqual(['a.md', 'a.md']);
    expect(result.entries.map((e) => e.id)).toEqual(['rl-discovered-a-md-1', 'rl-code-ban-001']);
  });

  it('when the batch is empty, should return empty entries and warnings', () => {
    // given: an empty input list
    // when: classifyFiles processes it
    // then: both result arrays are empty
    expect(classifyFiles([])).toEqual({ entries: [], warnings: [] });
  });
});

describe('render — entry record shapes', () => {
  it('when an entry is emitted, should expose the nested source shape consistently', () => {
    // given: a discovered marker line
    // when: classifyFile returns
    // then: source carries exactly file, line, marker and context
    const entry = classifyFile({ file: 'x.md', lines: ['MANDATORY zebra quux'] }).entries[0];

    expect(Object.keys(entry?.source ?? {}).sort()).toEqual(['context', 'file', 'line', 'marker']);
    expect(entry?.source.line).toBe(1);
    expect(entry?.source.file).toBe('x.md');
  });
});
